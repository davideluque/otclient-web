// @vitest-environment happy-dom

import { afterEach, expect, it, vi } from 'vitest';
import { ChatManager, NPC_CHANNEL_ID, SERVER_LOG_CHANNEL_ID } from '../lib/chat/ChatManager';
import { messageActions } from '../lib/chat/messageMenu';
import { createChatPresentation } from '../lib/chat/ChatPresentation';
import { ignorePlayer, ignoredPlayers, isIgnored, saveDeviceSetting } from '../lib/deviceSettings';
import type { ChatMessage } from '../lib/net/common/types';
import { resolveProtocolProfile } from '../lib/net/createProtocol';
import { createVipList } from '../lib/vipList';

const position = { x: 1, y: 2, z: 7 };
const line = (extra: Partial<ChatMessage> = {}): ChatMessage =>
  ({ senderName: 'Ada', level: 23, messageType: 'say', text: 'Ready?', timestamp: Date.now(), ...extra });
const copy = ['Copy name', 'Copy message'];
const labels = (msg: ChatMessage) => messageActions(new ChatManager(), msg, {}, vi.fn()).map(action => action.label);

afterEach(() => {
  vi.unstubAllGlobals();
  for (const name of ignoredPlayers()) ignorePlayer(name, false);
  saveDeviceSetting('chatLevels', true);
  localStorage.clear();
  document.body.replaceChildren();
});

it('offers only actions that still apply to this player, in order', () => {
  const manager = new ChatManager(), write = vi.fn(), add = vi.fn();
  const people: { name: string }[] = [];
  const menu = () => messageActions(manager, line(), { vip: { people: () => people, add } }, write);
  const actions = menu();
  expect(actions.map(action => action.label)).toEqual(['Message to Ada', 'Add to VIP list', 'Ignore Ada', ...copy]);
  actions[0].onSelect();
  expect(manager.activeChannel?.privateWith).toBe('Ada');
  expect(write).toHaveBeenCalledOnce();
  manager.setActiveChannel(0);
  actions[1].onSelect();
  expect(add).toHaveBeenCalledWith('Ada');
  people.push({ name: 'ADA' });
  actions[2].onSelect();
  expect(menu().map(action => action.label)).toEqual(['Stop ignoring Ada', ...copy]);
  menu()[0].onSelect();
  expect(isIgnored('ada')).toBe(false);
  expect(menu().map(action => action.label)).toEqual(['Ignore Ada', ...copy]);
});

it('only copies own, NPC, monster and server lines', () => {
  expect(labels(line({ own: true }))).toEqual(copy);
  expect(labels(line({ messageType: 'privateTo' }))).toEqual(copy);
  expect(labels(line({ fromNpc: true }))).toEqual(copy);
  expect(labels(line({ messageType: 'monsterSay' }))).toEqual(copy);
  expect(labels(line({ system: true, senderName: 'Server' }))).toEqual(['Copy message']);
  expect(labels(line({ senderName: '' }))).toEqual(['Copy message']);
});

it('copies the visible words, including only a shown level and no time or NPC markup', async () => {
  const writeText = vi.fn();
  vi.stubGlobal('navigator', { clipboard: { writeText } });
  const actions = (msg: ChatMessage) => messageActions(new ChatManager(), msg, {}, vi.fn());
  for (const action of actions(line({ own: true }))) await action.onSelect();
  saveDeviceSetting('chatLevels', false);
  await actions(line()).at(-1)!.onSelect();
  await actions(line({ fromNpc: true, text: 'Say {trade}.' })).at(-1)!.onSelect();
  await actions(line({ system: true })).at(-1)!.onSelect();
  expect(writeText.mock.calls.flat()).toEqual(['Ada', 'Ada [23]: Ready?', 'Ada: Ready?', 'Ada: Say trade.', 'Ready?']);
});

it('reports a missing clipboard and a refused write once each', async () => {
  const tell = vi.fn();
  const actions = messageActions(new ChatManager(), line({ own: true }), { tell }, vi.fn());
  vi.stubGlobal('navigator', {});
  await actions[0].onSelect();
  vi.stubGlobal('navigator', { clipboard: { writeText: vi.fn().mockRejectedValue(Error('denied')) } });
  await actions[1].onSelect();
  expect(tell.mock.calls.flat()).toEqual(['Could not copy to the clipboard.', 'Could not copy to the clipboard.']);
});

it('drops speech before history, preview, bubbles, unread counts, private tabs and listeners, until restored from VIP', () => {
  const manager = new ChatManager([{ id: 5, name: 'Trade' }]), heard = vi.fn();
  manager.subscribe(heard);
  manager.setActiveChannel(SERVER_LOG_CHANNEL_ID);
  ignorePlayer('aDA', true);
  expect(JSON.parse(localStorage.getItem('otclient.settings.device.ignoredPlayers')!)).toEqual(['aDA']);
  const messages = [
    line({ position }), line({ position, messageType: 'whisper' }), line({ position, messageType: 'yell' }),
    line({ messageType: 'channel', channelId: 5 }), line({ messageType: 'privateFrom' }),
    line({ messageType: 'channelRed', channelId: 6 }), line({ messageType: 'privateRed' }),
  ];
  for (const msg of messages) manager.handleMessage(msg);
  expect(manager.channelList).toHaveLength(3);
  for (const tab of manager.channelList) {
    expect(tab.messages).toEqual([]);
    expect(tab.unread).toBe(0);
  }
  expect(manager.unreadCount).toBe(0);
  expect(manager.latest).toBeUndefined();
  expect(manager.speechBubbles).toEqual([]);
  expect(heard).not.toHaveBeenCalled();

  const vip = createVipList({ onAdd: vi.fn(), onRemove: vi.fn() });
  vip.open();
  expect(vip.el.textContent).toContain('Ignored players');
  ignorePlayer('Ben', true);
  expect(vip.el.textContent).toContain('Ben');
  ignorePlayer('ben', false);
  vip.el.querySelector<HTMLButtonElement>('[aria-label="Stop ignoring aDA"]')!.click();
  expect(vip.el.textContent).not.toContain('Ignored players');
  expect(ignoredPlayers()).toEqual([]);
  for (const msg of messages) manager.handleMessage(msg);
  expect(heard).toHaveBeenCalledTimes(messages.length);
  expect(manager.speechBubbles).toHaveLength(3);
  expect(manager.findPrivateChannel('ADA')?.unread).toBe(2);
  expect(manager.getChannel(5)?.unread).toBe(1);
  expect(manager.unreadCount).toBe(messages.length);
  vip.destroy();
});

it('keeps names in memory when storage fails, and never silences NPCs, monsters, the server or oneself', () => {
  vi.stubGlobal('localStorage', { setItem() { throw Error('full'); } });
  ignorePlayer('Ada', true);
  ignorePlayer('ADA', true);
  expect(ignoredPlayers()).toHaveLength(1);
  const manager = new ChatManager(), heard = vi.fn();
  manager.subscribe(heard);
  manager.handleMessage(line());
  manager.handleMessage(line({ position, fromNpc: true }));
  manager.handleMessage(line({ position, messageType: 'monsterYell', onMapOnly: true }));
  manager.handleMessage(line({ own: true, messageType: 'channel', channelId: 5 }));
  manager.handleMessage(line({ system: true }));
  expect(manager.getChannel(NPC_CHANNEL_ID)?.messages).toHaveLength(1);
  expect(manager.speechBubbles).toHaveLength(2);
  expect(heard).toHaveBeenCalledTimes(4);
});

it('keeps the selected line on Back and opens a private tab from that line, even after another arrives', () => {
  const chatManager = new ChatManager();
  const chat = createChatPresentation({ chatManager, protocol: resolveProtocolProfile('860').createGameProtocol(), sendPacket: vi.fn() });
  chatManager.handleMessage(line());
  chat.openFull();
  const view = chat.fullView.el, row = view.querySelector<HTMLElement>('.msg')!;
  const triangle = () => view.dispatchEvent(new CustomEvent('pad-input', { detail: { input: 'triangle' } }));
  row.focus();
  triangle();
  expect(document.activeElement?.textContent).toBe('Message to Ada');
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
  expect(document.querySelector('.action-sheet')).toBeNull();
  expect(document.activeElement).toBe(row);
  expect(chat.mode).toBe('full');
  triangle();
  chatManager.handleMessage(line({ senderName: 'Ben' }));
  document.querySelector<HTMLButtonElement>('.action-sheet button')!.click();
  expect(chatManager.activeChannel?.privateWith).toBe('Ada');
  expect(chat.fullView.writing).toBe(true);
  chat.destroy();
});
