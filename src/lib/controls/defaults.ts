import type { LootButton } from '../gamepad/mapping';
import type { FirstSpells } from '../spells';
import defaults from './defaults.json';

export interface PressAndHold { press: string; hold: string }
/** What a new player starts with on a controller, all of it, and from where to where a trigger is pulled. */
export interface Defaults {
  trigger: { press: number; release: number };
  hotkeys: {
    base: string[];
    first: Record<string, keyof FirstSpells>;
    layers: Record<string, Record<string, string>>;
    loot: LootButton;
  };
  gestures: Record<string, PressAndHold>;
  /** With "Classic sticks" these come instead. */
  classic: Record<string, PressAndHold>;
}
export const controllerDefaults = defaults as Defaults;
