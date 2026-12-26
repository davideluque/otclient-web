// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createFullChatView, type FullChatViewHandle } from '../lib/chat/FullChatView';
import { ChatManager } from '../lib/chat/ChatManager';
import { createDrafts, draftsFor } from '../lib/chat/drafts';
import { focusAction } from '../lib/gamepad/focus';
import { keyboardFrame, releaseKeyboard } from '../lib/gamepad/textKeyboard';
import { GameProtocol } from '../lib/net/7.6/GameProtocol';

let manager: ChatManager, view: FullChatViewHandle, said: string[];
let now = 0;
const field = () => document.querySelector<HTMLInputElement>('.full-chat-input-row input')!;
const keyboard = () => document.querySelector<HTMLElement>('.pad-keyboard');
const key = (label: string) => [...keyboard()!.querySelectorAll('button')]
  .find(b => (b.getAttribute('aria-label') ?? b.textContent) === label)!;
const frame = (...held: string[]) => { now += 50; return keyboardFrame(keyboard(), new Set(held), now); };
const pad = (input: string, repeat = false) => view.el.dispatchEvent(new CustomEvent('pad-input', { cancelable: true, detail: { input, repeat } }));
const type = (text: string) => { field().value = text; field().dispatchEvent(new Event('input')); };
/** Cross on the message field. */
const write = () => { field().focus(); focusAction(view.el, 'activate'); frame(); };

beforeEach(() => {
  // jsdom lays nothing out; everything counts as visible here.
  vi.spyOn(HTMLElement.prototype, 'getClientRects').mockReturnValue([{}] as unknown as DOMRectList);
  Element.prototype.scrollIntoView = () => {};
  manager = new ChatManager([{ id: 5, name: 'Trade' }, { id: 6, name: 'Help' }]);
  said = [];
  const protocol = new GameProtocol();
  vi.spyOn(protocol.chat, 'buildSay').mockImplementation(text => ('aloud: ' + text) as never);
  vi.spyOn(protocol.chat, 'buildChannelMessage').mockImplementation((id, text) => (id + ': ' + text) as never);
  view = createFullChatView(manager, protocol, packet => { said.push(String(packet)); }, document.body, {
    channelActions: { requestList: vi.fn(), open: vi.fn(), openPrivate: vi.fn(), close: id => manager.removeChannel(id) },
  });
  view.open();
});
afterEach(() => { view.destroy(); releaseKeyboard(); document.body.replaceChildren(); vi.restoreAllMocks(); });

describe('writing in the chat with a controller (#901)', () => {
  it.each(['Back', 'Done'])('%s closes the keyboard, keeps the text and says nothing', label => {
    write();
    key('o').click(); key('i').click();
    key(label).click();
    expect(keyboard()).toBeNull();
    expect(field().value).toBe('oi');
    expect(said).toEqual([]);
    expect(field().classList.contains('pad-field-ring')).toBe(true); // Still selected: Cross goes on writing.
    write();
    expect(keyboard()!.querySelector('output')!.textContent).toBe('oi');
  });

  it('R2 sends from anywhere in the chat, once, and nothing when the field is empty', () => {
    pad('r2');
    type('  '); pad('r2');
    expect(said).toEqual([]);
    type('hello');
    document.querySelector<HTMLElement>('.full-chat-channels')!.focus();
    pad('r2'); pad('r2', true); pad('r2');
    expect(said).toEqual(['aloud: hello']);
    expect(field().value).toBe('');
    type('again'); pad('r2', true); // Still the press that sent the last one.
    expect(said).toHaveLength(1);
  });

  it('does not send what is hidden behind the channel list or a name', () => {
    type('hello');
    pad('square'); pad('r2'); pad('back');
    document.querySelector<HTMLElement>('.full-chat-channels')!.click();
    pad('r2');
    expect(said).toEqual([]);
  });

  it('R2 on the keyboard sends too, and closes it', () => {
    write();
    frame('r2'); frame();
    expect(keyboard()).not.toBeNull(); // Nothing written yet.
    key('o').click(); key('i').click();
    expect(frame('r2')).toBe(true);
    expect(keyboard()).toBeNull();
    expect(said).toEqual(['aloud: oi']);
    expect(field().value).toBe('');
    write();
    key('o').click(); key('Send').click();
    expect(said).toEqual(['aloud: oi', 'aloud: o']);
  });

  it('sends what the keyboard shows when a pointer presses Send behind it, and only once', () => {
    type('hel'); write();
    key('l').click(); key('o').click();
    document.querySelector<HTMLElement>('.full-chat-input-row button')!.click();
    expect(said).toEqual(['aloud: hello']);
    expect([keyboard(), field().value]).toEqual([null, '']);
  });

  it('keeps Enter for a keyboard', () => {
    type('hello');
    field().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    expect(said).toEqual(['aloud: hello']);
  });
});

describe('a draft for each tab (#901)', () => {
  it('comes back with its tab, and after closing the chat, until it is sent', () => {
    type('half a sen');
    pad('r1'); pad('r1'); // Past the Server Log.
    expect(field().value).toBe('');
    type('selling a sword');
    pad('l1'); pad('l1');
    expect(field().value).toBe('half a sen');
    view.close(); view.open();
    expect(field().value).toBe('half a sen');
    pad('r1'); pad('r1'); pad('r2');
    expect(said).toEqual(['5: selling a sword']);
    pad('l1'); pad('r1');
    expect(field().value).toBe('');
  });

  it('is never said somewhere else when its tab goes away', () => {
    pad('r1'); pad('r1');
    write();
    key('p').click(); key('s').click();
    manager.removeChannel(5); // The server closes the channel.
    expect(keyboard()).toBeNull();
    expect(manager.activeChannelId).toBe(0);
    expect(field().value).toBe('');
    pad('r2');
    expect(said).toEqual([]);
  });

  it('is there again when a conversation is opened again', () => {
    const drafts = createDrafts();
    const bob = () => manager.getChannel(manager.openPrivateChannel('Bob'));
    drafts.set(bob(), 'psst');
    manager.removeChannel(bob()!.id);
    expect(drafts.get(bob())).toBe('psst');
    drafts.set(bob(), '');
    expect(drafts.get(bob())).toBe('');
  });

  it('stays with its own guild when another one gets the same tab', () => {
    const drafts = createDrafts();
    manager.addChannel(9, 'Knights');
    drafts.set(manager.getChannel(9), 'between us');
    manager.removeChannel(9);
    manager.addChannel(9, 'Rivals');
    expect(drafts.get(manager.getChannel(9))).toBe('');
  });

  it('survives a reconnect of the same character only', () => {
    const channel = manager.getChannel(0);
    draftsFor('Trinity').set(channel, 'wait for');
    expect(draftsFor('Trinity').get(channel)).toBe('wait for');
    expect(draftsFor('Neo').get(channel)).toBe('');
    expect(draftsFor('Trinity').get(channel)).toBe('');
    draftsFor(null).set(channel, 'x');
    expect(draftsFor(null).get(channel)).toBe('');
  });
});
