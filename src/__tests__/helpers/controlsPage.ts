import { namedAction } from '../../lib/gamepad/actions';
import type { Cells, Control, ControlTable, KeyControl } from '../../lib/controls/table';

/** PlayStation names, as in the other documents. */
const names: Record<string, string> = { cross: '✕', circle: '○', square: '□', triangle: '△', create: 'Create', options: 'Options', touchpad: 'Touchpad',
  dpad: 'D-pad', leftStick: 'Left stick', rightStick: 'Right stick' };
const nameOf = (button: string): string => names[button] ?? button.toUpperCase();
const withNames = (control: Control): string => {
  const held = control.with.filter(Boolean).map(one => one.split('+').map(nameOf).join(' and '));
  return !control.with.includes('') ? 'Hold ' + held.join(', or ') + ', then ' : '';
};
export const controlName = (control: Control): string => withNames(control) + control.buttons.map(nameOf).join(' ')
  + (control.with.includes('') && control.with.length > 1 && !control.buttons.includes('l1') ? control.with.length === 4 ? ' (the same with L1 or L2 held)' : ' (the same with ' + control.with.filter(Boolean).map(one => one.split('+').map(nameOf).join(' and ')).join(', or ') + ' held)' : '');

/** The table as a page to read: docs/tv/TABLE.md. */
export function controlsPage(table: ControlTable, keyboard: { rule: string; keys: KeyControl[] }): string {
  const { situations, actions, controls, trigger, pads } = table;
  const job = (binding: string) => namedAction(binding)?.label ?? '–';
  const line = (cells: Cells, id: string) => cells[id] === '-' ? '' : actions[cells[id]].name;
  const hold = (control: Control, id: string): string => typeof control.hold !== 'string' ? line(control.hold, id)
    : line(control.press, id) && (control.hold === 'once' ? '–' : 'Goes on while held');
  return [
    '# The table of all controls', '',
    'Made from `controller.json` and `keyboard.json` in `src/lib/controls/`. Change those files, not this page, and run `npx vitest run controlsTable -u`.',
    'For playing, [All buttons on one page](BUTTONS.md) is easier to read.', '',
    '**' + table.rule + '**', '',
    table.holding, '',
    `R2 counts at ${trigger.press * 100}% travel and resets below ${trigger.release * 100}%. ${pads.digital}`, '',
    pads.noTouchpad, '', pads.classic, '',
    ...controls.flatMap(control => control.classic ? [`- ${controlName(control)} · ${job(control.classic.press)}`] : []), '',
    '## Starting hotkeys', '',
    'The six shared places, before any controller assignment, are ' + table.hotkeys.base.join(', ') + '.', '',
    ...Object.entries(table.hotkeys.layers).flatMap(([held, set]) => Object.entries(set).map(([key, binding]) =>
      '- ' + [...held.split('+'),key].map(nameOf).join(' + ') + ' · ' + job(binding))), '',
    '## Panels', '',
    'The same button works alone or with L1, L2 or both. A listed combination replaces the plain button. A dash in Hold means the press already did its job.', '',
    ...Object.values(table.panels).flatMap(panel => [
      '### ' + panel.name, '', '| Button | Press | Hold |', '|---|---|---|',
      ...Object.entries(panel.buttons).map(([key, action]) => {
        const [press, held] = typeof action === 'string' ? [action, '–'] : action;
        return `| ${key.split('+').map(nameOf).join(' + ')} | ${press} | ${held} |`;
      }), '',
    ]),
    '## What wins when several things are true', '',
    'The higher one wins. A button that has nothing to do there goes on to the next one that is true.', '',
    '| | Situation | Why here |', '|---|---|---|',
    ...situations.map(({ name, why }, i) => `| ${i + 1} | ${name} | ${why} |`), '',
    '## Every control', '',
    ...controls.flatMap(control => [
      '### ' + controlName(control), '', control.why, '',
      '| Situation | Press | Hold |', '|---|---|---|',
      ...situations.filter(({ id }) => line(control.press, id) || hold(control, id))
        .map(({ id, name }) => `| ${id === 'nothing' ? 'Otherwise' : name} | ${line(control.press, id)} | ${hold(control, id)} |`), '',
      ...control.history.map(({ date, pr, what }) => `- ${date}, #${pr}: ${what}`), '',
    ]),
    '## The keyboard', '', keyboard.rule, '',
    '| Key | What it does | Why | Since |', '|---|---|---|---|',
    ...keyboard.keys.map(({ name, does, why, history }) => `| ${name} | ${does} | ${why} | ${history.map(({ date, pr, what }) => `${date}, #${pr}: ${what}`).join('<br>')} |`), '',
  ].join('\n').trimEnd() + '\n';
}
