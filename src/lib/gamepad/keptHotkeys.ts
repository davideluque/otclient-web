import { asciiJson, type KeptParts } from '../characterStore';
import { hasOwnBindings, keyOf, loadLootButton, saveLootButton } from './bindings';
import { gestureEdits, gesturesKey, loadGestures } from './gesturePreferences';
import { lootButtons } from './mapping';
import { loadPresets, MAX_PRESETS, preset, PRESET_SLOTS, savePresets, type Preset } from './presets';

const presetName = (i: number): string => 'preset' + (i + 1);

/** Short: the empty hotkeys at the end are left out, and only the places that repeat are named. */
function presetText({ name, words, repeat }: Preset): string {
  let used = words.length;
  while (used && !words[used - 1]) used--;
  return asciiJson({ name, words: words.slice(0, used), repeat: repeat.flatMap((on, i) => on ? [i] : []) });
}
function readPreset(text: string): Preset | null {
  try {
    const value = JSON.parse(text) as { name?: unknown; words?: unknown; repeat?: unknown } | null;
    if (!Array.isArray(value?.words) || !Array.isArray(value.repeat) || value.words.length > PRESET_SLOTS) return null;
    const { words, repeat } = value as { words: string[]; repeat: unknown[] };
    return preset({ name: value.name as string, words: Array.from({ length: PRESET_SLOTS }, (_, i) => words[i] ?? ''),
      repeat: Array.from({ length: PRESET_SLOTS }, (_, i) => repeat.includes(i)) });
  } catch { return null; }
}

/** The hotkeys of a character as the server keeps them (#965). `written`: the server had newer ones. */
export function keptHotkeys(who: string, written: () => void): KeptParts {
  return {
    last: 'hotkeys',
    tooLong: 'One of your presets is too long for the server, so it stays on this device only. Shorter texts help.',
    read() {
      const own = hasOwnBindings(who), { active, list, beginner } = loadPresets(who);
      const parts: Record<string, string> = {};
      // What everybody starts with is nobody's choice.
      for (let i = 0; i < MAX_PRESETS; i++) parts[presetName(i)] = own && list[i] ? presetText(list[i]) : '';
      parts.hotkeys = own ? asciiJson({ active, loot: loadLootButton(who), buttons: gestureEdits(loadGestures(who)), ...beginner && { beginner } }) : '';
      return parts;
    },
    write(parts) {
      let chosen: { active?: unknown; loot?: unknown; buttons?: unknown; beginner?: unknown } = {};
      try { chosen = JSON.parse(parts.hotkeys || '{}') as typeof chosen ?? {}; } catch { /* The presets count without it. */ }
      const list: Preset[] = [];
      let active = 0;
      for (let i = 0; i < MAX_PRESETS; i++) {
        const found = readPreset(parts[presetName(i)] || 'null');
        if (!found) continue;
        if (i === chosen.active) active = list.length;
        list.push(found);
      }
      if (list.length) savePresets({ list, active, beginner: chosen.beginner === true }, who);
      const loot = lootButtons.find(button => button === chosen.loot);
      if (loot) saveLootButton(loot, who);
      if (typeof chosen.buttons === 'object' && chosen.buttons)
        try { localStorage.setItem(keyOf(gesturesKey, who), JSON.stringify(chosen.buttons)); } catch { /* The ones from before stay. */ }
      written();
    },
  };
}
