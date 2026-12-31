// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { characterHotkeys } from '../lib/gamepad/characterHotkeys';
import type { HotkeyOwner } from '../lib/gamepad/hotkeyOwner';
import { openBindings } from '../lib/gamepad/editor';
import { createTouchHotkeys, type TouchHotkeysOptions } from '../lib/touchHotkeys';
import { bindTouchHotkeys } from '../lib/jamera/touchHotkeysBinding';
import { bindDesktopShortcuts } from '../lib/jamera/desktopShortcuts';
import { bindCombatModes } from '../lib/jamera/combatModesBinding';
import { bindCombat, type CombatBindingHandle } from '../lib/jamera/combatBinding';
import { GameWorld } from '../lib/GameWorld';
import { GameProtocol } from '../lib/net/7.6/GameProtocol';
import { PacketDispatcher } from '../lib/net/common/PacketDispatcher';
import type { GameClient } from '../lib/net/common/GameClient';
import { paneSlot } from '../lib/openPanes';
import * as screenLayout from '../lib/screenLayout';
import { savePlayStyle } from '../lib/playStyle';

const friend: HotkeyOwner = { id: 'server/Friend', level: () => 40, people: () => ({ party: [], nearby: [], vip: [] }) };
const filled = (...at: [number, string][]) => { const words = Array<string>(24).fill(''); for (const [i, word] of at) words[i] = word; return words; };
const shown = (el: HTMLElement) => [...el.querySelectorAll<HTMLElement>('ul.on li')];
const press = (el: HTMLElement) => { el.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 1 })); window.dispatchEvent(new PointerEvent('pointerup', { pointerId: 1 })); el.click(); };

beforeEach(() => { vi.useFakeTimers(); localStorage.clear(); characterHotkeys.enter(null); });
afterEach(() => { vi.useRealTimers(); document.body.replaceChildren(); savePlayStyle('automatic'); localStorage.clear(); });

function buttons(words: string[], more: Partial<TouchHotkeysOptions> = {}) {
  const options: TouchHotkeysOptions = { words, press: vi.fn(), choose: vi.fn(), repeats: () => false, attack: vi.fn(), fighting: () => false, touch: () => true,
    cooldown: () => 0, state: { mana: 100, manaCost: () => 20 }, ...more };
  return { options, touch: createTouchHotkeys(options) };
}

it('only hints once in ten seconds across finger, mouse and keys, even with all 24 hotkeys empty', () => {
  characterHotkeys.words.fill('');
  const cast = vi.fn(), say = vi.fn();
  const combat = { cast, cooldownUntil: () => 0, manaCost: () => 0 };
  const touch = bindTouchHotkeys({ combat: () => combat as unknown as CombatBindingHandle, mana: () => 50, say, actions: {} });
  const off = bindDesktopShortcuts(touch.key, vi.fn());
  const field = document.body.appendChild(document.createElement('button'));
  field.focus();
  const [first, second] = shown(touch.el);
  const finger = (type: string) => first.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: 2, pointerType: 'touch' }));
  const key = (code: string, shiftKey = false) => field.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, code, shiftKey }));
  const hint = () => document.querySelector('.gp-popup')?.textContent;
  const message = 'Nothing on this hotkey yet. Menu, then Hotkeys.';
  finger('pointerdown');
  vi.advanceTimersByTime(700);
  expect(hint()).toBeUndefined();
  finger('pointerup');
  expect(hint()).toBe(message);
  vi.advanceTimersByTime(9999);
  press(second);
  key('Digit1');
  expect(hint()).toBeUndefined();
  vi.advanceTimersByTime(1);
  key('F2');
  expect(hint()).toBe(message);
  for (const go of [() => press(second), () => key('Digit1'), () => key('Digit6', true)]) {
    vi.advanceTimersByTime(10_000);
    expect(hint()).toBeUndefined();
    go();
    expect(hint()).toBe(message);
  }
  expect(document.activeElement).toBe(field);
  expect(document.querySelector('.pad-editor,[data-pressed=true]')).toBeNull();
  expect(cast).not.toHaveBeenCalled();
  expect(say).not.toHaveBeenCalled();
  off();
  touch.destroy();
});

it('presses the hotkey on each round button, at once and one time', () => {
  const { options, touch } = buttons(filled([0, 'exura'], [4, 'exori'], [5, 'action:map']));
  const [cross, circle, , , r1, r2] = shown(touch.el);
  cross.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 1 }));
  expect(options.press).toHaveBeenCalledWith('exura', false);
  expect(cross.dataset.pressed).toBe('true');
  window.dispatchEvent(new PointerEvent('pointerup', { pointerId: 1 }));
  cross.click();
  expect(cross.dataset.pressed).toBe('false');
  expect(options.press).toHaveBeenCalledTimes(1);
  press(r1);
  expect(options.press).toHaveBeenLastCalledWith('exori', false);
  // What opens something waits for the click, and comes once.
  r2.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 1 }));
  expect(options.press).toHaveBeenCalledTimes(2);
  r2.click();
  expect(options.press).toHaveBeenCalledTimes(3);
  press(circle);
  expect(options.press).toHaveBeenCalledTimes(3);
  touch.destroy();
});

it('turns through the sets that have hotkeys, and the keys follow', () => {
  const words = filled([0, 'exura'], [18, 'exori'], [22, 'utevo lux']);
  const { options, touch } = buttons(words);
  const turn = touch.el.querySelector<HTMLButtonElement>('.touch-set')!;
  expect(turn.textContent).toBe('Set1/4');
  touch.key(0);
  expect(options.press).toHaveBeenLastCalledWith('exura', false);
  turn.click();
  expect(turn.textContent).toBe('Set4/4');
  touch.key(0);
  expect(options.press).toHaveBeenLastCalledWith('exori', false);
  touch.key(4);
  expect(options.press).toHaveBeenLastCalledWith('utevo lux', false);
  // Another preset, without this set: the first one shows again, alone.
  words.splice(0, 24, ...filled([0, 'exura']));
  touch.update();
  expect(shown(touch.el)[0].dataset.words).toBe('exura');
  expect(turn.hidden).toBe(true);
  touch.destroy();
});

it('is back on the first set when the controller comes or goes, and then stays on the set one turns to', () => {
  const { options, touch } = buttons(filled([0, 'exura'], [6, 'exori']));
  touch.nextSet();
  expect(shown(touch.el)[0].dataset.words).toBe('exori');
  touch.firstSet();
  expect(shown(touch.el)[0].dataset.words).toBe('exura');
  touch.key(0);
  expect(options.press).toHaveBeenLastCalledWith('exura', false);
  touch.nextSet();
  touch.update();
  expect(shown(touch.el)[0].dataset.words).toBe('exori');
  touch.destroy();
});

it('repeats a held hotkey only where the player wants it, and only when it is ready', () => {
  let until = 0;
  const { options, touch } = buttons(filled([0, 'exura'], [1, 'exori']), { repeats: index => index === 0, cooldown: () => until });
  const [cross, circle] = shown(touch.el);
  cross.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 1 }));
  until = Infinity;
  const before = vi.mocked(options.press).mock.calls.length;
  touch.update();
  expect(options.press).toHaveBeenCalledTimes(before);
  until = 0;
  touch.update();
  expect(options.press).toHaveBeenLastCalledWith('exura', true);
  window.dispatchEvent(new PointerEvent('pointercancel', { pointerId: 1 }));
  circle.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 2 }));
  const calls = vi.mocked(options.press).mock.calls.length;
  touch.update();
  expect(options.press).toHaveBeenCalledTimes(calls);
  touch.destroy();
});

it('lets go of a held button when another preset has something else there, and when the fight is over', () => {
  const words = filled([0, 'exura'], [6, 'exori']);
  const { options, touch } = buttons(words, { repeats: () => true });
  const hold = () => { shown(touch.el)[0].dispatchEvent(new PointerEvent('pointerdown', { pointerId: 1 })); vi.mocked(options.press).mockClear(); };
  hold();
  words[0] = 'exori gran';
  touch.update();
  touch.update();
  expect(options.press).not.toHaveBeenCalled();
  hold();
  touch.update();
  expect(options.press).toHaveBeenCalledWith('exori gran', true);
  touch.release(); // Death, or logging out.
  vi.mocked(options.press).mockClear();
  touch.update();
  expect(options.press).not.toHaveBeenCalled();
  hold();
  touch.el.querySelector<HTMLButtonElement>('.touch-set')!.click();
  touch.update();
  expect(options.press).not.toHaveBeenCalled();
  touch.destroy();
});

it('takes the question for a name away with the game', async () => {
  vi.useRealTimers();
  characterHotkeys.enter(friend);
  Object.assign(characterHotkeys.words, filled([0, 'exura sio "?"']));
  const touch = bindTouchHotkeys({ combat: () => null, mana: () => 50, say: vi.fn(), actions: {} });
  press(shown(touch.el)[0]);
  await vi.waitFor(() => expect(document.querySelector('.pad-names')).not.toBeNull(), 5000);
  touch.destroy();
  expect(document.querySelector('[data-pad-dialog]')).toBeNull();
});

it('says why the Loot nearby hotkey cannot run on this server', () => {
  characterHotkeys.enter(friend);
  Object.assign(characterHotkeys.words, filled([0, 'action:loot-nearby']));
  const send = vi.fn();
  const modes = bindCombatModes({ getProtocol: () => new GameProtocol(), send } as unknown as GameClient);
  const touch = bindTouchHotkeys({ combat: () => null, modes, mana: () => null, say: vi.fn(), actions: {} });
  send.mockClear();
  press(shown(touch.el)[0]);
  expect(document.querySelector('.gp-popup')?.textContent).toBe('This server cannot loot nearby bodies.');
  expect(send).not.toHaveBeenCalled();
  touch.destroy();
});

it('goes from one fighting style to the next by key or tap', () => {
  characterHotkeys.enter(friend);
  Object.assign(characterHotkeys.words, filled([0, 'action:fighting-style']));
  const modes = bindCombatModes({ getProtocol: () => new GameProtocol(), send: vi.fn() } as unknown as GameClient);
  modes.update({ fightMode: 2 });
  const touch = bindTouchHotkeys({ combat: () => null, modes, mana: () => 50, say: vi.fn(), actions: {} });
  const said = [() => touch.key(0), () => press(shown(touch.el)[0]), () => touch.key(0)].map(go => { go(); return document.querySelector('.gp-popup')?.textContent; });
  expect(said).toEqual(['Fighting style: Full defense', 'Fighting style: Full attack', 'Fighting style: Balanced']);
  expect(modes.modes.state.fightMode).toBe(2);
  vi.advanceTimersByTime(1600);
  touch.destroy();
});

it('toggles both combat modes by key or tap and briefly shows the effective state', () => {
  characterHotkeys.enter(friend);
  Object.assign(characterHotkeys.words, filled([0, 'action:chase'], [2, 'action:secure']));
  const modes = bindCombatModes({ getProtocol: () => new GameProtocol(), send: vi.fn() } as unknown as GameClient);
  const touch = bindTouchHotkeys({ combat: () => null, modes, mana: () => 50, say: vi.fn(), actions: {} });
  const message = () => document.querySelector('.gp-popup')?.textContent;
  const [chase, , secure] = shown(touch.el);
  expect(chase.getAttribute('aria-label')).toContain('Chase');
  expect(secure.getAttribute('aria-label')).toContain('Secure mode');
  touch.key(0);
  expect(message()).toBe('Chase: on');
  touch.key(1);
  expect(message()).toBe('Secure mode: off');
  expect(modes.modes.state).toMatchObject({ chase: true, secure: false });
  press(chase);
  expect(message()).toBe('Chase: off');
  press(secure);
  expect(message()).toBe('Secure mode: on');
  expect(modes.modes.state).toMatchObject({ chase: false, secure: true });
  vi.advanceTimersByTime(1600);
  expect(message()).toBeUndefined();
  touch.destroy();
});

it('fights with the same hotkeys in the game', () => {
  characterHotkeys.enter(friend);
  Object.assign(characterHotkeys.words, filled([0, 'exura'], [1, '"hello'], [2, 'action:next']));
  const combat = { targetId: 0, cast: vi.fn(), attackNextMonster: vi.fn(), cooldownUntil: () => 0, manaCost: () => 0 };
  const map = vi.fn();
  const touch = bindTouchHotkeys({ combat: () => combat as unknown as CombatBindingHandle, mana: () => 50, say: vi.fn(), actions: { map } });
  const [cross, , square] = shown(touch.el);
  press(cross);
  expect(combat.cast).toHaveBeenCalledWith('exura');
  press(square);
  expect(combat.attackNextMonster).toHaveBeenCalledTimes(1);
  touch.el.querySelector<HTMLButtonElement>('.touch-attack')!.click();
  expect(combat.attackNextMonster).toHaveBeenCalledTimes(2);
  touch.destroy();
  expect(document.querySelector('.touch-hotkeys')).toBeNull();
});

it('attacks one monster with each press of the red button, as the space bar does (#1127)', () => {
  const [rat, wolf] = [0x40000001, 0x40000002].map((id, i) => ({ id, name: 'Monster ' + i, x: 101 + i, y: 100, z: 7, health: 100 }));
  const protocol = new GameProtocol(), dispatcher = new PacketDispatcher();
  const client = { getProtocol: () => protocol, getDispatcher: () => dispatcher, getState: () => 'in_game', send: () => true } as unknown as GameClient;
  const world = Object.assign(new GameWorld(protocol), { playerCreatureId: 1, playerX: 100, playerY: 100, playerZ: 7,
    getAllCreatures: () => [rat, wolf], getCreature: (id: number) => [rat, wolf].find(c => c.id === id) }) as unknown as GameWorld;
  const combat = bindCombat(client, world);
  const touch = bindTouchHotkeys({ combat: () => combat, mana: () => 50, say: vi.fn(), actions: {} });
  const red = touch.el.querySelector<HTMLButtonElement>('.touch-attack')!;
  const press = () => { red.click(); return combat.targetId; };
  // In a fight that began with a tap on the monster, the first press already takes the next one.
  combat.attackTarget(rat.id);
  vi.advanceTimersByTime(200);
  expect(press()).toBe(wolf.id);
  expect(red.dataset.fighting).toBe('true');
  expect(press()).toBe(rat.id);
  // It dies: the other one is not attacked by itself, and the button shows that nobody is.
  rat.health = 0;
  vi.advanceTimersByTime(10_000);
  expect(combat.targetId).toBe(0);
  expect(red.dataset.fighting).toBe('false');
  // With one monster left another press goes on, and never stops the attack.
  expect([press(), press()]).toEqual([wolf.id, wolf.id]);
  expect(red.getAttribute('aria-label')).toBe('Attack the next monster');
  combat.destroy();
  touch.destroy();
});

it('shows the red button for a finger only: with mouse and keyboard the space bar does it (#1127)', () => {
  const touch = bindTouchHotkeys({ combat: () => null, mana: () => 50, say: vi.fn(), actions: {} });
  const red = touch.el.querySelector<HTMLButtonElement>('.touch-attack')!;
  const seen = (style: Parameters<typeof savePlayStyle>[0]) => { savePlayStyle(style); vi.advanceTimersByTime(200); return !red.hidden; };
  expect([seen('keyboard'), seen('phone'), seen('automatic')]).toEqual([false, true, false]);
  const coarse = vi.spyOn(window, 'matchMedia').mockReturnValue({ matches: true } as MediaQueryList);
  expect(seen('automatic')).toBe(true);
  coarse.mockRestore();
  touch.destroy();
});

it('shows the Hotkeys page without a controller: six buttons, four sets, no names of pad buttons', () => {
  const words = filled([0, 'exura'], [6, 'exori']);
  const page = openBindings(words, vi.fn(), { touch: {} });
  const names = () => [...page.el.querySelectorAll('.pad-spot')].map(spot => spot.getAttribute('aria-label'));
  expect(names()).toEqual(['Key 1: Light Healing', 'Key 2: Empty', 'Key 3: Empty', 'Key 4: Empty', 'Key 5: Empty', 'Key 6: Empty']);
  page.el.querySelector<HTMLButtonElement>('.pad-set[aria-label="Set 2"]')!.click();
  expect(names()[5]).toMatch(/^Key 6 · set 2: /);
  const close = page.el.querySelector('.gp-close')!;
  expect(close.getAttribute('aria-label')).toBe('Close');
  close.remove(); // Its sign looks like the name of a pad button.
  expect(page.el.textContent).not.toMatch(/L1|L2|R3|✕|Alone/);
  page.close();
});

it('shows no keys on the buttons while somebody types', () => {
  const touch = bindTouchHotkeys({ combat: () => null, mana: () => null, say: vi.fn(), actions: {} });
  const field = document.body.appendChild(document.createElement('input'));
  field.focus();
  vi.advanceTimersByTime(100);
  expect(touch.el.classList.contains('typing')).toBe(true);
  field.blur();
  vi.advanceTimersByTime(100);
  expect(touch.el.classList.contains('typing')).toBe(false);
  touch.destroy();
});

it('presses the second set with 7 to 12 whatever set is on, and turns only when another set has something', () => {
  const words = filled([0, 'exura'], [6, 'exori'], [18, 'utevo lux']);
  const { options, touch } = buttons(words);
  touch.key(6);
  expect(options.press).toHaveBeenLastCalledWith('exori', false);
  expect([touch.nextSet(), touch.nextSet()]).toEqual([2, 4]);
  touch.key(6);
  expect(options.press).toHaveBeenLastCalledWith('exori', false);
  touch.key(0);
  expect(options.press).toHaveBeenLastCalledWith('utevo lux', false);
  // The zoom that everybody starts with is no second set, but its keys work.
  words.splice(0, 24, ...filled([0, 'exura'], [6, 'action:loot-nearby'], [10, 'action:minimap-in']));
  touch.update();
  expect(touch.nextSet()).toBeNull();
  touch.key(7);
  expect(options.press).toHaveBeenCalledTimes(3);
  touch.destroy();
});

function phoneButtons() {
  const coarse = vi.spyOn(screenLayout, 'isFinger').mockReturnValue(true);
  const { touch, options } = buttons(filled([0, 'exura'], [1, 'item:self:107'], [2, 'action:next'], [6, 'exori']), { repeats: () => true });
  const pencil = touch.el.querySelector<HTMLElement>('.touch-pencil')!;
  const editing = () => pencil.getAttribute('aria-pressed') === 'true';
  const attack = touch.el.querySelector<HTMLElement>('.touch-attack')!;
  const stick = document.body.appendChild(document.createElement('div'));
  stick.className = 'joystick';
  const finger = (el: HTMLElement, type: string, pointerId = 1, clientX = 0) =>
    el.dispatchEvent(new PointerEvent('pointer' + type, { bubbles: true, pointerType: 'touch', pointerId, isPrimary: pointerId === 1, clientX }));
  const tap = (el: HTMLElement, id = 1) => { finger(el, 'down', id); finger(el, 'up', id); };
  return { touch, options, pencil, editing, attack, stick, finger, tap, close() { touch.destroy(); coarse.mockRestore(); } };
}

it('the pencil makes every slot a choice on release, even a repeating spell, and leaves Set working', () => {
  const { touch, options, pencil, editing, attack, finger, tap, close } = phoneButtons();
  try {
    expect(pencil).toBeTruthy();
    tap(pencil);
    expect(editing()).toBe(true);
    tap(attack);
    attack.click();
    expect(options.attack).not.toHaveBeenCalled();
    for (const [i, slot] of shown(touch.el).entries()) {
      finger(slot, 'down');
      touch.update();
      expect(options.choose).toHaveBeenCalledTimes(i);
      finger(slot, 'up');
      expect(options.choose).toHaveBeenLastCalledWith(i);
    }
    tap(touch.el.querySelector<HTMLElement>('.touch-set')!);
    tap(shown(touch.el)[0]);
    expect(options.choose).toHaveBeenLastCalledWith(6);
    expect(options.press).not.toHaveBeenCalled();
    tap(pencil);
    expect(editing()).toBe(false);
    tap(shown(touch.el)[0]);
    expect(options.press).toHaveBeenCalledWith('exori', false);
    tap(attack);
    expect(options.attack).toHaveBeenCalledOnce();
  } finally { close(); }
});

it('only a stationary touch alone from start to finish on the pencil counts', () => {
  const { touch, pencil, editing, attack, stick, finger, tap, close } = phoneButtons();
  try {
    expect(pencil).toBeTruthy();
    press(pencil);
    expect(editing()).toBe(false);
    finger(pencil, 'down', 1, -1);
    finger(pencil, 'up');
    expect(editing()).toBe(false);
    finger(pencil, 'down');
    finger(pencil, 'up', 1, 1);
    expect(editing()).toBe(false);
    finger(pencil, 'down');
    finger(pencil, 'cancel');
    finger(pencil, 'down');
    finger(pencil, 'move', 1, 4);
    finger(pencil, 'up');
    expect(editing()).toBe(false);
    for (const control of [shown(touch.el)[0], attack, stick]) {
      finger(control, 'down');
      tap(pencil, 2);
      expect(editing()).toBe(false);
      finger(pencil, 'up');
      expect(editing()).toBe(false);
      finger(pencil, 'down');
      tap(control, 2);
      finger(pencil, 'up');
      expect(editing()).toBe(false);
    }
    tap(pencil);
    expect(editing()).toBe(true);
    touch.release();
    expect(editing()).toBe(false);
    tap(pencil);
    touch.firstSet();
    expect(editing()).toBe(false);
    tap(pencil);
    window.dispatchEvent(new Event('orientationchange'));
    expect(editing()).toBe(false);
    tap(pencil);
    const world = document.querySelector<HTMLElement>('.touch-edit-world')!;
    expect(world.hidden).toBe(false);
    world.click();
    expect(editing()).toBe(false);
    expect(world.hidden).toBe(true);
  } finally { close(); }
});

it('only offers the pencil with touch on the phone layout, without a controller', () => {
  const { touch, pencil, options, close } = phoneButtons();
  const root = document.documentElement;
  try {
    expect(pencil).toBeTruthy();
    expect(pencil.hidden).toBe(false);
    for (const mode of ['tv-layout', 'pad-input', 'pad-playing']) {
      root.classList.add(mode);
      touch.update();
      root.classList.remove(mode);
      expect(pencil.hidden).toBe(true);
    }
    options.touch = () => false;
    touch.update();
    expect(pencil.hidden).toBe(true);
    options.touch = () => true;
    vi.mocked(screenLayout.isFinger).mockReturnValue(false);
    touch.update();
    expect(pencil.hidden).toBe(true);
  } finally { close(); }
});

it('a new pane ends editing and discards an unfinished choice without triggering the action', () => {
  const { touch, options, pencil, editing, tap, finger, close } = phoneButtons();
  const pane = paneSlot(vi.fn());
  try {
    tap(pencil);
    const action = shown(touch.el)[2];
    finger(action, 'down');
    pane.set(true);
    touch.update();
    expect(editing()).toBe(false);
    finger(action, 'up');
    expect(options.choose).not.toHaveBeenCalled();
    expect(options.press).not.toHaveBeenCalled();
  } finally { pane.set(false); close(); }
  expect(document.querySelector('.touch-edit-world')).toBeNull();
});
