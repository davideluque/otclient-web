import { GAME_NAME } from '../gameName';
import { namedAction } from '../gamepad/actions';
import { hotkeyName } from '../gamepad/hotkeyArt';
import { slots } from '../gamepad/mapping';
import { touchNumber } from '../gamepad/touchNames';
import { FIRST_SPELLS } from '../spells';

/** How somebody plays. A letter about buttons comes once for each way, because its words differ. */
export type Way = 'pad' | 'touch' | 'keys';

/**
 * What this player presses for the things the letters speak of, ready for the text: `{cross}` is a button of the
 * controller, `[[exura]]` the picture of a hotkey. Null: they have changed it, and no letter can say it simply.
 */
export interface Buttons {
  heal: string | null;
  strike: string | null;
  attack: string | null;
  loot: string | null;
  /** The names of the spells in the first set. */
  spells: string | null;
}

/** What is true in the game now. Everything beside the player is on their floor and in reach. */
export interface Facts {
  steps: number;
  level: number;
  /** A monster in view: beside the player, or further away. */
  monster: 'beside' | 'far' | null;
  target: boolean;
  /** Lost health in the last seconds. */
  hurt: boolean;
  /** The player's own kill lies beside them. */
  body: boolean;
  wayUp: boolean;
  /** Somebody who hears the player and is not a player. */
  person: boolean;
  depot: boolean;
  /** Since the page was opened, a fight cost half of the health. */
  halfLost: boolean;
  /** Since the page was opened, the first spells of the vocation came. */
  newSpells: boolean;
  /** How long ago the letter about them was read; Infinity when it was not. */
  sinceSpells: number;
}

export type PictureName = 'boots' | 'two-hands' | 'sword-and-shield' | 'bag' | 'ladder' | 'red-drink' | 'merchant' | 'chest' | 'sealed-letter' | 'open-letter';

export interface Letter {
  /** Saved in the browser: never change it. */
  id: string;
  title: string;
  picture: PictureName;
  /** The same words for everybody, or those for one way to play. */
  text: ((buttons: Buttons) => string) | Record<Way, (buttons: Buttons) => string>;
  /** Without these it does not come. */
  needs?: readonly (keyof Buttons)[];
  /** The moment it is useful. */
  when(facts: Facts): boolean;
  /** It is about a monster: one in view does not send it away, as long as there is no fight. */
  monsterInView?: boolean;
  /** The player does it already: nothing has to be shown. */
  learned?(facts: Facts): boolean;
}

/** Not at once after the new spells: one thought at a time. */
const SETS_AFTER_MS = 10 * 60_000;

/** The first one whose moment has come is shown: what saves a life comes early. */
export const LETTERS: readonly Letter[] = [
  {
    id: 'welcome', title: `Welcome to ${GAME_NAME}!`, picture: 'boots', when: () => true,
    text: {
      pad: () => 'Walk with the left stick. You find this letter again under Menu → Letters.',
      touch: () => 'Walk with the round stick on the left. You find this letter again under Menu → Letters.',
      keys: () => 'Walk with the arrow keys or W, A, S and D. You find this letter again under Menu → Letters.',
    },
  },
  {
    id: 'two-spells', title: 'You have two spells', picture: 'two-hands', needs: ['heal', 'strike'], when: ({ steps }) => steps >= 10,
    text: ({ heal, strike }) => `${heal} heals you. ${strike} is an attack in the direction you look.`,
  },
  {
    id: 'heal-early', title: 'Stay alive', picture: 'red-drink', when: ({ halfLost }) => halfLost,
    text: () => 'Heal early, not at the last moment. You can also run: you are faster than most monsters here. Only don’t let them surround you.',
  },
  {
    id: 'attack', title: 'A monster!', picture: 'sword-and-shield', needs: ['attack'], monsterInView: true,
    when: ({ monster }) => monster === 'far', learned: ({ target }) => target,
    text: {
      pad: ({ attack }) => `${attack} attacks the nearest monster. Your character then fights by itself.`,
      touch: () => 'Tap a monster to attack it. Your character then fights by itself.',
      keys: () => 'Click a monster to attack it. Your character then fights by itself.',
    },
  },
  {
    id: 'loot', title: 'Take what they leave', picture: 'bag', needs: ['loot'], when: ({ body }) => body,
    text: {
      pad: ({ loot }) => `${loot} opens what you have killed. Press it again to take things. For the first 10 seconds nobody else can.`,
      touch: () => 'Tap what you have killed to open it, then tap a thing to take it. For the first 10 seconds nobody else can.',
      keys: () => 'Double-click what you have killed to open it, then click a thing to take it. For the first 10 seconds nobody else can.',
    },
  },
  {
    id: 'ladder', title: 'Up and down', picture: 'ladder', needs: ['attack'], when: ({ wayUp }) => wayUp,
    text: {
      pad: ({ attack }) => `${attack} climbs, and that comes before everything else, in a fight too.`,
      touch: () => 'Tap a ladder or a sewer grate to climb.',
      keys: () => 'Click a ladder or a sewer grate to climb.',
    },
  },
  {
    id: 'talk', title: 'Somebody to talk to', picture: 'merchant', needs: ['attack'], when: ({ person }) => person,
    text: {
      pad: ({ attack }) => `${attack} starts to talk. Then choose what to say.`,
      touch: () => 'Tap the person and choose Talk. You can also write “hi” in the chat.',
      keys: () => 'Click the person and choose Talk, or say “hi” in the chat.',
    },
  },
  {
    // Nobody knows yet whether there is a depot on the island of the beginners: from this level on they are elsewhere.
    id: 'depot', title: 'Your depot', picture: 'chest', when: ({ depot, level }) => depot && level >= 8,
    text: () => 'What you put in your depot is safe, and you find the same things in the depot of every town.',
  },
  {
    id: 'new-spells', title: 'You have new spells', picture: 'two-hands', needs: ['spells'], when: ({ newSpells }) => newSpells,
    text: ({ spells }) => `${spells}. Menu → Hotkeys shows them, and there you can change them.`,
  },
  {
    id: 'more-hotkeys', title: 'Room for more hotkeys', picture: 'two-hands',
    when: ({ sinceSpells, level }) => level > 8 || sinceSpells !== Infinity && sinceSpells >= SETS_AFTER_MS,
    text: {
      pad: () => 'Hold {l1} or {l2} for more hotkeys. Menu → Hotkeys shows them all.',
      touch: () => 'There are four sets of six. Fill them under Menu → Hotkeys, and the button “Set” turns to the next one.',
      keys: () => 'Shift + 1 to 6 is a second set, and Q turns to the next one that you have filled. Menu → Hotkeys shows them all.',
    },
  },
];

/** Where the things that letters speak of are now. `pad`: what the controller says about its other buttons. */
export function letterButtons(way: Way, words: readonly string[], pad: Pick<Buttons, 'attack' | 'loot'> | null): Buttons {
  const first = FIRST_SPELLS?.none;
  function press(spell: string | undefined): string | null {
    const slot = spell ? words.slice(0, slots.length).indexOf(spell) : -1;
    if (slot < 0) return null;
    // A finger sees no numbers on the round buttons, only their pictures.
    return way === 'pad' ? `{${slots[slot]}}` : way === 'touch' ? `[[${words[slot]}]]` : String(touchNumber(slot));
  }
  const names = words.slice(0, slots.length).filter(word => word && !namedAction(word)).map(hotkeyName);
  return {
    heal: press(first?.healing), strike: press(first?.attack),
    attack: way === 'pad' ? pad?.attack ?? null : '', loot: way === 'pad' ? pad?.loot ?? null : '',
    spells: names.length ? names.join(', ').replace(/, ([^,]*)$/, ' and $1') : null,
  };
}

/** What a letter says when the player has put the thing somewhere else since. */
const USUAL: Record<Way, Buttons> = {
  pad: { heal: '{cross}', strike: '{square}', attack: '{r3}', loot: '{cross}', spells: 'They are on your hotkeys' },
  touch: { heal: 'One of the round pictures on the right', strike: 'Another one', attack: '', loot: '', spells: 'They are the round pictures on the right' },
  keys: { heal: '1', strike: '2', attack: '', loot: '', spells: 'They are on the keys 1 to 6' },
};

export function letterText({ text }: Letter, way: Way, buttons: Buttons): string {
  const now = { ...USUAL[way] };
  for (const key of Object.keys(now) as (keyof Buttons)[]) now[key] = buttons[key] ?? now[key];
  return (typeof text === 'function' ? text : text[way])(now);
}
/** The words differ by how one plays, so another way to play brings the letter once more. */
export const aboutButtons = ({ text, needs }: Letter): boolean => typeof text !== 'function' || !!needs?.some(one => one !== 'spells');
export const comes = (letter: Letter, buttons: Buttons): boolean => !letter.needs?.some(one => buttons[one] === null);
