// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { mountController } from '../lib/gamepad/runtime';
import { createPresets } from '../lib/gamepad/presets';
import { nearbyNpc, openQuickPhrases } from '../lib/gamepad/phrases';
import { closeDialog, focusAction, padInputTo } from '../lib/gamepad/focus';
import type { CombatBindingHandle } from '../lib/jamera/combatBinding';
import type { GameWorld } from '../lib/GameWorld';

const isNpc = (id: number) => (id >>> 28) === 8;
function world(creatures: {id: number; name: string; x: number; y: number; z: number}[]) {
  return {playerX:100, playerY:100, playerZ:7, getAllCreatures:() => creatures} as unknown as GameWorld;
}
const labels = () => Array.from(document.querySelectorAll('[data-pad-dialog] button')).map(b => b.textContent);
const find = (label: string) => Array.from(document.querySelectorAll<HTMLButtonElement>('[data-pad-dialog] button')).find(b => b.textContent === label)!;

let controller: ReturnType<typeof mountController> | undefined;
afterEach(() => {
  document.querySelectorAll('[data-pad-dialog]').forEach(closeDialog);
  document.documentElement.classList.remove('pad-input');
  controller?.destroy();
  controller = undefined;
  document.body.replaceChildren();
  localStorage.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function usePad() {
  document.documentElement.classList.add('pad-input');
  document.dispatchEvent(new Event('pad-input-changed'));
  vi.spyOn(HTMLElement.prototype, 'getClientRects').mockImplementation(function (this: HTMLElement) { return [this.getBoundingClientRect()] as unknown as DOMRectList; });
  return document.querySelector<HTMLElement>('.phrase-bar')!;
}

it('finds the closest NPC within two tiles on the same floor', () => {
  expect(nearbyNpc(world([
    {id:0x80000001, name:'Far', x:103, y:100, z:7},
    {id:0x40000001, name:'Rat', x:100, y:101, z:7},
    {id:0x80000002, name:'Below', x:100, y:101, z:8},
    {id:0x80000003, name:'Merchant', x:102, y:98, z:7},
  ]), isNpc)).toBe('Merchant');
  expect(nearbyNpc(world([{id:0x80000001, name:'Far', x:103, y:100, z:7}]), isNpc)).toBeNull();
});

it('lists NPC phrases first and keeps the dialog open for a conversation', () => {
  localStorage.setItem('otclient.pad.phrases', JSON.stringify(['buy rope']));
  const say = vi.fn();
  openQuickPhrases(say, 'Merchant');
  expect(document.querySelector('h2')?.textContent).toBe('Talk to Merchant');
  expect(labels().slice(0,6)).toEqual(['hi','trade','yes','no','bye','buy rope']);
  expect(document.activeElement?.textContent).toBe('hi');
  find('hi').click();
  find('trade').click();
  expect(say.mock.calls).toEqual([['hi'],['trade']]);
  find('buy rope').click();
  expect(say).toHaveBeenLastCalledWith('buy rope');
  expect(document.querySelector('[data-pad-dialog]')).toBeNull();
});

it('says the words for an NPC to the NPC alone, and phrases of the player\'s own to everybody', () => {
  localStorage.setItem('otclient.pad.phrases', JSON.stringify(['follow me']));
  const say = vi.fn(), tell = vi.fn();
  openQuickPhrases(say, 'Merchant', tell);
  find('yes').click();
  find('follow me').click();
  expect([tell.mock.calls, say.mock.calls]).toEqual([[['yes']], [['follow me']]]);
  openQuickPhrases(say, null, tell); // Nobody near: a word like any other.
  find('yes').click();
  expect(tell).toHaveBeenCalledOnce();
  expect(say).toHaveBeenLastCalledWith('yes');
});

it('opens the quick phrases from a bound controller button with the nearby NPC', () => {
  let frame: FrameRequestCallback = () => {};
  let now = 0;
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => { frame = cb; return 1; });
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
  vi.spyOn(performance,'now').mockImplementation(() => now);
  const pad = {index:0, id:'Test', mapping:'standard', connected:true, axes:[0,0,0,0],
    buttons:Array.from({length:18}, () => ({pressed:false,value:0}))};
  vi.stubGlobal('navigator',{getGamepads:() => [pad]});
  const presets = createPresets();
  presets.words.fill('');
  presets.words[0] = 'action:quick-chat';
  presets.save();
  controller = mountController(false, vi.fn(), vi.fn(), vi.fn(), vi.fn(), vi.fn());
  controller.enter({cooldownUntil:() => 0, manaCost:() => 0, cast:vi.fn()} as unknown as CombatBindingHandle);
  controller.bindChat(world([{id:0x80000001, name:'Merchant', x:101, y:100, z:7}]), isNpc);
  const tick = (time: number) => { now = time; frame(time); };
  // A first press selects the pad, as on a real controller.
  pad.buttons[4] = {pressed:true,value:1}; tick(0);
  pad.buttons[4] = {pressed:false,value:0}; tick(16);
  pad.buttons[0] = {pressed:true,value:1};
  tick(32);
  expect(document.querySelector('[data-pad-dialog]')?.getAttribute('aria-label')).toBe('Talk to Merchant');
});

it('says or keeps something else, and takes a phrase of your own away again', () => {
  const say = vi.fn();
  openQuickPhrases(say, null);
  expect(document.querySelector('h2')?.textContent).toBe('Quick phrases');
  const field = document.querySelector<HTMLInputElement>('[aria-label="Phrase text"]')!;
  find('Say').click();
  expect(say).not.toHaveBeenCalled(); // Nothing to say yet.
  field.value = ' follow me ';
  find('Save').click();
  expect(field.value).toBe('');
  expect(document.activeElement?.textContent).toBe('follow me');
  expect(JSON.parse(localStorage.getItem('otclient.pad.phrases')!)).toEqual(['follow me']);
  expect(document.querySelector('.gp-hints')?.textContent).toContain('Remove');
  const bar = document.querySelector<HTMLElement>('.phrase-bar')!;
  expect(padInputTo(bar, 'triangle')).toBe(true); // △ on the controller.
  expect(JSON.parse(localStorage.getItem('otclient.pad.phrases')!)).toEqual([]);
  expect(field.value).toBe('follow me'); // Save would bring it back.
  expect(find('Remove').hidden).toBe(true);
  find('Say').click();
  expect(say).toHaveBeenCalledExactlyOnceWith('follow me');
  expect(document.querySelector('.phrase-bar')).toBeNull();
  openQuickPhrases(say, null);
  find('hi').click(); // Nobody to go on talking to.
  expect(document.querySelector('.phrase-bar')).toBeNull();
});

it('lets a finger change a phrase without saying it', () => {
  const say = vi.fn();
  localStorage.setItem('otclient.pad.phrases', JSON.stringify(['follow me']));
  openQuickPhrases(say, null);
  find('Edit').click();
  expect(find('Edit').getAttribute('aria-pressed')).toBe('true');
  find('follow me').click();
  expect(say).not.toHaveBeenCalled();
  expect(document.querySelector<HTMLInputElement>('[aria-label="Phrase text"]')!.value).toBe('follow me');
  expect(find('Edit').hidden).toBe(true); // Nothing of the player's own is left.
  find('hi').click();
  expect(say).toHaveBeenCalledExactlyOnceWith('hi');
});

it('leaves Edit when the controller returns so Cross says the saved phrase', () => {
  const say = vi.fn();
  localStorage.setItem('otclient.pad.phrases', JSON.stringify(['follow me']));
  openQuickPhrases(say, null);
  find('Edit').click();
  const bar = usePad();
  find('follow me').focus();
  focusAction(bar, 'activate');
  expect(say).toHaveBeenCalledExactlyOnceWith('follow me');
  expect(JSON.parse(localStorage.getItem('otclient.pad.phrases')!)).toEqual(['follow me']);
});

it.each(['Say', 'Save'])('selects the empty field safely after %s with the pad and focuses it directly with a mouse', label => {
  openQuickPhrases(vi.fn(), null);
  const field = document.querySelector('input')!;
  field.value = '  ';
  find(label).click();
  expect(document.activeElement).toBe(field);
  const bar = usePad();
  find(label).focus();
  const focused = vi.fn();
  field.addEventListener('focus', focused);
  focusAction(bar, 'activate');
  expect(focused).not.toHaveBeenCalled();
  expect(document.activeElement?.getAttribute('aria-label')).toBe('Edit Phrase text');
});

it('goes through long phrases with the D-pad and stays in their row', () => {
  localStorage.setItem('otclient.pad.phrases', JSON.stringify(['a very long phrase', 'another long phrase']));
  openQuickPhrases(vi.fn(), null);
  // Two phrases as wide as the panel; Save lies right under the first one's end.
  const box = (left: number, top: number, width: number) => () => ({ left, top, width, height: 40, right: left + width, bottom: top + 40, x: left, y: top }) as DOMRect;
  document.querySelectorAll<HTMLElement>('.phrase-row button').forEach((b, i) => { b.getBoundingClientRect = box(i * 410, 0, 400); });
  find('Say').getBoundingClientRect = box(2300, 48, 60);
  find('Save').getBoundingClientRect = box(2370, 48, 60);
  const bar = usePad();
  HTMLElement.prototype.scrollIntoView = vi.fn(); // Not in jsdom.
  find('a very long phrase').focus();
  focusAction(bar, 1);
  expect(document.activeElement?.textContent).toBe('another long phrase');
});
