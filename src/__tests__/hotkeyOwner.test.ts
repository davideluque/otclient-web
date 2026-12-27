// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { HotkeyOwner } from '../lib/gamepad/hotkeyOwner';
import type { PadInput } from '../lib/ui/gamePanel';

// The 8.60 list says who can learn a spell; the 7.6 one does not.
beforeEach(() => { vi.stubEnv('VITE_CLIENT_VERSION', '860'); vi.resetModules(); localStorage.clear(); });
afterEach(() => { vi.unstubAllEnvs(); document.body.replaceChildren(); });

const owner = (name: string, level = 20): HotkeyOwner => ({
  id: '860/' + name, level: () => level,
  people: () => ({ party: ['Party Friend'], nearby: ['Stranger'], vip: [{ name: 'Party Friend', online: true }, { name: 'Old Friend', online: false }] }),
});
const titles = () => Array.from(document.querySelectorAll('.pad-choice > span:last-child')).map(el => el.firstChild!.textContent);
const click = (label: string, scope = '.pad-choice') => Array.from(document.querySelectorAll<HTMLElement>(scope))
  .find(el => (el.querySelector('span:last-child') ?? el).firstChild!.textContent === label)!.click();

it('asks the vocation once per character, then shows its spells by level and dims those too high', async () => {
  const { openBindings } = await import('../lib/gamepad/editor');
  const words = Array<string>(24).fill('');
  const editor = openBindings(words, () => {}, { owner: owner('Healer') });
  editor.el.querySelector<HTMLElement>('.pad-spot')!.click();
  expect(titles()).toEqual(['Knight', 'Paladin', 'Druid', 'Sorcerer', 'Monk', 'No vocation yet']);
  click('Druid');
  const input = (name: PadInput) => editor.el.dispatchEvent(new CustomEvent('pad-input', { cancelable: true, detail: { input: name, repeat: false } }));
  input('r1');
  expect(document.querySelector('[role=tab][aria-selected=true]')?.textContent).toBe('Healing');
  expect(titles()).toContain('Heal Friend');
  expect(titles()).not.toContain('Divine Healing');
  const row = (spell: string) => document.querySelector<HTMLElement>(`[data-words="${spell}"]`)!;
  expect(row('exura sio').classList.contains('low')).toBe(false);
  expect(row('exura sio').textContent).toContain('120 mana');
  expect(row('exura gran mas res').classList.contains('low')).toBe(true);
  expect(row('exura gran mas res').textContent).toMatch(/Level \d+/);
  row('exura sio').click();
  expect(Array.from(document.querySelectorAll('.pad-names h3')).map(el => el.textContent)).toEqual(['Party', 'Nearby', 'VIP', 'Another name']);
  click('Party Friend', '.pad-names button');
  expect(words[0]).toBe('exura sio "Party Friend"');
  // The next button starts at the group used last, without the question.
  editor.el.querySelectorAll<HTMLElement>('.pad-spot')[1].click();
  expect(document.querySelector('[role=tab][aria-selected=true]')?.textContent).toBe('Healing');
  expect(titles()).toContain('Heal Friend');
  editor.close();
});

it('never asks for a vocation that the server says (#965)', async () => {
  const { openBindings } = await import('../lib/gamepad/editor');
  const { tellVocation } = await import('../lib/gamepad/hotkeyOwner');
  tellVocation(owner('Healer'), 'druid');
  const editor = openBindings(Array<string>(24).fill(''), () => {}, { owner: owner('Healer') });
  editor.el.querySelector<HTMLElement>('.pad-spot')!.click();
  expect(titles()).toContain('Mud Attack');
  expect(titles()).not.toContain('Knight');
  expect(titles().some(title => title!.startsWith('Vocation'))).toBe(false);
  editor.close();
});

it('keeps the answer for this session when nothing can be saved', async () => {
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked'); });
  const { loadVocation, saveVocation } = await import('../lib/gamepad/hotkeyOwner');
  saveVocation(owner('Private'), 'monk');
  expect(loadVocation(owner('Private'))).toBe('monk');
  expect(loadVocation(owner('Another'))).toBeNull();
  vi.restoreAllMocks();
});

it('marks a hotkey this character cannot use, and keeps it', async () => {
  const { openBindings } = await import('../lib/gamepad/editor');
  const { saveVocation } = await import('../lib/gamepad/hotkeyOwner');
  const me = owner('Fighter');
  saveVocation(me, 'knight');
  const words = ['exura sio "Bob"', 'exori gran', 'exura', 'exevo mort hur', ...Array<string>(20).fill('')];
  const editor = openBindings(words, () => {}, { owner: me });
  const notes = Array.from(editor.el.querySelectorAll('.pad-spot')).slice(0, 4).map(b => b.querySelector('small')?.textContent);
  expect(notes[0]).toBe('Other vocation');
  expect(notes[1]).toMatch(/^Level /);
  expect(notes[3]).toBe('Not on this server');
  expect(words[0]).toBe('exura sio "Bob"');
  editor.close();
});

it('saves hotkeys per character, starting from what the device had', async () => {
  const { loadBindings, saveBindings } = await import('../lib/gamepad/bindings');
  const old = Array<string>(24).fill('');
  old[0] = 'exura';
  saveBindings(old);
  const mine = loadBindings('860/One');
  expect(mine[0]).toBe('exura');
  mine[0] = 'exori';
  saveBindings(mine, '860/One');
  expect(loadBindings('860/One')[0]).toBe('exori');
  expect(loadBindings('860/Two')[0]).toBe('exura');
});

it('uses old character settings until each server saves its own', async () => {
  const { hotkeyOwnerId } = await import('../lib/hotkeyStorage');
  const { loadBindings, saveBindings, loadRepeatSlots, saveRepeatSlots } = await import('../lib/gamepad/bindings');
  const { loadVocation, saveVocation } = await import('../lib/gamepad/hotkeyOwner');
  const character = { worldName: 'World', name: 'One' };
  const live = { ...owner('One'), id: hotkeyOwnerId('live', '860', character) };
  const local = { ...owner('One'), id: hotkeyOwnerId('local', '860', character) };
  const old = '860/World/One';
  saveBindings(Array(24).fill('exori'), old);
  saveRepeatSlots(Array(24).fill(true), old);
  localStorage.setItem('jamera.vocation:' + old, 'druid');

  const settings = (who: HotkeyOwner) => [loadBindings(who.id)[0], loadRepeatSlots(who.id)[0], loadVocation(who)];
  expect(settings(live)).toEqual(['exori', true, 'druid']);
  saveBindings(Array(24).fill('exura'), live.id);
  saveRepeatSlots(Array(24).fill(false), live.id);
  saveVocation(live, 'knight');
  expect(settings(local)).toEqual(['exori', true, 'druid']);
  expect(settings(live)).toEqual(['exura', false, 'knight']);
});
