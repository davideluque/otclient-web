// @vitest-environment happy-dom
// #966: a hotkey on a button that cannot have one any more is moved, never lost.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { resetButtonNames } from '../lib/gamepad/buttonNames';
import { mountController } from '../lib/gamepad/runtime';
import type { CombatBindingHandle } from '../lib/jamera/combatBinding';
import type { HotkeyOwner } from '../lib/gamepad/hotkeyOwner';

const ME = 'main:me', WORDS = 'jamera.controllerSpells:' + ME, GESTURES = 'jamera.controllerGestures.default', PRESETS = 'jamera.controllerPresets:' + ME;
let controller: ReturnType<typeof mountController> | undefined;
let frame: FrameRequestCallback;
const pad = { index: 0, id: 'DualSense (Vendor: 054c Product: 0ce6)', mapping: 'standard', connected: true, axes: [0, 0, 0, 0],
  buttons: Array.from({ length: 18 }, () => ({ pressed: false, value: 0 })) };
/** The other popup says that the controller is there. */
const news = () => /^Some hotkeys.*/.exec(document.querySelector('.gp-popup')?.textContent ?? '')?.[0] ?? null;
/** The first press connects the controller. */
function press(): void {
  for (const down of [true, false]) {
    pad.buttons[4] = { pressed: down, value: Number(down) };
    frame(performance.now());
  }
}
beforeEach(() => {
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => { frame = cb; return 1; });
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
  vi.stubGlobal('navigator', { getGamepads: () => [pad] });
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
});
afterEach(() => {
  controller?.destroy(); controller = undefined;
  vi.runAllTimers(); vi.useRealTimers(); vi.unstubAllGlobals();
  document.body.replaceChildren(); resetButtonNames(); localStorage.clear();
});

const FULL = Array.from({ length: 24 }, (_, i) => 'say:Text ' + i + '|Words ' + i);
const save = (key: string, value: unknown) => localStorage.setItem(key, JSON.stringify(value));
/** Loads the page and enters the game, as after an update. */
function login(id = ME, withController = true) {
  controller?.destroy();
  document.querySelector('.gp-popup')?.remove();
  controller = mountController(false, vi.fn(), vi.fn(), vi.fn(), vi.fn(), vi.fn());
  controller.enter({ targetId: 0, cooldownUntil: () => 0, manaCost: () => 0, cast: vi.fn() } as unknown as CombatBindingHandle,
    { id, level: () => 40, people: () => null } as unknown as HotkeyOwner);
  controller.level(40);
  if (withController) press();
  return news();
}
const saved = () => JSON.parse(localStorage.getItem(PRESETS)!) as { active: number; list: { name: string; words: string[]; without?: string[] }[] };
const spot = (id: string) => document.querySelector<HTMLElement>('[data-spot="' + id + '"]')!;

it('moves them to the free places, the L1 set first, and says it once', () => {
  const words = [...FULL]; words[3] = ''; words[8] = '';
  save(WORDS, words); // As the version before presets saved them.
  save(GESTURES, { l1R3: { press: 'exura gran' }, l1L3: { press: 'utani hur' }, r3: { hold: 'exura' } });
  expect(login()).toBe('Some hotkeys have a new buttonHaste is now on L1 + □. Intense Healing is now on △.');
  const now = saved().list[0].words;
  expect([now[8], now[3]]).toEqual(['utani hur', 'exura gran']);
  expect(now.filter((_, i) => i !== 8 && i !== 3)).toEqual(FULL.filter((_, i) => i !== 8 && i !== 3)); // The others stay where they were.
  expect(login()).toBeNull();
  expect(saved().list[0].words).toEqual(now);
});

it('keeps them on the Hotkeys page when no place is free, to be put on a button with one step', () => {
  save(WORDS, FULL);
  save(GESTURES, { l1R3: { press: 'exura gran', hold: 'exura' } });
  expect(login()).toBe('Some hotkeys have a new buttonIntense Healing, Light Healing have no button now. Put it on one in Hotkeys.');
  expect(saved().list[0]).toMatchObject({ words: FULL, without: ['exura gran', 'exura'] });
  expect(login()).toBeNull();
  controller!.showEditor();
  const waits = () => document.querySelector<HTMLElement>('.pad-without');
  expect(waits()!.textContent).toBe('Without a button (2)Intense Healing');
  spot('5').focus();
  waits()!.click();
  // What was on that button waits now, so nothing is lost here either.
  expect(saved().list[0].words[5]).toBe('exura gran');
  expect(saved().list[0].without).toEqual([FULL[5], 'exura']);
  waits()!.focus();
  waits()!.dispatchEvent(new CustomEvent('pad-input', { bubbles: true, cancelable: true, detail: { input: 'square' } }));
  expect(saved().list[0].without).toEqual(['exura']);
  spot('3').focus();
  spot('3').dispatchEvent(new CustomEvent('pad-input', { bubbles: true, cancelable: true, detail: { input: 'square' } }));
  waits()!.click();
  expect([saved().list[0].words[3], saved().list[0].without]).toEqual(['exura', []]);
  expect(waits()).toBeNull();
});

it('does it in every preset and for every character of this device', () => {
  const other = [...FULL]; other[6] = 'exura gran'; other[7] = '';
  save(PRESETS, { active: 0, list: [{ name: 'Hunting', words: [...FULL.slice(0, 23), ''] }, { name: 'Boss', words: other }, { name: 'Town', words: FULL }] });
  save(GESTURES, { l1L3: { press: 'exura gran' } });
  expect(login()).toContain('Intense Healing is now on L1 + L2 + R2. Your other presets changed too');
  expect(saved().list.map(one => [one.words[23], one.words[7], one.without ?? []])).toEqual([
    ['exura gran', FULL[7], []], [FULL[23], '', []], [FULL[23], FULL[7], ['exura gran']]]); // Boss had it already.
  save('jamera.controllerSpells:main:other', Array(24).fill(''));
  expect(login('main:other')).toContain('Intense Healing is now on L1 + ✕.');
});

it.each(['0', '1'])('moves a tap on L1 or L2 too, from the standard and the classic sticks (classic in use: %s)', classic => {
  save(WORDS, Array(24).fill(''));
  localStorage.setItem('jamera.classicSticks', classic);
  save('jamera.controllerGestures.classic', { l1: { press: 'exori' }, l1R3: { press: 'exura' } });
  save(GESTURES, { l2: { press: 'utani hur' } });
  login();
  expect(saved().list[0].words.slice(6, 10)).toEqual(['utani hur', 'exura', 'exori', '']);
  // Still there for the next character, also after a change to another button.
  expect(JSON.parse(localStorage.getItem(GESTURES)!)).toMatchObject({ l2: { press: 'utani hur' } });
  expect(JSON.parse(localStorage.getItem('jamera.controllerGestures.classic')!)).toMatchObject({ l1: { press: 'exori' } });
});

it('moves the ones that were not in use when "R3 picks the target" went, too', () => {
  save(WORDS, Array(24).fill(''));
  save(GESTURES + '.before', { l1R3: { press: 'exura gran' } }); // What the update to #1012 left.
  expect(login()).toContain('Intense Healing is now on L1 + ✕.');
});

it('leaves a turn alone, which works on a stick only', () => {
  save(WORDS, Array(24).fill(''));
  save(GESTURES, { l1R3: { press: 'turn:north' } });
  expect(login()).toBeNull();
});

it('does not count a touchpad that this controller does not have', () => {
  save(WORDS, Array(24).fill(''));
  save(GESTURES, { l1R3: { press: 'exura' }, touchpad: { press: 'exura' } });
  expect(login()).toBeNull();
  localStorage.removeItem(PRESETS);
  const { id } = pad;
  pad.id = 'Xbox Wireless Controller (Vendor: 045e Product: 02fd)';
  try { expect(login()).toContain('is now on LB + A.'); } finally { pad.id = id; }
});

it('says nothing without such hotkeys or when another button has it already', () => {
  save(WORDS, FULL);
  save(GESTURES, { l1R3: { press: 'action:next' }, l1L3: { press: '' }, r3: { hold: 'exura' } });
  expect(login()).toBeNull();
});

it('leaves a new character with its two starting hotkeys and says nothing', async () => {
  vi.resetModules();
  vi.stubEnv('VITE_CLIENT_VERSION', '860-canary');
  save(GESTURES, { l1R3: { press: 'exura gran' } });
  const { mountController: mount } = await import('../lib/gamepad/runtime');
  const enter = (level: number) => {
    controller?.destroy();
    controller = mount(false, vi.fn(), vi.fn(), vi.fn(), vi.fn(), vi.fn());
    controller.enter({ targetId: 0, cooldownUntil: () => 0, manaCost: () => 0, cast: vi.fn() } as unknown as CombatBindingHandle,
      { id: 'main:new', level: () => level, people: () => null } as unknown as HotkeyOwner);
    told = controller.level(level);
    press();
    return news();
  };
  let told: string | null = null;
  for (const level of [1, 40]) {
    expect(enter(level)).toBeNull();
    expect(JSON.parse(localStorage.getItem('jamera.controllerPresets:main:new')!).list[0].words.filter(Boolean)).toEqual(['exura dis', 'exevo dis flam hur', 'action:minimap-in', 'action:minimap-out']);
  }
  expect(told).toMatch(/^Your vocation has better spells/);
  // Somebody who began before the zoom hotkeys (#956) has nothing in those two places: they stay empty, and the hint comes too.
  const mine = JSON.parse(localStorage.getItem('jamera.controllerPresets:main:new')!) as { list: { words: string[] }[] };
  expect(mine.list[0].words.slice(10, 12)).toEqual(['action:minimap-in', 'action:minimap-out']);
  const before = mine.list[0].words.map(word => word.startsWith('action:') ? '' : word);
  mine.list[0].words = before;
  save('jamera.controllerPresets:main:new', mine);
  enter(40);
  expect(told).toMatch(/^Your vocation has better spells/);
  expect(JSON.parse(localStorage.getItem('jamera.controllerPresets:main:new')!).list[0].words).toEqual(before);
  vi.unstubAllEnvs();
});

it('waits for the controller, or for the Hotkeys page, so that the news has the names of the buttons and is seen', () => {
  const words = [...FULL]; words[3] = '';
  save(WORDS, words);
  save(GESTURES, { l1R3: { press: 'exura gran' } });
  expect(login(ME, false)).toBeNull();
  press();
  expect(news()).toContain('Intense Healing is now on △.');

  localStorage.removeItem(PRESETS);
  save(WORDS, words);
  expect(login(ME, false)).toBeNull();
  controller!.showEditor();
  expect(news()).toContain('Intense Healing is now on');
});
