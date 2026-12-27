// @vitest-environment happy-dom

import { afterEach, describe, expect, it, vi } from 'vitest';
import { focusAction } from '../lib/gamepad/focus';
import { createFullChatView } from '../lib/chat/FullChatView';
import { ChatManager, SERVER_LOG_CHANNEL_ID } from '../lib/chat/ChatManager';
import { GameProtocol } from '../lib/net/7.6/GameProtocol';

afterEach(() => document.body.replaceChildren());

describe('createFullChatView', () => {
  it('shares history with the manager and renders incoming messages while open', () => {
    const manager = new ChatManager();
    manager.handleMessage({ senderName: 'Early', messageType: 'say', text: 'before open', timestamp: 1 });
    const view = createFullChatView(manager, new GameProtocol(), vi.fn(), document.body, {});

    view.open();
    const messages = document.querySelector('.full-chat-messages')!;
    expect(messages.textContent).toContain('before open'); // shared history

    manager.handleMessage({ senderName: 'Live', messageType: 'say', text: 'while open', timestamp: 2 });
    expect(messages.textContent).toContain('while open');
    view.destroy();
  });

  it('lets the controller expand a timed Server Log line and keeps it open as hits arrive', () => {
    const manager = new ChatManager();
    const view = createFullChatView(manager, new GameProtocol(), vi.fn(), document.body, {});
    const tell = (text: string) => manager.handleMessage({
      senderName: 'Server', system: true, messageType: 'say', text, timestamp: new Date(2026, 11, 27, 21, 13).getTime(),
    });
    const text = 'You see a sign.\nYou read: <b>South</b> ' + 'through the hills '.repeat(20);
    tell(text);
    manager.setActiveChannel(SERVER_LOG_CHANNEL_ID);
    view.open();
    const row = view.el.querySelector<HTMLButtonElement>('.full-chat-messages button.system')!;
    expect(row.querySelector('.timestamp')!.textContent).toBe('21:13');
    expect(row.querySelector('.text')!.textContent).toBe(text);
    expect(row.querySelector('b')).toBeNull();
    expect(row.getAttribute('aria-expanded')).toBe('false');
    row.getClientRects = () => [new DOMRect(0, 0, 300, 24)] as unknown as DOMRectList;
    row.setAttribute('tabindex', '0'); // happy-dom knows no `:enabled`.
    row.focus();
    focusAction(view.el, 'activate');
    expect(row.getAttribute('aria-expanded')).toBe('true');
    tell('You lose 3 hitpoints.');
    expect(document.activeElement).toBe(row);
    expect(row.getAttribute('aria-expanded')).toBe('true');
    row.click();
    expect(row.getAttribute('aria-expanded')).toBe('false');
    view.destroy();
  });

  it('renders hostile content as text, sends through parseCommand, closes via ✕/backdrop/Escape', () => {
    const manager = new ChatManager();
    const sent: number[] = [];
    const onClose = vi.fn();
    const view = createFullChatView(manager, new GameProtocol(), (p) => sent.push(p.toUint8Array()[0]), document.body, { onClose });
    view.open();

    manager.handleMessage({
      senderName: '<img src=x onerror=alert(1)>', messageType: 'say',
      text: '<b>bold?</b>', timestamp: 3,
    });
    expect(document.querySelector('.full-chat-messages img')).toBeNull();
    expect(document.querySelector('.full-chat-messages b')).toBeNull();

    const input = document.querySelector('.full-chat-input-row input') as HTMLInputElement;
    input.value = 'hello from full view';
    (document.querySelector('.full-chat-input-row button') as HTMLButtonElement).click();
    expect(sent).toEqual([0x96]); // Say

    const el = document.querySelector('.full-chat') as HTMLElement;
    (document.querySelector('.full-chat-close') as HTMLButtonElement).click();
    expect(el.classList.contains('open')).toBe(false);
    expect(onClose).toHaveBeenCalledTimes(1);
    view.open();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(el.classList.contains('open')).toBe(false);
    view.destroy();
    expect(document.querySelector('.full-chat')).toBeNull();
  });

  it('moves through the tabs with the shoulders, closes one with triangle and asks for a name with square (#809)', () => {
    const manager = new ChatManager([{ id: 5, name: 'Trade' }, { id: 6, name: 'Help' }]);
    const close = vi.fn((id: number) => manager.removeChannel(id)), openPrivate = vi.fn();
    const view = createFullChatView(manager, new GameProtocol(), vi.fn(), document.body, {
      channelActions: { requestList: vi.fn(), open: vi.fn(), openPrivate, close },
    });
    view.open();
    const pad = (input: string) => view.el.dispatchEvent(new CustomEvent('pad-input', { cancelable: true, detail: { input, repeat: false } }));
    const tab = (id: number) => document.querySelector<HTMLElement>(`[data-channel-id="${id}"]`)!;

    pad('l1'); // The first one: nothing before it.
    expect(manager.activeChannelId).toBe(0);
    pad('r1'); pad('r1'); // Past the Server Log.
    expect(manager.activeChannelId).toBe(5);

    pad('triangle'); // Not on the tabs.
    expect(close).not.toHaveBeenCalled();
    tab(5).focus();
    pad('r1');
    expect(document.activeElement).toBe(tab(6));
    pad('triangle');
    expect(close).toHaveBeenCalledWith(6);
    expect(document.activeElement).toBe(tab(0));
    pad('triangle'); // Default stays.
    pad('r1'); pad('triangle'); // So does the Server Log.
    expect(manager.activeChannelId).toBe(SERVER_LOG_CHANNEL_ID);
    expect(close).toHaveBeenCalledTimes(1);

    pad('square');
    const name = document.querySelector<HTMLInputElement>('.full-chat-private input')!;
    name.value = 'Bob';
    name.dispatchEvent(new Event('change')); // Done on the controller's keyboard.
    expect(openPrivate).toHaveBeenCalledWith('Bob');
    pad('square');
    pad('back');
    expect(view.el.classList.contains('open')).toBe(true);
    pad('back');
    expect(view.el.classList.contains('open')).toBe(false);
    view.destroy();
  });

  it('goes on from the last tab to + and #, opens neither by passing, and stops at the ends (#900)', () => {
    const manager = new ChatManager([{ id: 5, name: 'Trade' }]);
    const view = createFullChatView(manager, new GameProtocol(), vi.fn(), document.body, {
      channelActions: { requestList: vi.fn(), open: vi.fn(), openPrivate: vi.fn(), close: vi.fn() },
    });
    view.open();
    const pad = (input: string) => view.el.dispatchEvent(new CustomEvent('pad-input', { cancelable: true, detail: { input, repeat: false } }));
    const at = () => document.activeElement?.getAttribute('aria-label') ?? document.activeElement?.textContent;
    const card = document.querySelector('.full-chat-card')!;
    document.querySelector<HTMLElement>('[data-channel-id="0"]')!.focus();
    const seen = [];
    for (const button of ['r1', 'r1', 'r1', 'r1', 'r1', 'l1', 'l1', 'l1', 'l1', 'l1']) { pad(button); seen.push([at(), manager.activeChannelId]); }
    expect(seen).toEqual([['Server Log', SERVER_LOG_CHANNEL_ID], ['Trade', 5], ['New private chat', 5], ['Channels', 5], ['Channels', 5],
      ['New private chat', 5], ['Trade', 5], ['Server Log', SERVER_LOG_CHANNEL_ID], ['Default', 0], ['Default', 0]]);
    expect(card.classList.contains('naming')).toBe(false);
    expect(document.querySelector('.chat-channel-picker')).toBeNull();
    // The open tab stays marked while + is only selected; the D-pad may have come here from any tab.
    document.querySelector<HTMLElement>('.full-chat-new')!.focus();
    expect(document.querySelector('.full-chat-tabs [aria-pressed=true]')?.textContent).toBe('Default');
    pad('l1');
    expect([at(), manager.activeChannelId]).toEqual(['Trade', 5]);
    view.destroy();
  });

  it('stops at the last tab where there are no channels to open', () => {
    const manager = new ChatManager([{ id: 5, name: 'Trade' }]);
    const view = createFullChatView(manager, new GameProtocol(), vi.fn());
    view.open();
    for (let i = 0; i < 3; i++) view.el.dispatchEvent(new CustomEvent('pad-input', { cancelable: true, detail: { input: 'r1', repeat: false } }));
    expect(manager.activeChannelId).toBe(5);
    view.destroy();
  });

  it('counts what people said on the tabs that are not open (#809)', () => {
    const manager = new ChatManager([{ id: 5, name: 'Trade' }]);
    const view = createFullChatView(manager, new GameProtocol(), vi.fn());
    const say = (more: object) => manager.handleMessage({ senderName: 'Ann', messageType: 'say', text: 'x', timestamp: 1, ...more });
    const unread = () => [...document.querySelectorAll<HTMLElement>('[data-channel-id]')].map(tab => [tab.textContent, tab.dataset.unread]);
    say({ messageType: 'channel', channelId: 5 });
    view.open();
    say({ messageType: 'channel', channelId: 5 });
    say({ senderName: 'Bob', messageType: 'privateFrom' });
    say({});
    expect(unread()).toEqual([['Default', undefined], ['Server Log', undefined], ['Trade', '2'], ['Bob', '1']]);
    document.querySelector<HTMLElement>('[data-channel-id="5"]')!.click();
    say({ system: true });
    say({});
    expect(unread()).toEqual([['Default', '1'], ['Server Log', undefined], ['Trade', undefined], ['Bob', '1']]);
    view.destroy();
  });
  it('leaves an NPC\'s answers, already shown in its own panel, out of the count on Default', () => {
    const manager = new ChatManager([{ id: 5, name: 'Trade' }]);
    manager.setActiveChannel(5);
    manager.setQuietSpeakers(['Sam']);
    const say = (senderName: string) => manager.handleMessage(
      { senderName, messageType: 'say', text: 'x', timestamp: 1, position: { x: 1, y: 1, z: 7 } });
    say('Sam');
    expect(manager.getChannel(0)?.unread).toBe(0);
    say('Ann');
    expect(manager.getChannel(0)?.unread).toBe(1);
  });

  it('lets a finger leave the name of a private chat: + again, or another tab', () => {
    const manager = new ChatManager([{ id: 5, name: 'Trade' }]);
    const view = createFullChatView(manager, new GameProtocol(), vi.fn(), document.body, {
      channelActions: { requestList: vi.fn(), open: vi.fn(), openPrivate: vi.fn(), close: vi.fn() },
    });
    view.open();
    const card = document.querySelector('.full-chat-card')!, plus = document.querySelector<HTMLElement>('.full-chat-new')!;
    plus.click();
    expect(card.classList.contains('naming')).toBe(true);
    plus.click();
    expect(card.classList.contains('naming')).toBe(false);
    plus.click();
    document.querySelector<HTMLElement>('[data-channel-id="5"]')!.click();
    expect(card.classList.contains('naming')).toBe(false);
    expect(manager.activeChannelId).toBe(5);
    view.destroy();
  });

  it('says "New message" while the player reads further up, and how to scroll (#1004)', async () => {
    document.documentElement.classList.add('pad-input');
    const manager = new ChatManager([{ id: 5, name: 'Trade' }]);
    const view = createFullChatView(manager, new GameProtocol(), vi.fn(), document.body, { buttonName: () => button => button });
    const list = document.querySelector<HTMLElement>('.full-chat-messages')!, news = document.querySelector<HTMLElement>('.full-chat .gp-new')!;
    Object.defineProperty(list, 'clientHeight', { value: 100 });
    Object.defineProperty(list, 'scrollHeight', { get: () => Math.max(100, list.childElementCount * 50) });
    const say = (more: object = {}) => manager.handleMessage({ senderName: 'Ann', messageType: 'say', text: 'x', timestamp: 1, ...more });
    const to = (top: number) => { list.scrollTop = top; list.dispatchEvent(new Event('scroll')); };
    const hints = () => document.querySelector('.full-chat .gp-hints')!.textContent;
    view.open();
    say(); say();
    expect(hints()).not.toContain('Scroll');
    say(); say(); say(); say();
    await Promise.resolve();
    expect(hints()).toContain('rstickScroll');
    expect(news.hidden).toBe(true);
    to(0);
    say({ messageType: 'channel', channelId: 5 }); // Somewhere else.
    expect(news.hidden).toBe(true);
    say();
    expect([news.hidden, news.textContent]).toEqual([false, 'New message']);
    to(50);
    expect(news.hidden).toBe(false);
    news.click();
    list.dispatchEvent(new Event('scroll'));
    expect([news.hidden, list.scrollTop + list.clientHeight >= list.scrollHeight]).toEqual([true, true]);
    to(0); say();
    document.querySelector<HTMLElement>('[data-channel-id="5"]')!.click();
    expect(news.hidden).toBe(true);
    view.destroy();
    document.documentElement.classList.remove('pad-input');
  });
});
