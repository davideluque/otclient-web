import { LAYER_COUNT, hasOwnBindings, hasPresets, keyOf, loadBindings, loadRepeatSlots, presetsKey as key, saveBindings, saveRepeatSlots, saved, validBinding } from './bindings';
import { slots } from './mapping';

/** Tabs on one line, also on a phone held sideways. */
export const MAX_PRESETS = 5;
export const MAX_PRESET_NAME = 14;
const SUGGESTED = ['Hunting', 'Boss', 'Town'];
export const PRESET_SLOTS = LAYER_COUNT * slots.length;

export interface Preset { name: string; words: string[]; repeat: boolean[] }

const cleanName = (name: unknown): string => typeof name === 'string' ? name.trim().replace(/\s+/g, ' ').slice(0, MAX_PRESET_NAME).trim() : '';
export function preset(value: Partial<Preset> | null): Preset | null {
  const name = cleanName(value?.name);
  if (!name || !Array.isArray(value?.words) || value.words.length !== PRESET_SLOTS) return null;
  const repeat = Array.isArray(value.repeat) && value.repeat.length === PRESET_SLOTS ? value.repeat.map(on => on === true) : Array<boolean>(PRESET_SLOTS).fill(false);
  return { name, words: value.words.map(validBinding), repeat };
}

function freeName(list: readonly Preset[]): string {
  const taken = list.map(({ name }) => name);
  let name = SUGGESTED.find(one => !taken.includes(one));
  for (let i = list.length + 1; !name; i++) if (!taken.includes('Preset ' + i)) name = 'Preset ' + i;
  return name;
}

export interface PresetList {
  list: Preset[];
  active: number;
  /** The character started without a vocation, and has not got the first spells of one yet. */
  beginner: boolean;
}
/** What this browser has for a character, or what a new one starts with. There is always one preset. */
export function loadPresets(who?: string): PresetList {
  const now = (): Omit<Preset, 'name'> => ({ words: loadBindings(who), repeat: loadRepeatSlots(who) });
  const list: Preset[] = [];
  let active = 0, beginner = false;
  try {
    // A character with hotkeys from before there were presets keeps those, whatever this device has for a new one.
    const value = (who && !hasPresets(who) && hasOwnBindings(who) ? null : saved(key, who)) as { active?: unknown; list?: unknown; beginner?: unknown } | null;
    beginner = value?.beginner === true;
    const all: unknown[] = Array.isArray(value?.list) ? value.list.slice(0, MAX_PRESETS) : [];
    all.forEach((one, i) => {
      // The one in use has a second copy. Another one that cannot be read is gone, but only that one.
      const found = preset(one as Partial<Preset> | null) ?? (i === value!.active ? { name: freeName(list), ...now() } : null);
      if (!found) return;
      if (i === value!.active) active = list.length;
      list.push(found);
    });
  } catch { /* The hotkeys in use are there without this. */ }
  if (!list.length) list.push({ name: SUGGESTED[0], ...now() });
  return { list, active, beginner };
}

/**
 * All presets of a character, in one piece: what is read back always belongs together. The ones in use are also written
 * where they were before there were presets: only an older version of the page reads them there.
 */
export function savePresets({ list, active, beginner }: PresetList, who?: string): void {
  try { localStorage.setItem(keyOf(key, who), JSON.stringify({ active, list, ...beginner && { beginner } })); } catch { /* They stay for this session. */ }
  saveBindings(list[active].words, who);
  saveRepeatSlots(list[active].repeat, who);
}

/**
 * Several sets of hotkeys for one character, one of them in use (#966). `words` and `repeat` are the ones in use:
 * the game and the editor work with these two arrays.
 */
export function createPresets(words: string[], repeat: boolean[]) {
  let who: string | undefined, list: Preset[] = [], active = 0, beginner = false;
  const now = () => ({ words: [...words], repeat: [...repeat] });
  function save(): void {
    list[active] = { ...list[active], ...now() };
    savePresets({ list, active, beginner }, who);
  }
  function fill(from: Preset): void {
    words.splice(0, words.length, ...from.words);
    repeat.splice(0, repeat.length, ...from.repeat);
  }
  function use(index: number): void {
    active = index;
    fill(list[index]);
    save();
  }
  function load(owner?: string): void {
    who = owner;
    ({ list, active, beginner } = loadPresets(who));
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
      const name = freeName(list);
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
    /** A new character begins with the ones in use. */
    begin(): void { beginner = true; save(); },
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
