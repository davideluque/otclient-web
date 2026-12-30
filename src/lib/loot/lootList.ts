import type { OutputPacket } from '../net/common/OutputPacket';

export type LootChoice = 'all' | 'except' | 'only';
export interface LootState {
  choice: LootChoice;
  never: readonly number[];
  only: readonly number[];
}
export const lootLimit = 500;

export interface LootListProtocol {
  coins: readonly number[];
  parse(text: string): 'offer' | 'wait' | 'refused' | { revision: string; state?: LootState } | undefined;
  build(revision: string, state: LootState): OutputPacket;
}

/** One login. Edits replace the state, so the copy on its way and the last saved copy stay intact. */
export function createLootList(wire: LootListProtocol, send: (packet: OutputPacket) => boolean, notice: (message: string) => void) {
  let offered = false, triedOnly = false, savedOnly = false;
  let revision = '0', saved: LootState = { choice: 'all', never: [], only: [] };
  let state = saved, sending: LootState | undefined;
  let retry: ReturnType<typeof setTimeout> | undefined;
  const listeners = new Set<() => void>();
  function changed() { for (const listener of listeners) listener(); }

  function refused() {
    sending = undefined;
    state = saved;
    triedOnly = savedOnly;
    changed();
    notice('The loot list could not be saved.');
  }

  function save() {
    if (!offered || sending || retry !== undefined || state === saved) return;
    sending = state;
    try { if (send(wire.build(revision, state))) return; }
    catch { /* The connection closed. */ }
    refused();
  }

  function receive(text: string) {
    const reply = wire.parse(text);
    if (!reply) return;
    if (reply === 'offer') {
      offered = true;
      changed();
    } else if (typeof reply === 'object' && reply.state) {
      const conflict = !!sending || retry !== undefined;
      clearTimeout(retry);
      retry = undefined;
      sending = undefined;
      revision = reply.revision;
      state = saved = reply.state;
      savedOnly ||= state.choice === 'only' || state.only.length > 0;
      triedOnly = savedOnly;
      changed();
      if (conflict) notice('The loot list was changed on another device.');
    } else if (sending) {
      if (reply === 'refused') return refused();
      if (reply === 'wait') {
        retry = setTimeout(() => { retry = undefined; save(); }, 3000);
      } else {
        revision = reply.revision;
        saved = sending;
        savedOnly ||= saved.choice === 'only' || saved.only.length > 0;
      }
      sending = undefined;
      save();
    }
  }

  /** `say`: the answer to a choice in a menu, where nothing else shows it. */
  function edit(next: LootState, say?: string) {
    if (next.never.length + next.only.length > lootLimit) {
      notice('The loot list is full.');
      return;
    }
    state = next;
    triedOnly ||= state.choice === 'only';
    if (say) notice(say);
    changed();
    save();
  }

  function choose(choice: LootChoice) {
    if (!offered || choice === state.choice) return;
    const only = choice === 'only' && !triedOnly ? wire.coins : state.only;
    edit({ ...state, choice, only });
  }

  function toggle(id: number, inMenu = false) {
    if (!offered || !Number.isInteger(id) || id < 1 || id > 65535) return;
    const key = state.choice === 'only' ? 'only' : 'never', list = state[key];
    const listed = list.includes(id), all = state.choice === 'all';
    const say = key === 'only' ? listed ? 'No longer looted.' : 'Always looted from now on.'
      : listed ? 'Looted again from now on.' : 'Never looted from now on.' + (all ? ' What to loot is now: All but my list.' : '');
    edit({ ...state, choice: all && !listed ? 'except' : state.choice, [key]: listed ? list.filter(item => item !== id) : [...list, id] },
      inMenu ? say : undefined);
  }

  return {
    get offered() { return offered; },
    get state() { return state; },
    receive, choose, toggle,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    destroy() {
      clearTimeout(retry);
      offered = false;
      changed();
      listeners.clear();
    },
  };
}

export type LootList = ReturnType<typeof createLootList>;

export function lootAction(list: LootList | undefined, id: number) {
  if (!list?.offered) return;
  const { choice, never, only } = list.state;
  const label = choice === 'only'
    ? only.includes(id) ? 'Stop looting this' : 'Always loot this'
    : never.includes(id) ? 'Loot this again' : 'Never loot this';
  return { label, onSelect: () => list.toggle(id, true) };
}
