import { isBigScreen } from '../screenLayout';
import { GAME_NAME } from '../gameName';
import { slotButtons } from '../gamepad/buttonNames';
import { slotGesture, type GestureBindings } from '../gamepad/gestures';
import type { LootButton } from '../gamepad/mapping';
import { touchNumber } from '../gamepad/touchNames';
import { FIRST_SPELLS } from '../spells';
import { padHas } from '../ui/gamePanel';
import { classicControls } from '../ui/mouseRules';

export type Way = 'pad' | 'touch' | 'keys';

/** Null when the player has moved an action somewhere we cannot name. */
export interface Buttons {
  heal: string | null;
  strike: string | null;
  attack: string | null;
  use: string | null;
  loot: string | null;
}

export interface Facts {
  steps: number;
  level: number;
  monster: boolean;
  target: boolean;
  hurt: boolean;
  body: boolean;
  wayUp: boolean;
  person: boolean;
  depot: boolean;
  halfLost: boolean;
  newSpells: boolean;
}

export type PictureName = 'boots' | 'two-hands' | 'sword-and-shield' | 'bag' | 'ladder' | 'red-drink' | 'merchant' | 'chest' | 'sealed-letter' | 'open-letter';

export interface Letter {
  id: string;
  title: string;
  picture: PictureName;
  text: ((buttons: Buttons) => string) | Record<Way, (buttons: Buttons) => string>;
  needs?: readonly (keyof Buttons)[];
  when(facts: Facts): boolean;
}

const click = () => classicControls() ? 'Right-click' : 'Left-click';

/** The first unread letter whose moment has come. */
export const LETTERS: readonly Letter[] = [
  {
    id: 'welcome', title: `Welcome to ${GAME_NAME}!`, picture: 'boots', when: () => true,
    text: {
      pad: () => 'Walk with the left stick. Find your letters under Menu → Letters.',
      touch: () => 'Walk with the round stick on the left. Find your letters under Menu → Letters.',
      keys: () => 'Walk with the arrow keys or W, A, S and D. Find your letters under Menu → Letters.',
    },
  },
  {
    id: 'two-spells', title: 'Your first two spells', picture: 'two-hands', needs: ['heal', 'strike'], when: ({ steps, level }) => steps >= 10 && level < 8,
    text: ({ heal, strike }) => `In the first set, ${heal} heals you and ${strike} attacks in the direction you face.`,
  },
  {
    id: 'heal-early', title: 'Stay alive', picture: 'red-drink', when: ({ halfLost }) => halfLost,
    text: () => 'Heal before you get surrounded. You can put a health potion on a hotkey.',
  },
  {
    id: 'attack', title: 'Attacking a monster', picture: 'sword-and-shield', needs: ['attack'], when: ({ steps }) => steps > 0,
    text: {
      pad: ({ attack }) => `Press ${attack} to attack the next monster. Your character keeps fighting on its own.`,
      touch: () => isBigScreen() ? 'Tap a monster to attack it. Your character keeps fighting on its own.'
        : 'Tap a monster or the red button in the middle of your hotkeys to attack. Tap the button again for the next monster. You keep fighting automatically.',
      keys: () => `${click()} a monster to attack it. Your character keeps fighting on its own.`,
    },
  },
  {
    id: 'loot', title: 'Take what they leave', picture: 'bag', needs: ['loot'], when: ({ body }) => body,
    text: {
      pad: ({ loot }) => `When ${loot} says Loot, press it to open nearby bodies. Press it again to take the selected item.`,
      touch: () => 'Tap a dead body to open it. Tap an item once to take it.',
      keys: () => `${click()} a dead body to open it. Left-click an item to take it.`,
    },
  },
  {
    id: 'ladder', title: 'Up and down', picture: 'ladder', needs: ['use'], when: ({ wayUp }) => wayUp,
    text: {
      pad: ({ use }) => `Press ${use} to use things nearby. Face a ladder and press it to climb.`,
      touch: () => 'Tap a ladder or a sewer grate to climb.',
      keys: () => `${click()} a ladder or a sewer grate to climb.`,
    },
  },
  {
    id: 'talk', title: 'Somebody to talk to', picture: 'merchant', needs: ['use'], when: ({ person }) => person,
    text: {
      pad: ({ use }) => `Face the person and press ${use} to talk. Then choose what to say.`,
      touch: () => 'Tap the person to talk. Tap a coloured word in the reply to say it.',
      keys: () => `${click()} the person to talk. Click a coloured word in the reply to say it.`,
    },
  },
  {
    id: 'depot', title: 'Your depot', picture: 'chest', when: ({ depot, level }) => depot && level >= 8,
    text: () => 'Leave things in your depot to make room in your backpack.',
  },
  {
    id: 'new-spells', title: 'Your new hotkeys', picture: 'two-hands', when: ({ newSpells }) => newSpells,
    text: () => 'Open Menu → Hotkeys to see your new hotkeys. You can put both spells and potions there.',
  },
  {
    id: 'more-hotkeys', title: 'Room for more hotkeys', picture: 'two-hands', when: ({ level }) => level >= 8,
    text: {
      pad: () => 'Hold {l1}, {l2} or both for more hotkeys. Menu → Hotkeys shows them all.',
      touch: () => 'Fill another set under Menu → Hotkeys. Tap Set to switch between sets.',
      keys: () => 'Press R to switch sets. Shift + 1 to 6 uses the second set. See them all under Menu → Hotkeys.',
    },
  },
];

export function letterButtons(way: Way, words: readonly string[], pad: { gestures: GestureBindings; loot: LootButton } | null): Buttons {
  function press(spell: string | undefined): string | null {
    if (!spell) return null;
    const slot = slotButtons.findIndex((button, i) => words[i] === spell && (way !== 'pad' || padHas(button) && !slotGesture(button, 0)));
    if (slot < 0) return null;
    return way === 'pad' ? `{${slotButtons[slot]}}` : way === 'touch' ? `[[${spell}]]` : String(touchNumber(slot));
  }
  function action(binding: string): string | null {
    const button = (['r2', 'r3', 'l3', 'create'] as const).find(key => padHas(key) && pad?.gestures[key].press === binding);
    return button ? `{${button}}` : press(binding);
  }
  return {
    heal: press(FIRST_SPELLS?.none.healing), strike: press(FIRST_SPELLS?.none.attack),
    attack: way === 'pad' ? action('action:attack') : '',
    use: way === 'pad' ? action('action:use') : '',
    loot: way !== 'pad' ? '' : pad && padHas(pad.loot) ? `{${pad.loot}}` : null,
  };
}

export const comes = (letter: Letter, buttons: Buttons): boolean => !letter.needs?.some(one => buttons[one] === null);

export function letterText(letter: Letter, way: Way, buttons: Buttons): string {
  // A letter in the mailbox can outlive the binding it described.
  if (!comes(letter, buttons)) return 'Check your current buttons under Menu → Hotkeys.';
  const { text } = letter;
  return (typeof text === 'function' ? text : text[way])(buttons);
}
