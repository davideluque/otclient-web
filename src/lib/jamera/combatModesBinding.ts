import { createLootList, type LootList } from '../loot/lootList';
import { Discover } from '../discover/state';
import { createFrags, type FragsHandle } from '../frags/page';
import { setCarriedAmounts } from '../items/hotkeyItems';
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
  readonly discover?: Discover;
  readonly frags?: FragsHandle;
  readonly lootList?: LootList;
  readonly canLootNearby: boolean;
  lootNearby(): void;
  update(next: Partial<CombatModesState>): void;
  /** The modes in effect. Secure mode can be off for one fight. */
  subscribe(changed: (state: CombatModesState) => void): () => void;
  readonly modes: CombatModesHandle;
  readonly overrideEnabled: boolean;
  setOverrideEnabled(on: boolean): void;
  manualDirection(held: boolean, hasTarget: boolean): void;
  beforeTarget(): void;
  manualRoute(): void;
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
  let secureLifted = false;

  function commit(state: CombatModesState, choseSecure: boolean): void {
    if (choseSecure) secureLifted = false;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...state, secure: state.secure || secureLifted }));
    } catch { /* Session settings remain usable. */ }
    send(state);
    if (choseSecure) onSecure?.(state.secure);
  }
  const modes = createCombatModes(load());
  send(modes.state, false);

  const { lootNearby: loot, discover: wire, carriedItems, lootList: lists, frags: kills } = client.getProtocol();
  const discover = wire && new Discover(wire, packet => client.send(packet));
  const frags = kills && createFrags(kills, packet => client.send(packet));
  const lootList = lists && createLootList(lists, packet => client.send(packet), showPopup);
  let canLootNearby = false;
  function receive(text: string): void {
    discover?.receive(text);
    frags?.receive(text);
    lootList?.receive(text);
    const carried = carriedItems?.parse(text);
    if (carried === 'offer') client.send(carriedItems!.buildRequest(), false);
    else if (carried) setCarriedAmounts(carried.amounts);
  }
  if (loot) {
    client.getDispatcher().on(loot.opcode, packet => {
      if (loot.parseReply(packet, receive)) canLootNearby = true;
    });
    client.send(loot.buildQuery(), false);
  }

  function setSecure(on: boolean): void {
    modes.setState({ secure: on });
    send(modes.state);
    onSecure?.(on);
  }

  /** The player walks: chase goes off, and stays off until the player turns it on again. */
  function walked(): void {
    if (!overrideEnabled || !modes.state.chase) return;
    modes.setState({ chase: false });
    commit(modes.state, false);
    onManualOverride?.();
  }

  return {
    modes, discover, frags, lootList,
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
      commit(modes.state, next.secure !== undefined);
    },
    get overrideEnabled() { return overrideEnabled; },
    setOverrideEnabled(on) {
      overrideEnabled = on;
      try { localStorage.setItem('otclient.manualChaseOverride',String(on)); } catch { /* Session only. */ }
    },
    manualDirection(held, hasTarget) { if (held && hasTarget) walked(); },
    beforeTarget() { if (readHeld?.()) walked(); },
    manualRoute: walked,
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
