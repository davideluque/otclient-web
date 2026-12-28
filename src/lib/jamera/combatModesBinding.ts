import { debugConsole } from '../debugConsole';
import { createCombatModes, type CombatModesHandle, type CombatModesState } from '../combatModes';
import { telemetry } from './telemetry';
import type { GameClient } from '../net/common/GameClient';
import { showPopup } from '../ui/popup';

/**
 * Live combat modes: every change sends 0xA0 (fight/chase/secure) and
 * persists to localStorage; the saved state is restored and re-sent on
 * every login so the server matches what Settings shows.
 */
export interface CombatModesBindingHandle {
  readonly canLootNearby: boolean;
  lootNearby(): void;
  update(next: Partial<CombatModesState>): void;
  /** The modes in effect, including a walk or a fight that changes them temporarily. */
  subscribe(changed: (state: CombatModesState) => void): () => void;
  readonly modes: CombatModesHandle;
  readonly overrideEnabled: boolean;
  setOverrideEnabled(on: boolean): void;
  manualDirection(held: boolean, hasTarget: boolean): void;
  readonly movementRevision: number;
  beforeTarget(): void;
  manualRoute(): void;
  deliberateTarget(): void;
  stopChase(): void;
  /** Secure mode off for one fight. The player's choice stays as it is and is what gets saved. False when it is off anyway. */
  liftSecure(): boolean;
  /** Back to the player's choice. */
  restoreSecure(): void;
  /** Secure mode is on by choice, but off for a fight. */
  readonly secureLifted: boolean;
}

const STORAGE_KEY = 'otclient.combatModes';

function load(): Partial<CombatModesState> {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}') as Partial<CombatModesState>;
  } catch {
    return {};
  }
}

export function bindCombatModes(client: GameClient, onManualOverride?: () => void, readHeld?: () => boolean,
  /** Told whenever secure mode really goes on or off. */
  onSecure?: (on: boolean) => void): CombatModesBindingHandle {
  const listeners = new Set<(state: CombatModesState) => void>();
  const send = (state: CombatModesState, fromPlayer = true): void => {
    try {
      client.send(client.getProtocol().actions.buildFightModes(state.fightMode, state.chase, state.secure), fromPlayer);
      telemetry('fight-modes', { ...state });
    } catch (e) {
      debugConsole?.warn('[jamera] fight modes send failed:', e instanceof Error ? e.message : e);
    }
    for (const changed of listeners) changed(state);
  };

  let overrideEnabled = true;
  try { overrideEnabled = localStorage.getItem('otclient.manualChaseOverride') !== 'false'; } catch { /* Session default. */ }
  let suppressed = false;
  let holdingDirection = false;
  let movementRevision = 0;
  let restoreOnRelease = false;
  let secureLifted = false;

  const isHeld = () => readHeld ? readHeld() : holdingDirection;

  function sampleDirection(held: boolean): void {
    if (overrideEnabled && held && !holdingDirection) movementRevision++;
    holdingDirection = held;
  }

  function commit(state: CombatModesState, choseChase: boolean, choseSecure: boolean) {
    if (choseSecure) secureLifted = false;
    const savedChase = state.chase || (!choseChase && suppressed);
    if (choseChase) {
      suppressed = state.chase && overrideEnabled && isHeld();
      restoreOnRelease = false;
      modes.setState({ chase: savedChase && !suppressed });
    }
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...state, chase: savedChase, secure: state.secure || secureLifted }));
    } catch { /* Session settings remain usable. */ }
    send(modes.state);
    if (choseSecure) onSecure?.(modes.state.secure);
  }
  const modes = createCombatModes(load());
  send(modes.state, false);

  const loot = client.getProtocol().lootNearby;
  let canLootNearby = false;
  if (loot) {
    client.getDispatcher().on(loot.opcode, packet => {
      if (loot.parseReply(packet)) canLootNearby = true;
    });
    client.send(loot.buildQuery(), false);
  }

  function setSecure(on: boolean): void {
    modes.setState({ secure: on });
    send(modes.state);
    onSecure?.(on);
  }

  function suppressChase(): boolean {
    restoreOnRelease = false;
    if (!modes.state.chase) return false;
    suppressed = true;
    modes.setState({chase:false});
    send(modes.state);
    return true;
  }
  function restoreChase(): void {
    restoreOnRelease = false;
    if (!suppressed) return;
    suppressed = false;
    modes.setState({chase:true});
    send(modes.state);
  }

  return {
    modes,
    get canLootNearby() { return canLootNearby; },
    lootNearby() {
      if (loot && canLootNearby) client.send(loot.buildLoot());
      else showPopup('This server cannot loot nearby bodies.');
    },
    subscribe(changed) {
      listeners.add(changed);
      return () => { listeners.delete(changed); };
    },
    update(next) {
      modes.setState(next);
      commit(modes.state, next.chase !== undefined, next.secure !== undefined);
    },
    get overrideEnabled() { return overrideEnabled; },
    setOverrideEnabled(on) {
      overrideEnabled = on;
      try { localStorage.setItem('otclient.manualChaseOverride',String(on)); } catch { /* Session only. */ }
    },
    get movementRevision() {
      sampleDirection(isHeld());
      return movementRevision;
    },
    manualDirection(held,hasTarget) {
      sampleDirection(held);
      if (held && hasTarget && overrideEnabled && modes.state.chase) {
        if (suppressChase()) onManualOverride?.();
      } else if (!held && restoreOnRelease) restoreChase();
    },
    beforeTarget() {
      if (isHeld() && overrideEnabled && suppressChase()) onManualOverride?.();
    },
    manualRoute() {
      if (overrideEnabled) movementRevision++;
      if (overrideEnabled && suppressChase()) onManualOverride?.();
    },
    deliberateTarget() {
      if (isHeld() && overrideEnabled) {
        suppressChase();
        restoreOnRelease = suppressed;
      } else restoreChase();
    },
    stopChase: suppressChase,
    get secureLifted() { return secureLifted; },
    liftSecure() {
      if (!modes.state.secure) return secureLifted;
      secureLifted = true;
      setSecure(false);
      return true;
    },
    restoreSecure() {
      if (!secureLifted) return;
      secureLifted = false;
      setSecure(true);
    },
  };
}
