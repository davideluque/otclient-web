import { asciiJson, type KeptParts } from '../characterStore';
import { debugConsole } from '../debugConsole';
import { createCombatModes, type CombatModesHandle, type CombatModesState } from '../combatModes';
import { telemetry } from './telemetry';
import type { GameClient } from '../net/common/GameClient';

/**
 * Live combat modes: every change sends 0xA0 (fight/chase/secure) and
 * persists to localStorage; the saved state is restored and re-sent on
 * every login so the server matches what Settings shows. Each character has its own, and starts with what this
 * browser had before that.
 */
export interface CombatModesBindingHandle {
  update(next: Partial<CombatModesState>): void;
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
  /** The player's choice as the server keeps it (#965). Null without a character. */
  readonly kept: KeptParts | null;
}

const STORAGE_KEY = 'jamera.combatModes';

const keyOf = (who?: string): string => who ? STORAGE_KEY + ':' + who : STORAGE_KEY;
function load(who?: string): Partial<CombatModesState> {
  try {
    return JSON.parse(localStorage.getItem(keyOf(who)) ?? localStorage.getItem(STORAGE_KEY) ?? '{}') as Partial<CombatModesState>;
  } catch {
    return {};
  }
}

export function bindCombatModes(client: GameClient, onManualOverride?: () => void, readHeld?: () => boolean,
  /** Told whenever secure mode really goes on or off. */
  onSecure?: (on: boolean) => void, who?: string): CombatModesBindingHandle {
  const send = (state: CombatModesState, fromPlayer = true): void => {
    try {
      client.send(client.getProtocol().actions.buildFightModes(state.fightMode, state.chase, state.secure), fromPlayer);
      telemetry('fight-modes', { ...state });
    } catch (e) {
      debugConsole?.warn('[jamera] fight modes send failed:', e instanceof Error ? e.message : e);
    }
  };

  let overrideEnabled = true;
  try { overrideEnabled = localStorage.getItem('jamera.manualChaseOverride') !== 'false'; } catch { /* Session default. */ }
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

  function commit(state: CombatModesState, choseChase: boolean, choseSecure: boolean, fromPlayer: boolean) {
    if (choseSecure) secureLifted = false;
    const savedChase = state.chase || (!choseChase && suppressed);
    if (choseChase) {
      suppressed = state.chase && overrideEnabled && isHeld();
      restoreOnRelease = false;
      modes.setState({ chase: savedChase && !suppressed });
    }
    try {
      localStorage.setItem(keyOf(who), JSON.stringify({ ...state, chase: savedChase, secure: state.secure || secureLifted }));
    } catch { /* Session settings remain usable. */ }
    send(modes.state, fromPlayer);
    if (choseSecure) onSecure?.(modes.state.secure);
  }
  const modes = createCombatModes(load(who));
  send(modes.state, false);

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

  function update(next: Partial<CombatModesState>, fromPlayer = true): void {
    modes.setState(next);
    commit(modes.state, next.chase !== undefined, next.secure !== undefined, fromPlayer);
  }

  return {
    modes, update,
    kept: who ? {
      read() {
        try {
          const saved = localStorage.getItem(keyOf(who));
          if (saved === null) return { fight: '' };
          const { fightMode, chase, secure } = createCombatModes(JSON.parse(saved) as Partial<CombatModesState>).state;
          return { fight: asciiJson({ fightMode, chase, secure }) };
        } catch { return { fight: '' }; }
      },
      write({ fight }) {
        // What is missing or wrong in it is safe: balanced, no chase, secure mode on.
        let theirs: CombatModesState;
        try { theirs = createCombatModes(JSON.parse(fight || 'null') as Partial<CombatModesState> | null).state; } catch { return; /* The choice from here stays. */ }
        const { secure, ...rest } = theirs;
        // Off for one fight: that fight goes on, and secure mode comes back after it as always.
        update(secureLifted && secure ? rest : theirs, false);
      },
    } : null,
    get overrideEnabled() { return overrideEnabled; },
    setOverrideEnabled(on) {
      overrideEnabled = on;
      try { localStorage.setItem('jamera.manualChaseOverride',String(on)); } catch { /* Session only. */ }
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
