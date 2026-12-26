import { savedSpellSlots } from '../spells';
import { hasOwnBindings, hasSavedBindings, starterBindings, validBinding, VOCATION_LEVEL } from './bindings';
import { hotkeyName } from './hotkeyArt';
import type { HotkeyOwner } from './hotkeyOwner';
import { createPresets } from './presets';
import { touchSlots } from './touchNames';

/** Somebody has played with a controller on this device: its hotkeys stay on its buttons. */
function controllerKnown(): boolean {
  if (document.documentElement.classList.contains('pad-active')) return true;
  try {
    return Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i) ?? '').some(key => /^jamera\.(pad|controller|controllerGestures)\./.test(key));
  } catch { return false; }
}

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
    /**
     * The three spells from before a finger and the keys had these hotkeys (#969) stay where they were: on F1, F2 and F3.
     * Where a controller's hotkey has that place already, they go to a free one, and this says once which.
     * After level(), which decides what a beginner has.
     */
    keepTouchSpells(name: (slot: number) => string): string | null {
      if (!owner) return null;
      if (!hasSavedBindings(owner.id) && !controllerKnown()) {
        // Nothing saved: the first six hotkeys start with these three (loadBindings).
        const first = words.slice(0, touchSlots.length);
        touchSlots.forEach((slot, i) => { words[slot] = first[i]; });
        presets.save();
      }
      const news = presets.adopt((savedSpellSlots() ?? []).map(validBinding), touchSlots);
      if (!news) return null;
      const lines = news.moved.map(({ binding, slot }) => 'Your spell ' + hotkeyName(binding) + (slot < 0 ? ' has no button now. Put it on one in Hotkeys.' : ' is now on ' + name(slot) + '.'));
      if (news.others) lines.push('Your other presets changed too: see Hotkeys.');
      return lines.join(' ');
    },
  };
}

export const characterHotkeys = createCharacterHotkeys();
