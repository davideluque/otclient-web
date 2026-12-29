// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { openBindings } from '../lib/gamepad/editor';
import { resetButtonNames, setDetectedPad, type FamilyChoice } from '../lib/gamepad/buttonNames';
import { defaultGestures } from '../lib/gamepad/gestures';
import { savePhrases } from '../lib/gamepad/quickWords';
import { createPresets } from '../lib/gamepad/presets';
import { defaultBindings, loadLootButton, saveLootButton } from '../lib/gamepad/bindings';
beforeEach(() => localStorage.clear());
afterEach(() => document.body.replaceChildren());
const tab = (label: string) => Array.from(document.querySelectorAll<HTMLElement>('[role=tab]')).find(b => b.textContent === label)!.click();
/** A slot of the set in view: 0 to 5, in the order of the HUD. */
const spot = (name: number | string) => document.querySelector<HTMLElement>(`[data-spot="${name}"]`)!;
const showSet = (set: number) => document.querySelectorAll<HTMLElement>('.pad-set')[set].click();
const choose2 = (label: string) => Array.from(document.querySelectorAll('button')).find(b => b.textContent === label)!.click();
const choose = (title: string) => Array.from(document.querySelectorAll<HTMLElement>('.pad-choice')).find(b => b.querySelector('span:last-child')?.firstChild?.textContent === title)!.click();

it('assigns and clears one later-layer slot without changing the others', () => {
  const words = defaultBindings();
  const change = vi.fn();
  const editor = openBindings(words,change);
  const pick = (label: string) => editor.el.querySelector<HTMLElement>(`button[aria-label="${label}"]`)!.click();
  showSet(3);
  spot(23).click();
  tab('Healing');
  choose('Light Healing');
  expect(words[23]).toBe('exura');
  expect(document.activeElement).toBe(spot(23)); // Back at the button, in its set.
  expect(editor.el.querySelector('[aria-label="Repeat while held"]')).toBeNull();
  pick('Clear');
  expect(words[23]).toBe('');
  expect(change).toHaveBeenCalledTimes(2);
  editor.close();
});

it('clicking the picker Back hint returns to the slots without changing the hotkey', () => {
  const change = vi.fn();
  const editor = openBindings(defaultBindings(), change);
  spot(0).click();
  const back = editor.el.querySelectorAll<HTMLElement>('.gp-hint > :not(.gp-key)')[1];
  expect(back.textContent).toBe('Back');
  back.click();
  expect(editor.el.querySelector('.pad-map')).not.toBeNull();
  expect(editor.el.querySelector('[role=tablist]')).toBeNull();
  expect(change).not.toHaveBeenCalled();
  editor.close();
});

it('asks who a spell is for, and saves the name with it', () => {
  const words = defaultBindings(), change = vi.fn();
  const editor = openBindings(words,change);
  const names = () => document.querySelector<HTMLElement>('.pad-names')!;
  const press = (label: string) => Array.from(names().querySelectorAll('button')).find(b => b.textContent === label)!.click();
  spot(0).click();
  tab('Healing'); choose('Heal Friend');
  expect(change).not.toHaveBeenCalled();
  names().querySelector('input')!.value = ' Best "Friend" ';
  press('Use this name');
  expect(words[0]).toBe('exura sio "Best Friend"');
  spot(0).click();
  tab('Healing'); choose('Heal Friend'); press('Ask me each time');
  expect(words[0]).toBe('exura sio "?"');
  spot(0).click();
  tab('Support'); choose('Levitate'); press('Up');
  expect(words[0]).toBe('exani hur "up"');
  editor.close();
});

it('lets another button loot, remembered for each character (#766)', () => {
  const words = defaultBindings();
  const editor = openBindings(words, () => {},
    { loot: { get: () => loadLootButton('knight'), set: button => saveLootButton(button, 'knight') } });
  document.querySelector<HTMLElement>('.pad-more button')!.click();
  expect(document.querySelector('.pad-editor .gp-title')!.textContent).toBe('Loot button');
  expect(document.activeElement?.textContent).toBe('Bottom');
  choose2('R2');
  expect(document.activeElement).toBe(spot(0));
  expect([loadLootButton('knight'), loadLootButton('druid')]).toEqual(['r2', 'cross']);
  const loot = document.querySelector<HTMLElement>('.pad-more button')!;
  expect(loot.textContent).toBe('Loot button beside a bodyR2');
  loot.click();
  expect(document.querySelector('.pad-actions [aria-pressed=true]')?.textContent).toBe('R2');
  editor.close();
});

it('keeps a text of my own with its short name, and never repeats it', () => {
  const words = defaultBindings(), repeat = Array<boolean>(24).fill(true);
  const editor = openBindings(words, () => {}, { repeatSlots: repeat });
  spot(0).click();
  tab('Custom');
  const [said, label] = editor.el.querySelectorAll('input');
  said.value = 'Follow me | now'; label.value = 'Come';
  choose2('Use this text');
  expect(words[0]).toBe('say:Come|Follow me | now');
  expect(repeat.slice(0, 2)).toEqual([false, true]);
  expect(spot(0).getAttribute('aria-label')).toBe('Bottom: Come');
  expect(editor.el.textContent).not.toContain('Repeat while held');
  spot(0).click();
  expect(editor.el.querySelector('input')?.value).toBe('Follow me | now');
  editor.close();
});

it('keeps the two fields and their button together before saved phrases on a phone', () => {
  savePhrases(['Wait here']);
  const editor = openBindings(defaultBindings(), vi.fn(), { touch: {} });
  spot(0).click();
  tab('Custom');
  const form = editor.el.querySelector('.pad-custom')!;
  expect([...form.children].map(el => el.getAttribute('aria-label') ?? el.textContent)).toEqual([
    'Say this', 'Short name on the button', 'Use this text', 'Wait here · My phrase',
  ]);
  tab('Actions');
  expect(editor.el.querySelector('.pad-custom')).toBeNull();
  editor.close();
});

it('persists repeat for one slot and leaves the other 23 off', () => {
  localStorage.clear();
  const presets = createPresets(), { repeat } = presets;
  expect(repeat).toEqual(Array(24).fill(false));
  const editor = openBindings(presets.words.fill('exori'), presets.save, { repeatSlots: repeat });
  showSet(2);
  spot(12).focus();
  const toggle = () => editor.el.querySelector<HTMLButtonElement>('.pad-card [aria-pressed]')!;
  expect(toggle().getAttribute('aria-pressed')).toBe('false');
  toggle().click();
  expect(toggle().getAttribute('aria-pressed')).toBe('true');
  expect(createPresets().repeat.map((on,i) => on ? i : -1).filter(i => i >= 0)).toEqual([12]);
  editor.close();
  localStorage.clear();
});

it.each([['Next target', 'action:next'], ['Chase', 'action:chase'], ['Secure mode', 'action:secure'], ['Fighting style', 'action:fighting-style'], ['Loot nearby', 'action:loot-nearby']])('assigns %s to one slot without losing other saved spells', (label, binding) => {
  localStorage.clear();
  const presets = createPresets(), bindings = presets.words;
  bindings[23] = 'exori';
  const editor = openBindings(bindings, presets.save);
  spot(0).click();
  tab('Actions');
  choose(label);
  const saved = createPresets().words;
  expect(saved[23]).toBe('exori');
  expect(saved[0]).toBe(binding);
  editor.close();

  localStorage.clear();
});

it('offers the quick phrases in the slot and stick pickers', () => {
  const words = Array<string>(24).fill('');
  const gestures = defaultGestures();
  const editor = openBindings(words, () => {}, { gestures });
  spot(4).click();
  tab('Actions');
  choose('Quick phrases');
  expect(words[4]).toBe('action:quick-chat');
  expect(spot(4).getAttribute('aria-label')).toBe('R1: Quick phrases');
  spot('touchpad').focus();
  spot('touchpad').click(); // Goes on to what a press and a hold do.
  expect((document.activeElement as HTMLElement).textContent).toBe('Press: Inventory');
  (document.activeElement as HTMLElement).click();
  tab('Actions');
  choose('Quick phrases');
  expect(gestures.touchpad.press).toBe('action:quick-chat');
  editor.close();
});

/** The page as the controller sees it: loaded from storage nothing, everything on it given here. */
function page(words = ['exura', 'exori', 'action:next', ...Array<string>(21).fill('')]) {
  const repeatSlots = Array<boolean>(24).fill(false), gestures = defaultGestures(), change = vi.fn();
  const editor = openBindings(words, change, { repeatSlots, gestures });
  const press = (input: string) => editor.el.dispatchEvent(new CustomEvent('pad-input', { cancelable: true, detail: { input, repeat: false } }));
  const hold = (layer: number) => editor.el.dispatchEvent(new CustomEvent('pad-layer', { detail: layer }));
  const card = () => editor.el.querySelector('.pad-card')!.textContent;
  return { editor, words, repeatSlots, gestures, change, press, hold, card };
}

it('shows the set that is held, and the first one again when L1 or L2 is let go (#966)', () => {
  const t = page();
  t.words[12] = 'exevo gran mas vis';
  expect(document.activeElement).toBe(spot(0));
  t.hold(2);
  expect(document.activeElement).toBe(spot(12));
  expect(spot(12).getAttribute('aria-label')).toContain('L2 + Bottom: ');
  expect(t.card()).toContain('exevo gran mas vis');
  expect(spot(0)).toBeNull();
  t.hold(0);
  expect(document.activeElement).toBe(spot(0));
  t.editor.close();
});

it('clears with Square and repeats with Triangle, only where that means something (#966)', () => {
  const t = page();
  document.querySelector<HTMLElement>('.pad-set')!.focus(); // The mark is on something else of the page.
  t.press('square'); t.press('triangle');
  expect(t.change).not.toHaveBeenCalled();
  spot(0).focus();
  t.press('triangle');
  expect(t.repeatSlots[0]).toBe(true);
  expect(spot(0).getAttribute('aria-label')).toContain('repeats');
  t.press('square');
  expect([t.words[0], t.repeatSlots[0]]).toEqual(['', false]);
  expect(document.activeElement).toBe(spot(0));
  expect(spot(0).classList.contains('empty')).toBe(true);
  t.press('square'); t.press('triangle');
  expect(t.repeatSlots[0]).toBe(false);
  expect(t.change).toHaveBeenCalledTimes(2);
  spot(2).focus(); // An action never repeats.
  t.press('triangle');
  expect(t.repeatSlots[2]).toBe(false);
  spot('create').focus();
  t.press('square'); // Press or hold? Neither is chosen yet.
  expect(t.gestures.create.press).toBe('action:chat');
  document.querySelector<HTMLElement>('[data-edge=hold]')!.focus();
  t.press('square');
  expect(t.gestures.create).toEqual({ press: 'action:chat', hold: '' });
  expect((document.activeElement as HTMLElement).dataset.edge).toBe('hold');
  t.editor.close();
});

it('chooses with the first click and opens with the second (#966)', () => {
  const t = page();
  const click = (el: HTMLElement) => { el.dispatchEvent(new Event('pointerdown')); el.focus(); el.click(); };
  click(spot(1));
  expect(t.card()).toContain('exori');
  expect(document.querySelector('[role=tablist]')).toBeNull();
  click(spot(1));
  expect(document.querySelector('[role=tablist]')).not.toBeNull();
  t.editor.close();
});

it('lists the four directions of the right stick, and comes back to them (#966)', () => {
  const t = page();
  spot('stick').focus();
  spot('stick').click();
  document.querySelector<HTMLElement>('[aria-label="Right stick → Press · Face east"]')!.click();
  tab('Actions');
  choose('Next target');
  expect(t.gestures.stickEast.press).toBe('action:next');
  expect(document.activeElement?.getAttribute('aria-label')).toBe('Right stick → Press · Next target');
  t.editor.el.querySelector<HTMLElement>('[data-pad-back]')!.click();
  expect(document.activeElement).toBe(spot('stick'));
  expect(spot('stick').textContent).toContain('Your own hotkeys');
  t.editor.close();
});

it('takes a hotkey away from the right stick again, and says that it no longer looks around (#966)', () => {
  const t = page();
  t.gestures.stickNorth.hold = 'action:next';
  t.hold(1); t.hold(0);
  expect(spot('stick').textContent).toContain('Your own hotkeys');
  spot('stick').click();
  document.querySelector<HTMLElement>('[aria-label="Right stick ↑ Hold · Next target"]')!.click();
  choose2('Clear');
  expect(t.gestures.stickNorth.hold).toBe('');
  expect(document.activeElement?.getAttribute('aria-label')).toBe('Right stick ↑ Hold · Empty');
  t.editor.el.querySelector<HTMLElement>('[data-pad-back]')!.click();
  expect(spot('stick').textContent).toContain('Look around');
  t.editor.close();
});

it('keeps the set it changed, until another one is held (#966)', () => {
  const t = page();
  t.hold(1);
  spot(6).click();
  tab('Healing');
  choose('Light Healing');
  expect(document.activeElement).toBe(spot(6)); // L1 was let go meanwhile; what was chosen stays in view.
  expect(t.editor.el.dataset.padLayer).toBe('0'); // The next frame says what is held now.
  t.hold(2);
  expect(document.activeElement).toBe(spot(12));
  t.editor.close();
});

it('answers clicks on its line of hints (#966)', () => {
  const t = page();
  t.press('l1');
  expect(spot(6)).not.toBeNull();
  t.press('l2');
  expect(spot(18)).not.toBeNull();
  t.press('back');
  expect(t.editor.el.isConnected).toBe(false);
});

it('chooses another button when the new controller does not have it (#966)', () => {
  setDetectedPad('054c-0ce6-DualSense Wireless Controller');
  const t = page();
  spot('touchpad').focus();
  setDetectedPad('Xbox Wireless Controller Extended Gamepad');
  expect(document.activeElement).toBe(spot(0));
  expect(t.card()).toContain('Light Healing');
  t.editor.close();
  resetButtonNames();
});

/** The page with presets, as the game opens it. */
function withPresets() {
  const presets = createPresets(), { words, repeat: repeatSlots } = presets;
  const editor = openBindings(words, presets.save, { repeatSlots, gestures: defaultGestures(), presets });
  const tabs = () => Array.from(document.querySelectorAll<HTMLElement>('.pad-presets button'));
  return { words, presets, editor, tabs, names: () => tabs().map(tab => tab.firstChild!.textContent),
    press: (input: string) => editor.el.dispatchEvent(new CustomEvent('pad-input', { cancelable: true, detail: { input, repeat: false } })) };
}

it('has the presets as tabs, and a new one is a copy (#966)', () => {
  const t = withPresets();
  expect(t.names()).toEqual(['Hunting', '+ New']);
  t.words[0] = 'exori';
  t.presets.save();
  t.tabs()[1].click();
  expect(t.names()).toEqual(['Hunting', 'Boss', '+ New']);
  expect(document.activeElement).toBe(t.tabs()[1]);
  spot(0).focus();
  t.press('square');
  expect(t.words[0]).toBe('');
  t.press('r1');
  expect(t.tabs()[0].getAttribute('aria-pressed')).toBe('true');
  expect(t.words[0]).toBe('exori');
  expect(document.activeElement).toBe(spot(0)); // The same button, in the other preset.
  t.editor.close();
});

it('does not clear a hotkey while a preset is selected', () => {
  const t = withPresets();
  t.words[0] = 'exori';
  t.tabs()[0].focus();
  t.press('square');
  expect(t.words[0]).toBe('exori');
  const hints = () => t.editor.el.querySelector('.gp-hints')!.textContent;
  expect(hints()).toMatch(/Rename$/); // The last one cannot be deleted.
  document.querySelector<HTMLElement>('.pad-set')!.focus();
  expect(hints()).toMatch(/Show this set$/);
  t.press('square');
  expect(t.words[0]).toBe('exori');
  t.presets.add();
  t.press('r1');
  t.tabs()[0].focus();
  expect(hints()).toMatch(/Rename or delete$/);
  t.editor.close();
});

it('renames a preset, and deletes it only after a second press', () => {
  const t = withPresets();
  t.tabs()[1].click();
  t.tabs()[1].click(); // The one in use opens.
  document.querySelector('input')!.value = 'Hunting';
  choose2('Use this name');
  expect(document.querySelector('.pad-editor [role=status]')!.textContent).toBe('Another preset has this name.');
  document.querySelector('input')!.value = 'Rats';
  choose2('Use this name');
  expect(t.names()).toEqual(['Hunting', 'Rats', '+ New']);
  t.tabs()[1].click();
  choose2('Delete this preset');
  expect(t.presets.names()).toHaveLength(2);
  choose2('Delete it for good');
  expect(t.names()).toEqual(['Hunting', '+ New']);
  t.tabs()[0].click();
  expect(Array.from(document.querySelectorAll('button')).some(b => b.textContent === 'Delete this preset')).toBe(false);
  t.editor.close();
});

it('has what belongs to the controller itself below the chosen button (#966)', () => {
  let holdMs = 500, names = 'auto' as FamilyChoice;
  const controller = { holdMs: () => holdMs, setHoldMs: (ms: number) => { holdMs = ms; }, tips: vi.fn(), test: vi.fn((_from: HTMLElement, changed: () => void) => { holdMs = 1000; changed(); }), names: () => names,
    setNames: (choice: FamilyChoice) => { names = choice; }, calibrate: vi.fn(), standard: vi.fn(), forget: vi.fn() };
  const editor = openBindings(defaultBindings(), () => {}, { controller });
  const row = (title: string) => Array.from(document.querySelectorAll<HTMLElement>('.pad-more button')).find(b => b.textContent!.startsWith(title))!;
  expect(row('Hold duration').textContent).toBe('Hold duration0.5 s');
  row('Hold duration').click();
  expect([holdMs, row('Hold duration').textContent]).toEqual([700, 'Hold duration0.7 s']);
  row('Hold duration').click(); row('Hold duration').click();
  expect(holdMs).toBe(300); // After the longest comes the shortest.
  row('Show the tips again').click();
  expect(controller.tips).toHaveBeenCalledOnce();
  row('Test the buttons').click();
  expect(controller.test.mock.calls[0][0]).toBe(row('Test the buttons'));
  expect(row('Hold duration').textContent).toBe('Hold duration1 s'); // Changed there.
  row('Fix a wrong button').click();
  expect(document.activeElement?.textContent).toBe('Automatic');
  choose2('Xbox');
  expect(names).toBe('xbox');
  expect(document.activeElement?.textContent).toBe('Xbox');
  choose2('Calibrate controller');
  expect(controller.calibrate).toHaveBeenCalledOnce();
  editor.el.querySelector<HTMLElement>('[data-pad-back]')!.click();
  expect(document.activeElement).toBe(spot(0));
  editor.close();
});

describe('every page of Hotkeys says what its buttons do', () => {
  const more = (title: string) => Array.from(document.querySelectorAll<HTMLElement>('.pad-more button')).find(b => b.textContent!.startsWith(title))!.click();
  const enter = (el: HTMLElement) => { el.focus(); el.click(); };
  it.each<[string, () => void]>([
    ['Right stick', () => enter(spot('stick'))],
    ['Right stick → Press', () => { enter(spot('stick')); document.querySelector<HTMLElement>('.pad-gestures button')!.click(); }],
    ['Hotkey for', () => enter(spot(1))],
    ['Preset: Hunting', () => enter(document.querySelector<HTMLElement>('.pad-presets button')!)],
    ['Loot button', () => more('Loot button')],
    ['Controller', () => more('Fix a wrong button')],
  ])('%s', (title, open) => {
    const presets = createPresets(), { words, repeat: repeatSlots } = presets;
    const controller = { holdMs: () => 500, setHoldMs() {}, tips() {}, test() {}, names: () => 'auto' as FamilyChoice, setNames() {}, calibrate() {}, standard() {}, forget() {} };
    const editor = openBindings(words, presets.save, { repeatSlots, gestures: defaultGestures(), presets, controller, loot: { get: () => 'cross', set() {} } });
    const hints = () => Array.from(editor.el.querySelectorAll('.gp-hint > :not(.gp-key)')).map(word => word.textContent);
    expect(hints()).toContain('Back');
    open();
    expect(document.querySelector('.pad-editor .gp-title')!.textContent).toContain(title.split(' → ')[0]);
    expect(hints()).toEqual(expect.arrayContaining(['Back', 'Select']));
    editor.el.querySelector<HTMLElement>('[data-pad-back]')!.click();
    expect(hints()).toContain('Back');
    editor.close();
  });
});

it('assigns Attack and Use and resets the controller button without changing the saved spell', () => {
  const t = page(defaultBindings());
  const spell = t.words[5];
  expect(spot('r2').getAttribute('aria-label')).toBe('R2: Attack');
  spot('r2').click();
  (document.activeElement as HTMLElement).click();
  tab('Actions');
  choose('Use');
  expect(t.gestures.r2.press).toBe('action:use');
  choose2('Reset');
  expect(t.gestures.r2).toEqual({press:'action:attack', hold:''});
  expect(t.words[5]).toBe(spell);
  t.hold(1);
  expect(spot(11).getAttribute('aria-label')).toContain('L1 + R2');
  spot(11).click();
  tab('Actions');
  choose('Attack');
  expect(t.words[11]).toBe('action:attack');
  t.hold(0);
  expect(document.activeElement).toBe(spot('r2'));
  t.editor.close();
});
