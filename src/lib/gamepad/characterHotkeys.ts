import { createKeyMap } from '../keyMap';
import { parseHotkey } from '../hotkey';
import { FIRST_SPELLS, type Vocation } from '../spells';
import { firstBindings, hasPresets, VOCATION_LEVEL } from './bindings';
import { hotkeyName } from './hotkeyArt';
import { loadVocation, saveVocation, vocations, type HotkeyOwner } from './hotkeyOwner';
import { createPresets } from './presets';

/** The hotkeys of the character in the game: one place for the controller, the keys, the mouse and a finger. */
function createCharacterHotkeys() {
  const presets = createPresets();
  const { words, repeat } = presets;
  const keys = createKeyMap(words, repeat, /Mac/.test(navigator.platform));
  let owner: HotkeyOwner | null = null;
  /** In this session: a beginner was seen, and the first spells of the vocation were given. Holds also where nothing can be saved. */
  let levelSeen = false, learned = false;
  /** What the server said in this session. */
  let heard: Vocation | null = null;
  /** Whether this character still has to get the first spells of its vocation. */
  const waits = (): boolean => !learned && !!owner && (owner.level() ?? 0) >= VOCATION_LEVEL && (presets.beginner || !hasPresets(owner.id));
  function learn(): string | null {
    const vocation = loadVocation(owner);
    if (!FIRST_SPELLS || !vocation || vocation === 'none') return null;
    // Another tab can have changed them, or done this already.
    if (hasPresets(owner!.id)) {
      presets.load(owner!.id);
      if (!presets.beginner) return null;
    }
    learned = true;
    const before = firstBindings(FIRST_SPELLS.none);
    // One that never had hotkeys gets them as if it had begun here.
    if (!presets.beginner) words.splice(0, words.length, ...before);
    const names = presets.learn(before, firstBindings(FIRST_SPELLS[vocation]))
      // The names of items may still be loading.
      .map(word => parseHotkey(word).item ? 'a potion' : hotkeyName(word));
    if (names.length) hotkeys.onLearned?.();
    return names.length ? 'New hotkeys: ' + names.join(', ').replace(/, ([^,]*)$/, ' and $1') + '.' : null;
  }
  const hotkeys = {
    /** The ones in use, and with which of them the game repeats. The arrays stay the same ones. */
    words, repeat, presets, keys,
    onLearned: null as (() => void) | null,
    get owner() { return owner; },
    enter(who: HotkeyOwner | null): void {
      owner = who;
      levelSeen = learned = false;
      heard = null;
      presets.load(who?.id);
      keys.load(who?.id);
    },
    /**
     * The first hotkeys (#909, #965): a beginner gets the two spells everybody can cast, and from level 8 on those of
     * the vocation, once the server has said it. Until then nothing changes. Returns what to tell the player.
     */
    level(level: number): string | null {
      if (!owner || !FIRST_SPELLS) return null;
      if (level >= VOCATION_LEVEL) return waits() ? learn() : null;
      if (levelSeen || hasPresets(owner.id)) return null;
      levelSeen = true;
      words.splice(0, words.length, ...firstBindings(FIRST_SPELLS.none));
      presets.begin();
      return null;
    },
    /** Whether to ask the server for the vocation: once in each session, and again while there is none at the level that brings one. */
    vocationMissing: (): boolean => !!owner && vocations.length > 0
      && (!heard || heard === 'none' && (owner.level() ?? 0) >= VOCATION_LEVEL),
    /** The server has said it. Returns what to tell the player. */
    vocationHeard(vocation: Vocation): string | null {
      if (!owner) return null;
      heard = vocation;
      saveVocation(owner, vocation);
      return waits() ? learn() : null;
    },
  };
  return hotkeys;
}

export const characterHotkeys = createCharacterHotkeys();
