// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest';
import { ChatManager } from '../lib/chat/ChatManager';
import { createChatPresentation } from '../lib/chat/ChatPresentation';
import { createChatUI } from '../lib/chat/ChatUI';
import { createDrafts } from '../lib/chat/drafts';
import { createFullChatView } from '../lib/chat/FullChatView';
import type { OutputPacket } from '../lib/net/common/OutputPacket';
import { GameProtocol } from '../lib/net/7.6/GameProtocol';

afterEach(() => document.body.replaceChildren());

const DRAFT = 'half a sen';
type Send = (packet: OutputPacket) => void;
/** Every chat that sends with Enter. Those that keep a text for each tab open with the old one. */
const chats: [string, (send: Send) => HTMLInputElement][] = [
  ['the quick chat', send => {
    const chatManager = new ChatManager(), drafts = createDrafts();
    chatManager.openPrivateChannel('Sam', true);
    drafts.set(chatManager.activeChannel, DRAFT);
    createChatPresentation({ chatManager, drafts, protocol: new GameProtocol(), sendPacket: send }).openQuick(true);
    return document.querySelector<HTMLInputElement>('.quick-chat input')!;
  }],
  ['the large chat', send => {
    const manager = new ChatManager(), drafts = createDrafts();
    manager.openPrivateChannel('Sam', true);
    drafts.set(manager.activeChannel, DRAFT);
    createFullChatView(manager, new GameProtocol(), send, document.body, { drafts }).open();
    return document.querySelector<HTMLInputElement>('.full-chat-input-row input')!;
  }],
  ['the plain chat', send => {
    const ui = createChatUI(new ChatManager(), new GameProtocol(), send);
    document.body.append(ui.el);
    const input = ui.el.querySelector('input')!;
    input.value = DRAFT;
    return input;
  }],
];

it.each(chats)('%s does not send an old draft while Enter is still held from choosing something else', (_, open) => {
  const send = vi.fn(), input = open(send);
  expect(input.value).toBe(DRAFT);
  const enter = (repeat: boolean) => input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', repeat, bubbles: true }));
  enter(true);
  enter(true);
  expect(send).not.toHaveBeenCalled();
  expect(input.value).toBe(DRAFT);
  enter(false);
  expect(send).toHaveBeenCalledOnce();
});
