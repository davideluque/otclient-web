import type { ActionSheetAction } from '../actionSheet';
import { deviceSetting } from '../deviceSettings';

/** A press of the mouse. A key counts with either button, Cmd like Ctrl, and both buttons together like Shift. */
export type MousePress = 'left' | 'right' | 'shift' | 'ctrl' | 'alt';
/** What was pressed. `text`: a sign or a blackboard. `aim`: a rune or a tool. `ground`: also stairs, and all that has no certain use. */
export type Pressed = 'ground' | 'door' | 'text' | 'thing' | 'climb' | 'aim' | 'monster' | 'player' | 'npc';
/** What it does. `walk` in a bag, and `use` or `window` where that is not certain, open the menu. `window`: opens a bag in a new window. */
export type Deed = 'walk' | 'use' | 'read' | 'look' | 'attack' | 'talk' | 'menu' | 'window';

/**
 * The two ways of the mouse (#1127), for the world, the bags, the player's things and the depot alike. `today`: the Tibia of today.
 * `classic`: "Classic controls" in the Settings. The one exception stands with the bags: a left click takes from an open dead body.
 */
const WAYS: Record<'today' | 'classic', Record<MousePress, Deed | Record<Pressed, Deed>>> = {
  today: {
    left: { ground: 'walk', door: 'use', text: 'read', thing: 'use', climb: 'use', aim: 'use', monster: 'attack', player: 'attack', npc: 'talk' },
    right: 'menu', shift: 'look', ctrl: 'window', alt: 'attack',
  },
  classic: {
    left: 'walk',
    right: { ground: 'use', door: 'use', text: 'use', thing: 'use', climb: 'use', aim: 'use', monster: 'attack', player: 'attack', npc: 'talk' },
    shift: 'look', ctrl: 'menu', alt: 'attack',
  },
};

export const classicControls = (): boolean => deviceSetting('classicControls');
const deedIn = (way: keyof typeof WAYS, press: MousePress, what: Pressed): Deed => {
  const deeds = WAYS[way][press];
  return typeof deeds === 'string' ? deeds : deeds[what];
};
export const deedOf = (press: MousePress, what: Pressed): Deed => deedIn(classicControls() ? 'classic' : 'today', press, what);
/** A tap in the world does what a left click does today, whatever was chosen for the mouse. */
export const deedOfTap = (what: Pressed): Deed => deedIn('today', 'left', what);

export const onMac = (): boolean => /^Mac/.test(navigator.platform);
/** The key that does the same without the menu, as it is written on the keyboard. */
function shortWay(deed: Deed): string | null {
  const key = (['shift', 'ctrl', 'alt'] as const).find(press => deedOf(press, 'ground') === deed);
  return key ? { shift: 'Shift', ctrl: onMac() ? 'Cmd' : 'Ctrl', alt: onMac() ? 'Option' : 'Alt' }[key] : null;
}
/** The entries of a menu that the mouse opened: behind each the key for it, "Look (Shift)". */
export const withShortWays = (actions: readonly ActionSheetAction[]): ActionSheetAction[] => actions.map(action => {
  const key = action.deed ? shortWay(action.deed) : null;
  return key ? { ...action, label: `${action.label} (${key})` } : action;
});
