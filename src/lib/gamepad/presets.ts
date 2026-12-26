import { LAYER_COUNT, keyOf, loadBindings, loadRepeatSlots, saveBindings, saveRepeatSlots, saved, validBinding } from './bindings';
import { slots } from './mapping';

/** Tabs on one line, also on a phone held sideways. */
export const MAX_PRESETS = 5;
export const MAX_PRESET_NAME = 14;
const key = 'jamera.controllerPresets';
const SUGGESTED = ['Hunting', 'Boss', 'Town'];
const COUNT = LAYER_COUNT * slots.length;

interface Preset { name: string; words: string[]; repeat: boolean[] }

const cleanName = (name: unknown): string => typeof name === 'string' ? name.trim().replace(/\s+/g, ' ').slice(0, MAX_PRESET_NAME).trim() : '';
function preset(value: Partial<Preset> | null): Preset | null {
  const name = cleanName(value?.name);
  if (!name || !Array.isArray(value?.words) || value.words.length !== COUNT) return null;
  const repeat = Array.isArray(value.repeat) && value.repeat.length === COUNT ? value.repeat.map(on => on === true) : Array<boolean>(COUNT).fill(false);
  return { name, words: value.words.map(validBinding), repeat };
}

/**
 * Several sets of hotkeys for one character, one of them in use (#966). `words` and `repeat` are the ones in use:
 * the game and the editor work with these two arrays, and they are saved where they always were. Here are the
 * names, and what the other presets hold.
 */
export function createPresets(words: string[], repeat: boolean[]) {
  let who: string | undefined, list: Preset[] = [], active = 0;
  const now = () => ({ words: [...words], repeat: [...repeat] });
  function save(): void {
    list[active] = { name: list[active].name, ...now() };
    try { localStorage.setItem(keyOf(key, who), JSON.stringify({ active, list })); } catch { /* They stay for this session. */ }
    saveBindings(words, who);
    saveRepeatSlots(repeat, who);
  }
  function use(index: number): void {
    active = index;
    words.splice(0, words.length, ...list[index].words);
    repeat.splice(0, repeat.length, ...list[index].repeat);
    save();
  }
  function load(owner?: string): void {
    who = owner;
    words.splice(0, words.length, ...loadBindings(who));
    repeat.splice(0, repeat.length, ...loadRepeatSlots(who));
    list = [];
    active = 0;
    try {
      const value = saved(key, who) as { active?: unknown; list?: unknown } | null;
      const found = Array.isArray(value?.list) ? value.list.slice(0, MAX_PRESETS).map(preset) : [];
      // One that cannot be read would move the others to a wrong place: then only the one in use is left.
      if (found.length && found.every((one): one is Preset => one !== null) && Number.isInteger(value?.active) && found[value!.active as number]) {
        list = found;
        active = value!.active as number;
      }
    } catch { /* The hotkeys in use are there without this. */ }
    if (!list.length) list = [{ name: SUGGESTED[0], ...now() }];
  }
  const names = () => list.map(({ name }) => name);
  load();
  return {
    load, save, names,
    get active() { return active; },
    use(index: number): void { if (index !== active && list[index]) { list[active] = { name: list[active].name, ...now() }; use(index); } },
    next(): void { this.use((active + 1) % list.length); },
    /** A copy of the one in use: two presets often differ in a few buttons only. */
    add(): boolean {
      if (list.length >= MAX_PRESETS) return false;
      const taken = names();
      let name = SUGGESTED.find(one => !taken.includes(one));
      for (let i = list.length + 1; !name; i++) if (!taken.includes('Preset ' + i)) name = 'Preset ' + i;
      list[active] = { name: list[active].name, ...now() };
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
