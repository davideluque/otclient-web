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

it.each([
  ['You see yourself. You are an elite knight. You are citizen of the city.', 'knight'],
  ['You see yourself. You are a druid.', 'druid'],
  ['You see yourself, Bold. You are an exalted monk.', 'monk'],
  ['You see yourself. You have no vocation.', 'none'],
  ['You see yourself. You are a gamemaster.', null],
  ['You see Bob (Level 20). He is a knight.', null],
  ['You see a knight armor.', null],
])('reads the vocation from "%s"', async (text, vocation) => {
  const { vocationIn } = await import('../lib/gamepad/hotkeyOwner');
  expect(vocationIn(text)).toBe(vocation);
});

it('shows every spell while the vocation is not known, without a question', async () => {
  const { openBindings } = await import('../lib/gamepad/editor');
  const editor = openBindings(Array<string>(24).fill(''), () => {}, { owner: owner('Unknown') });
  editor.el.querySelector<HTMLElement>('.pad-spot')!.click();
  expect(titles()).toEqual(expect.arrayContaining(['Brutal Strike', 'Ice Strike']));
  expect(editor.el.ownerDocument.body.textContent).not.toMatch(/vocation/i);
  editor.close();
});

it('shows the spells of the vocation by level and dims those too high', async () => {
  const { openBindings } = await import('../lib/gamepad/editor');
  const { saveVocation } = await import('../lib/gamepad/hotkeyOwner');
  const words = Array<string>(24).fill(''), healer = owner('Healer');
  saveVocation(healer, 'druid');
  const editor = openBindings(words, () => {}, { owner: healer });
  editor.el.querySelector<HTMLElement>('.pad-spot')!.click();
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
  // The next button starts at the group used last.
  editor.el.querySelectorAll<HTMLElement>('.pad-spot')[1].click();
  expect(document.querySelector('[role=tab][aria-selected=true]')?.textContent).toBe('Healing');
  expect(titles()).toContain('Heal Friend');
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

it('keeps hotkeys, repeats and vocation separate for the same character on two servers', async () => {
  const { hotkeyOwnerId } = await import('../lib/hotkeyStorage');
  const { createPresets } = await import('../lib/gamepad/presets');
  const { loadVocation, saveVocation } = await import('../lib/gamepad/hotkeyOwner');
  const character = { worldName: 'World', name: 'One' };
  const live = { ...owner('One'), id: hotkeyOwnerId('live', '860', character) };
  const local = { ...owner('One'), id: hotkeyOwnerId('local', '860', character) };
  const presets = createPresets();
  presets.load(local.id);
  presets.words[0] = 'exori';
  presets.repeat[0] = true;
  presets.save();
  saveVocation(local, 'druid');
  expect(localStorage.getItem('otclient.vocation:' + local.id)).toBe('druid');

  const settings = (who: HotkeyOwner) => {
    presets.load(who.id);
    return [presets.words[0], presets.repeat[0], loadVocation(who)];
  };
  expect(settings(live)).toEqual(['exura', false, null]);
  presets.save();
  saveVocation(live, 'knight');
  expect(settings(local)).toEqual(['exori', true, 'druid']);
  expect(settings(live)).toEqual(['exura', false, 'knight']);
});
