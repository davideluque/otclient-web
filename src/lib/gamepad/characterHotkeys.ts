import { savedSpellSlots } from '../spells';
import { hasOwnBindings, starterBindings, validBinding, VOCATION_LEVEL } from './bindings';
import type { HotkeyOwner } from './hotkeyOwner';
import { createPresets } from './presets';

/** The hotkeys of the character in the game: one place for the controller, the keys, the mouse and a finger. */
function createCharacterHotkeys() {
  const words: string[] = [], repeat: boolean[] = [];
  const presets = createPresets(words, repeat);
  let owner: HotkeyOwner | null = null;
  /** In this session: a beginner was seen, and the player was told about the vocation. */
  let levelSeen = false, toldVocation = false;
  return {
    /** The ones in use, and with which of them the game repeats. The arrays stay the same ones. */
    words, repeat, presets,
    get owner() { return owner; },
    enter(who: HotkeyOwner | null): void {
      owner = who;
      levelSeen = toldVocation = false;
      presets.load(who?.id);
      // A character without hotkeys of its own starts with the old touch spells anyway (loadBindings).
      if (who) presets.adopt(hasOwnBindings(who.id) ? (savedSpellSlots() ?? []).map(validBinding).filter(Boolean) : []);
    },
    /** A beginner gets hotkeys that work, and hears about the vocation's spells later (#909). `menu`: what opens the menu. */
    level(level: number, menu: string): string | null {
      const starter = owner && starterBindings();
      if (!starter) return null;
      if (level < VOCATION_LEVEL) {
        if (levelSeen || hasOwnBindings(owner!.id)) return null;
        levelSeen = true;
        words.splice(0, words.length, ...starter);
        presets.begin();
        return null;
      }
      if (toldVocation) return null;
      toldVocation = true;
      return words.every((word, i) => word === starter[i])
        ? 'Your vocation has better spells. Choose them in ' + menu + ' → Hotkeys.' : null;
    },
  };
}

export const characterHotkeys = createCharacterHotkeys();
