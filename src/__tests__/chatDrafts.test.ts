// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createFullChatView, type FullChatViewHandle } from '../lib/chat/FullChatView';
import { ChatManager } from '../lib/chat/ChatManager';
import { createDrafts, draftsFor, forgetSent } from '../lib/chat/drafts';
import { focusAction, focusFromPad } from '../lib/gamepad/focus';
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

describe('sending an earlier message again (#1004)', () => {
  const button = () => document.querySelector<HTMLElement>('.full-chat .chat-earlier')!;
  const send = (text: string) => { type(text); pad('r2'); };
  /** Shift + Up or Down; true when the browser is kept from moving the cursor with it. */
  const arrow = (key: 'ArrowUp' | 'ArrowDown', shiftKey = true) =>
    !field().dispatchEvent(new KeyboardEvent('keydown', { key, shiftKey, cancelable: true, bubbles: true }));

  it('goes up and down with Shift and the arrows, and half-written text comes back', () => {
    expect(arrow('ArrowUp')).toBe(true);
    expect(field().value).toBe('');
    send('first'); send('second'); send('second');
    type('half a sen');
    const seen = ['ArrowUp', 'ArrowUp', 'ArrowUp', 'ArrowDown', 'ArrowDown', 'ArrowDown'].map(key => { arrow(key as 'ArrowUp'); return field().value; });
    expect(seen).toEqual(['second', 'first', 'first', 'second', 'half a sen', 'half a sen']);
    expect(arrow('ArrowUp', false)).toBe(false);
    expect(field().value).toBe('half a sen');
    expect(said).toHaveLength(3); // Nothing is sent by itself.
  });

  it('sends the earlier one, also changed, and then shows the half-written text again', () => {
    send('selling a sword');
    type('half a sen');
    arrow('ArrowUp');
    type('selling a sword, 90 gold');
    arrow('ArrowDown'); arrow('ArrowUp');
    expect(field().value).toBe('selling a sword, 90 gold'); // The change stays for as long as the player looks around.
    pad('r2');
    expect(said.slice(-1)).toEqual(['aloud: selling a sword, 90 gold']);
    expect(field().value).toBe('half a sen');
    arrow('ArrowUp'); arrow('ArrowUp');
    expect(field().value).toBe('selling a sword');
  });

  it('a held Enter sends once, not the half-written text that comes back', () => {
    const enter = (el: HTMLElement, repeat: boolean) => !el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', repeat, cancelable: true, bubbles: true }));
    send('psst');
    type('half a sen');
    arrow('ArrowUp');
    enter(field(), false); enter(field(), true); enter(field(), true);
    expect(said).toEqual(['aloud: psst', 'aloud: psst']);
    expect(field().value).toBe('half a sen');
    // On the Send button the browser makes a click of each repeat, unless it is kept from it.
    const button = document.querySelector<HTMLElement>('.full-chat-input-row button')!;
    expect([enter(button, false), enter(button, true)]).toEqual([false, true]);
  });

  describe('never sends the half-written text behind an earlier message by itself', () => {
    let time = 0;
    beforeEach(() => {
      time = 5000;
      vi.spyOn(performance, 'now').mockImplementation(() => time);
      send('psst');
      type('half a sen');
      arrow('ArrowUp');
      said.length = 0;
    });
    const enter = (init: KeyboardEventInit = {}) => field().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true, ...init }));
    const composition = (type: string) => field().dispatchEvent(new CompositionEvent(type, { bubbles: true, data: 'psst' }));
    const button = () => document.querySelector<HTMLElement>('.full-chat-input-row button')!;
    /** Writes with the controller's keyboard, which starts with the earlier message. */
    const open = () => { write(); expect(keyboard()!.querySelector('output')!.textContent).toBe('psst'); };

    it.each<[string, () => void]>([
      ['Enter held down', () => { enter(); for (let i = 0; i < 40; i++) { time += 50; enter({ repeat: true }); } }],
      ['the send key of a phone pressed twice quickly', () => { enter(); time += 150; enter(); }],
      ['the send key pressed again and again', () => { for (let i = 0; i < 8; i++) { enter(); time += 400; } }],
      ['the send key while a word is still being composed', () => {
        composition('compositionstart');
        enter({ isComposing: true }); time += 100; enter({ isComposing: true });
        composition('compositionend');
        field().dispatchEvent(new Event('input', { bubbles: true }));
        time += 100; enter();
      }],
      ['the Send button pressed twice', () => { button().click(); time += 200; button().click(); }],
      ['R2 held down', () => { pad('r2'); for (let i = 0; i < 40; i++) { time += 90; pad('r2', true); } }],
      ['R2 pressed twice', () => { pad('r2'); time += 200; pad('r2'); }],
      ['Send on the controller\'s keyboard, and R2 right after it', () => { open(); key('Send').click(); time += 200; pad('r2'); }],
      ['Send on the controller\'s keyboard pressed twice', () => { open(); const send = key('Send'); send.click(); time += 100; send.click(); }],
      ['R2 on the controller\'s keyboard, held and pressed again', () => {
        open(); frame('r2'); frame('r2'); pad('r2', true); time += 200; pad('r2');
      }],
    ])('%s', (_, press) => {
      press();
      expect(said).toEqual(['aloud: psst']);
      expect(field().value).toBe('half a sen');
    });

    it('sends it when the player means it: a moment later, or once it was written further', () => {
      enter(); time += 1500; enter();
      expect(said).toEqual(['aloud: psst', 'aloud: half a sen']);
      type('and more'); arrow('ArrowUp'); enter();
      time += 100; type('and more words'); enter();
      expect(said.slice(2)).toEqual(['aloud: half a sen', 'aloud: and more words']);
    });
  });

  it('has one button for a finger: after the oldest one comes the own text again', () => {
    expect(button().hidden).toBe(true);
    send('first'); send('second');
    expect(button().hidden).toBe(false);
    type('half');
    expect([1, 2, 3, 4].map(() => { button().click(); return field().value; })).toEqual(['second', 'first', 'half', 'second']);
    // The keyboard of a phone stays open.
    expect(button().dispatchEvent(new MouseEvent('mousedown', { cancelable: true }))).toBe(false);
  });

  it('L2 does the same while the message field is selected, and the hint says so', () => {
    view.destroy();
    document.documentElement.classList.add('pad-input');
    view = createFullChatView(manager, new GameProtocol(), packet => { said.push(String(packet)); }, document.body, { buttonName: () => name => name });
    view.open();
    const hints = () => document.querySelector('.full-chat .gp-hints')!.textContent;
    focusFromPad(view.el, field());
    expect(hints()).not.toContain('Earlier message');
    send('first'); send('second');
    expect(hints()).toContain('l2Earlier message');
    type('half');
    pad('l2'); pad('l2', true);
    expect(field().value).toBe('second');
    pad('l2'); pad('l2');
    expect(field().value).toBe('half');
    document.querySelector<HTMLElement>('[data-channel-id="0"]')!.focus();
    expect(hints()).not.toContain('Earlier message');
    pad('l2');
    expect(field().value).toBe('half');
    document.documentElement.classList.remove('pad-input');
  });

  it('keeps the messages of each tab apart: what was private does not turn up where everybody reads', () => {
    const id = manager.openPrivateChannel('Bob');
    document.querySelector<HTMLElement>(`[data-channel-id="${id}"]`)!.click();
    send('psst');
    document.querySelector<HTMLElement>('[data-channel-id="0"]')!.click();
    expect(button().hidden).toBe(true);
    arrow('ArrowUp');
    expect(field().value).toBe('');
    document.querySelector<HTMLElement>(`[data-channel-id="${id}"]`)!.click();
    arrow('ArrowUp');
    expect(field().value).toBe('psst');
  });

  it('forgets them after a logout and for another character, keeps the draft, and saves nothing', () => {
    const channel = manager.getChannel(0), drafts = draftsFor('Trinity');
    drafts.sent(channel, 'secret'); drafts.set(channel, 'half');
    expect(draftsFor('Trinity').hasSent(channel)).toBe(true); // A reconnect.
    drafts.move(channel, -1);
    forgetSent();
    expect([drafts.hasSent(channel), drafts.move(channel, -1), drafts.get(channel)]).toEqual([false, false, 'half']);
    drafts.sent(channel, 'secret');
    expect(draftsFor('Neo').hasSent(channel)).toBe(false);
    expect(JSON.stringify({ ...localStorage, ...sessionStorage })).not.toContain('secret');
  });

  it('remembers the last 50', () => {
    const channel = manager.getChannel(0), drafts = createDrafts();
    for (let i = 0; i < 60; i++) drafts.sent(channel, 'line ' + i);
    while (drafts.move(channel, -1));
    expect(drafts.get(channel)).toBe('line 10');
  });
});
