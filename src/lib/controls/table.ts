import table from './controller.json';
import { controllerDefaults, type Defaults, type PressAndHold } from './defaults';
import keyboard from './keyboard.json';

/** `''`: no L1 or L2 held. */
export type With = '' | 'l1' | 'l2' | 'l1+l2';
/** What wins in each situation; `-`: this button changes nothing there, the next situation that is true decides. */
export type Cells = Record<string, string>;
/** A plain press fires once. A pair gives the press and hold, "-" has no job. */
export interface PanelControls { name: string; buttons: Record<string, string | [string, string]> }
export interface Control {
  buttons: string[];
  with: With[];
  press: Cells;
  /** `once`: the press did all there is. `goes on`: it lasts as long as the button is held. */
  hold: Cells | 'once' | 'goes on';
  /** What a player can change in Hotkeys: the game starts with this, from defaults.json. */
  default?: PressAndHold & { gesture: string };
  classic?: PressAndHold;
  why: string;
  history: { date: string; pr: number; what: string }[];
}
/**
 * Every control in one place: which button does what, in which situation, what wins and why.
 * The situations stand in the order of their importance, so two that are true at once always have an order.
 * controlsTable.test.ts checks that nothing is missing or said twice, and tries it all in the real game.
 */
export interface ControlTable {
  rule: string;
  /** What letting go of a button with two jobs does. */
  holding: string;
  trigger: Defaults['trigger'];
  hotkeys: Defaults['hotkeys'];
  pads: { classic: string; noTouchpad: string; digital: string };
  panels: Record<string, PanelControls>;
  situations: { id: string; name: string; why: string }[];
  /** `runs`: how the game calls it. */
  actions: Record<string, { name: string; runs: string }>;
  controls: Control[];
}
const { trigger, hotkeys, gestures, classic } = controllerDefaults;
export const controlTable = {
  ...table, trigger, hotkeys,
  controls: table.controls.map((control: { gesture?: string }) => !control.gesture ? control
    : { ...control, default: { gesture: control.gesture, ...gestures[control.gesture] ?? { press: 'turn', hold: '' } }, classic: classic[control.gesture] }),
} as unknown as ControlTable;

/** One line of the keyboard. `keys` are places on the keyboard (KeyboardEvent.code), after what is held with them: `shift+KeyW`. */
export interface KeyControl { name: string; does: string; keys: string[]; why: string; history: Control['history'] }
/** Every key of the game. A key does one thing only, so nothing has to win. */
export const keyTable: { rule: string; keys: KeyControl[] } = keyboard;

/** What this control does when all of these situations are true at once. The last one, `nothing`, always is. */
export function decided({ situations }: ControlTable, cells: Cells, now: ReadonlySet<string>): string | undefined {
  return situations.filter(({ id }) => id === 'nothing' || now.has(id)).map(({ id }) => cells[id]).find(action => action !== '-');
}

/** A panel owns all four sets. An explicit chord replaces its plain button. */
export function panelAction(panel: PanelControls, button: string, held: With, long: boolean): string {
  const action = panel.buttons[held + '+' + button] ?? panel.buttons[button];
  return Array.isArray(action) ? action[Number(long)] : action;
}
