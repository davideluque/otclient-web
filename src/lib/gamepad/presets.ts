import { LAYER_COUNT, hasOwnBindings, hasPresets, keyOf, loadBindings, loadRepeatSlots, presetsKey as key, saveBindings, saveRepeatSlots, saved, validBinding } from './bindings';
import { slots } from './mapping';

/** Tabs on one line, also on a phone held sideways. */
export const MAX_PRESETS = 5;
export const MAX_PRESET_NAME = 14;
const SUGGESTED = ['Hunting', 'Boss', 'Town'];
const COUNT = LAYER_COUNT * slots.length;

/** `without`: hotkeys whose button is gone and that found no free one. Hotkeys shows them, to be put somewhere. */
interface Preset { name: string; words: string[]; repeat: boolean[]; without?: string[] }
/** Where a hotkey without a button goes: the L1 sets first, because most of these had L1. */
const PLACES = [1, 3, 2, 0].flatMap(set => slots.map((_, i) => set * slots.length + i));

const cleanName = (name: unknown): string => typeof name === 'string' ? name.trim().replace(/\s+/g, ' ').slice(0, MAX_PRESET_NAME).trim() : '';
function preset(value: Partial<Preset> | null): Preset | null {
  const name = cleanName(value?.name);
  if (!name || !Array.isArray(value?.words) || value.words.length !== COUNT) return null;
  const repeat = Array.isArray(value.repeat) && value.repeat.length === COUNT ? value.repeat.map(on => on === true) : Array<boolean>(COUNT).fill(false);
  const without = Array.isArray(value.without) ? value.without.filter(one => validBinding(one) !== '') : [];
  return { name, words: value.words.map(validBinding), repeat, ...without.length ? { without } : {} };
}

/**
 * Several sets of hotkeys for one character, one of them in use (#966). `words` and `repeat` are the ones in use:
 * the game and the editor work with these two arrays. All presets are saved in one piece, so what is read back
 * always belongs together. The ones in use are also written where they were before there were presets: only an older
 * version of the page reads them there.
 */
export function createPresets(words: string[], repeat: boolean[]) {
  let who: string | undefined, list: Preset[] = [], active = 0, settled = false, beginner = false;
  const now = () => ({ words: [...words], repeat: [...repeat] });
  function save(): void {
    list[active] = { ...list[active], ...now() };
    try { localStorage.setItem(keyOf(key, who), JSON.stringify({ active, list, settled, ...beginner ? { beginner } : {} })); } catch { /* They stay for this session. */ }
    saveBindings(words, who);
    saveRepeatSlots(repeat, who);
  }
  function fill(from: Preset): void {
    words.splice(0, words.length, ...from.words);
    repeat.splice(0, repeat.length, ...from.repeat);
  }
  function freeName(): string {
    const taken = names();
    let name = SUGGESTED.find(one => !taken.includes(one));
    for (let i = list.length + 1; !name; i++) if (!taken.includes('Preset ' + i)) name = 'Preset ' + i;
    return name;
  }
  function use(index: number): void {
    active = index;
    fill(list[index]);
    save();
  }
  function load(owner?: string): void {
    who = owner;
    words.splice(0, words.length, ...loadBindings(who));
    repeat.splice(0, repeat.length, ...loadRepeatSlots(who));
    list = [];
    active = 0;
    settled = beginner = false;
    try {
      // A character with hotkeys from before there were presets keeps those, whatever this device has for a new one.
      const value = (who && !hasPresets(who) && hasOwnBindings(who) ? null : saved(key, who)) as { active?: unknown; list?: unknown; settled?: unknown; beginner?: unknown } | null;
      settled = value?.settled === true;
      beginner = value?.beginner === true;
      const all: unknown[] = Array.isArray(value?.list) ? value.list.slice(0, MAX_PRESETS) : [];
      all.forEach((one, i) => {
        // The one in use has a second copy, in `words` now. Another one that cannot be read is gone, but only that one.
        const found = preset(one as Partial<Preset> | null) ?? (i === value!.active ? { name: freeName(), ...now() } : null);
        if (!found) return;
        if (i === value!.active) active = list.length;
        list.push(found);
      });
    } catch { /* The hotkeys in use are there without this. */ }
    if (!list.length) list = [{ name: SUGGESTED[0], ...now() }];
    fill(list[active]);
  }
  const names = () => list.map(({ name }) => name);
  load();
  return {
    load, save, names,
    /** Another tab saved these presets: what it wrote is newer, and saving the ones from here would undo it. */
    savedElsewhere(changed: string | null): void { if (changed === keyOf(key, who)) load(who); },
    get active() { return active; },
    use(index: number): void { if (index !== active && list[index]) { list[active] = { ...list[active], ...now() }; use(index); } },
    next(): void { this.use((active + 1) % list.length); },
    /** A copy of the one in use: two presets often differ in a few buttons only. */
    add(): boolean {
      if (list.length >= MAX_PRESETS) return false;
      const name = freeName();
      list[active] = { ...list[active], ...now() };
      list.push({ name, ...now() });
      use(list.length - 1);
      return true;
    },
    rename(name: string): boolean {
      const clean = cleanName(name);
      if (!clean || list.some((one, i) => i !== active && one.name === clean)) return false;
      list[active].name = clean;
      save();
      return true;
    },
    /** Hotkeys of the one in use that have no button. */
    without: (): readonly string[] => list[active].without ?? [],
    /** Puts the first of them on this button. What was there takes its place, so nothing gets lost. */
    putFirst(slot: number): void {
      const [first, ...rest] = list[active].without ?? [];
      if (!first) return;
      if (words[slot]) rest.unshift(words[slot]);
      words[slot] = first;
      repeat[slot] = false;
      list[active].without = rest;
      save();
    },
    dropFirst(): void { list[active].without = list[active].without?.slice(1); save(); },
    /** A new character: nothing of it ever had another button. */
    begin(): void { settled = beginner = true; save(); },
    /** It started here without a vocation, and has not got the first spells of one yet. */
    get beginner() { return beginner; },
    /**
     * The first spells of a vocation: they take the places of the beginner's spells, which stop working, in every
     * preset. In the one in use the rest goes to its place if that is empty. What the player chose or cleared stays.
     * Returns the new ones in the preset in use.
     */
    learn(before: readonly string[], first: readonly string[]): string[] {
      list[active] = { ...list[active], ...now() };
      const next = new Map(before.flatMap((word, i): [string, string][] => word ? [[word, first[i]]] : []));
      list = list.map(one => ({ ...one, words: one.words.map(word => next.get(word) ?? word) }));
      const had = [...words], mine = list[active].words;
      first.forEach((word, i) => { if (word && !before[i] && !mine[i] && !mine.includes(word)) mine[i] = word; });
      fill(list[active]);
      beginner = false;
      save();
      return [...new Set(words.filter((word, i) => word && word !== had[i]))];
    },
    /**
     * Once for each character: `gone` had buttons that cannot have a hotkey any more. In every preset each goes to a
     * free button, or waits in `without`. `elsewhere`: it has another button that is the same in every preset.
     * Returns what happened in the preset in use, or null when there was nothing to do.
     */
    settle(gone: readonly string[], elsewhere: (binding: string) => boolean): { moved: { binding: string; slot: number }[]; without: string[]; others: boolean } | null {
      if (settled || !gone.length) return null;
      settled = true;
      list[active] = { ...list[active], ...now() };
      let others = false;
      const moved: { binding: string; slot: number }[] = [];
      list.forEach((one, i) => {
        for (const binding of gone) {
          if (one.words.includes(binding) || one.without?.includes(binding) || elsewhere(binding)) continue;
          const slot = PLACES.find(place => !one.words[place]);
          if (slot === undefined) one.without = [...one.without ?? [], binding];
          else {
            one.words[slot] = binding;
            one.repeat[slot] = false;
          }
          if (i !== active) others = true;
          else if (slot !== undefined) moved.push({ binding, slot });
        }
      });
      fill(list[active]);
      save();
      const without = [...list[active].without ?? []];
      return moved.length || without.length || others ? { moved, without, others } : null;
    },
    /** The one in use goes; the last one stays. */
    remove(): boolean {
      if (list.length < 2) return false;
      list.splice(active, 1);
      use(Math.max(0, active - 1));
      return true;
    },
  };
}
export type Presets = ReturnType<typeof createPresets>;
