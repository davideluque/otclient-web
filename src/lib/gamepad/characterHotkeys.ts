import { FIRST_SPELLS } from '../spells';
import { firstBindings, hasOwnBindings, VOCATION_LEVEL } from './bindings';
import { hotkeyName } from './hotkeyArt';
import { loadVocation, type HotkeyOwner } from './hotkeyOwner';
import { createPresets } from './presets';

/** The hotkeys of the character in the game: one place for the controller, the keys, the mouse and a finger. */
function createCharacterHotkeys() {
  const words: string[] = [], repeat: boolean[] = [];
  const presets = createPresets(words, repeat);
  let owner: HotkeyOwner | null = null;
  /** In this session: a beginner was seen, and the player was told about the vocation. */
  let levelSeen = false, toldVocation = false;
  /** Whether this character still has to get the first spells of its vocation. */
  const waits = (): boolean => !!owner && (owner.level() ?? 0) >= VOCATION_LEVEL && (presets.beginner || !hasOwnBindings(owner.id));
  function learn(): string | null {
    const vocation = loadVocation(owner);
    if (!FIRST_SPELLS || !vocation || vocation === 'none') return null;
    const before = firstBindings(FIRST_SPELLS.none);
    // One that never had hotkeys gets them as if it had begun here.
    if (!presets.beginner) words.splice(0, words.length, ...before);
    const names = presets.learn(before, firstBindings(FIRST_SPELLS[vocation])).map(hotkeyName);
    return names.length ? 'New hotkeys: ' + names.join(', ').replace(/, ([^,]*)$/, ' and $1') + '.' : null;
  }
  return {
    /** The ones in use, and with which of them the game repeats. The arrays stay the same ones. */
    words, repeat, presets,
    get owner() { return owner; },
    enter(who: HotkeyOwner | null): void {
      owner = who;
      levelSeen = toldVocation = false;
      presets.load(who?.id);
    },
    /**
     * The first hotkeys (#909, #965): a beginner gets the two spells everybody can cast, and from level 8 on those of
     * the vocation. Returns what to tell the player. `menu`: what opens the menu.
     */
    level(level: number, menu: string): string | null {
      if (!owner || !FIRST_SPELLS) return null;
      if (level >= VOCATION_LEVEL) {
        if (!waits() || toldVocation) return null;
        const text = learn();
        toldVocation = true;
        return text ?? 'When you have a vocation, choose it in ' + menu + ' → Hotkeys. You get its first spells there.';
      }
      if (levelSeen || hasOwnBindings(owner.id)) return null;
      levelSeen = true;
      words.splice(0, words.length, ...firstBindings(FIRST_SPELLS.none));
      presets.begin();
      return null;
    },
    /** The player has just said which vocation it is. */
    vocationChosen: (): string | null => waits() ? learn() : null,
  };
}

export const characterHotkeys = createCharacterHotkeys();
