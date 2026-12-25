// @vitest-environment happy-dom

import { afterEach, describe, expect, it, vi } from 'vitest';
import { bindChat } from '../lib/jamera/chatBinding';
import { GameProtocol } from '../lib/net/7.6/GameProtocol';
import { registerWireSkips } from '../lib/net/7.6/wireSkips';
import { PacketDispatcher } from '../lib/net/common/PacketDispatcher';
import { InputPacket } from '../lib/net/common/InputPacket';
import { OutputPacket } from '../lib/net/common/OutputPacket';
import type { GameClient } from '../lib/net/common/GameClient';
import { TextMessageClass } from '../lib/net/7.6/chatProtocol';

function makeClient() {
  const protocol = new GameProtocol();
  const dispatcher = new PacketDispatcher();
  const sent: Uint8Array[] = [];
  const client = {
    getProtocol: () => protocol,
    getDispatcher: () => dispatcher,
    send: (p: OutputPacket) => sent.push(p.toUint8Array()),
  } as unknown as GameClient;
  return { client, dispatcher, sent };
}

afterEach(() => document.body.replaceChildren());

function textMessage(dispatcher: PacketDispatcher, wireClass: number, text: string): void {
  const out = new OutputPacket();
  out.addU8(0xb4);
  out.addU8(wireClass);
  out.addString(text);
  dispatcher.dispatch(new InputPacket(out.toArrayBuffer()));
}

function npcSays(dispatcher: PacketDispatcher, text: string): void {
  const out = new OutputPacket();
  out.addU8(0xaa);
  out.addString('Sam');
  out.addU8(0x01); // Say
  out.addU16(100); out.addU16(200); out.addU8(7);
  out.addString(text);
  dispatcher.dispatch(new InputPacket(out.toArrayBuffer()));
}

const glanceText = (): string => document.querySelector('.chat-glance-stack')!.textContent ?? '';
const noticeText = (): string => document.querySelector('.game-message-overlay')!.textContent ?? '';

describe('bindChat', () => {
  it('renders an incoming say (0xAA) in the glance overlay', () => {
    const { client, dispatcher } = makeClient();
    bindChat(client);

    const out = new OutputPacket();
    out.addU8(0xaa);
    out.addString('Trinity');
    out.addU8(0x01); // Say
    out.addU16(100); out.addU16(200); out.addU8(7);
    out.addString('hello jamera');
    dispatcher.dispatch(new InputPacket(out.toArrayBuffer()));

    const glance = document.querySelector('.chat-glance-stack')!;
    expect(glance.textContent).toContain('Trinity');
    expect(glance.textContent).toContain('hello jamera');
  });

  it.each([
    ['StatusWarning', TextMessageClass.StatusWarning, 'notice'],
    ['EventAdvance', TextMessageClass.EventAdvance, 'notice'],
    ['EventDefault', TextMessageClass.EventDefault, 'left'],
    ['StatusDefault', TextMessageClass.StatusDefault, 'left'],
    ['InfoDescription', TextMessageClass.InfoDescription, 'left'],
    ['StatusSmall', TextMessageClass.StatusSmall, 'notice'],
    ['StatusConsoleYellow', TextMessageClass.StatusConsoleYellow, 'left'],
    ['StatusConsoleLightBlue', TextMessageClass.StatusConsoleLightBlue, 'left'],
    ['StatusConsoleOrange', TextMessageClass.StatusConsoleOrange, 'left'],
    ['StatusConsoleBlue', TextMessageClass.StatusConsoleBlue, 'left'],
    ['StatusConsoleRed', TextMessageClass.StatusConsoleRed, 'left'],
    // jamera's Lua MESSAGE_STATUS_CONSOLE_BLUE (26) is outside the 7.6 range.
    ['unknown 0x1a', 0x1a, 'left'],
  ] as const)('shows a %s server text in exactly one place (#702)', (_name, wireClass, place) => {
    const { client, dispatcher } = makeClient();
    const binding = bindChat(client);
    textMessage(dispatcher, wireClass, 'The line.');

    expect(glanceText().includes('The line.')).toBe(place === 'left');
    expect(noticeText().includes('The line.')).toBe(place === 'notice');
    binding.destroy();
  });

  it('keeps every server line in the chat, a repeated refusal once', () => {
    const { client, dispatcher } = makeClient();
    const binding = bindChat(client);

    textMessage(dispatcher, TextMessageClass.InfoDescription, 'You see a sign.');
    for (let i = 0; i < 3; i++) textMessage(dispatcher, TextMessageClass.StatusSmall, 'Sorry, not possible.');
    textMessage(dispatcher, TextMessageClass.StatusConsoleOrange, 'Welcome to Jamera!');

    const texts = binding.manager.getChannel(0)!.messages.map((m) => m.text);
    expect(texts).toEqual(['You see a sign.', 'Sorry, not possible.', 'Welcome to Jamera!']);
    expect(noticeText()).toContain('Sorry, not possible.');
    binding.presentation.openQuick();
    expect(document.querySelector('.quick-chat-messages')!.textContent).toContain('You see a sign.');
    binding.destroy();
  });

  it('keeps damage lines out of the fight: history only, and the attack is still reported', () => {
    const { client, dispatcher } = makeClient();
    const onHitBy = vi.fn();
    const binding = bindChat(client, document.body, { onHitBy });
    const lines = ['A troll loses 8 hitpoints due to your attack.', 'You lose 1 hitpoint due to an attack by a snake.',
      'You lose 5 mana blocking an attack by a troll.', 'You lose 3 hitpoints.'];
    for (const line of lines) textMessage(dispatcher, TextMessageClass.EventDefault, line);

    expect(binding.manager.getChannel(0)!.messages.map((m) => m.text)).toEqual(lines);
    expect(noticeText()).toBe('');
    expect(glanceText()).not.toContain('hitpoint');
    expect(onHitBy.mock.calls).toEqual([['a snake']]);
    textMessage(dispatcher, TextMessageClass.EventDefault, 'You are poisoned.');
    expect(noticeText()).toBe('');
    expect(glanceText()).toContain('You are poisoned.');
    binding.destroy();
  });

  it('shows a long line in the chat only, but important news and a sign where they can be read', () => {
    const { client, dispatcher } = makeClient();
    const binding = bindChat(client);
    const long = 'The server will be saved in five minutes, please find a safe place to stand.';
    textMessage(dispatcher, TextMessageClass.StatusDefault, long);
    expect(noticeText()).toBe('');
    expect(glanceText()).toContain(long);
    textMessage(dispatcher, TextMessageClass.StatusWarning, long + ' Now.');
    expect(noticeText()).toBe(long + ' Now.');
    expect(glanceText()).not.toContain('Now.');
    textMessage(dispatcher, TextMessageClass.InfoDescription, 'You see a sign.\nYou read: North to the harbour.');
    expect(noticeText()).toContain('North to the harbour.');
    expect(glanceText()).not.toContain('North to the harbour.');
    binding.destroy();
  });

  it('does not let server lines push what people said out of the preview', () => {
    const { client, dispatcher } = makeClient();
    const binding = bindChat(client);

    npcSays(dispatcher, 'Hello, traveller.');
    for (let i = 0; i < 5; i++) textMessage(dispatcher, TextMessageClass.InfoDescription, 'Loot ' + i);
    textMessage(dispatcher, TextMessageClass.StatusSmall, 'Sorry, not possible.');
    textMessage(dispatcher, TextMessageClass.EventAdvance, 'You advanced in fishing.');
    textMessage(dispatcher, TextMessageClass.StatusWarning, 'Server is saving.');

    expect(glanceText()).toContain('Hello, traveller.');
    expect(glanceText()).toContain('Loot 4');
    expect(document.querySelectorAll('.chat-glance-msg')).toHaveLength(2);
    binding.destroy();
  });

  it('does not count short notices as unread', () => {
    const { client, dispatcher } = makeClient();
    const binding = bindChat(client);

    textMessage(dispatcher, TextMessageClass.StatusSmall, 'Sorry, not possible.');
    expect(binding.manager.unreadCount).toBe(0);
    textMessage(dispatcher, TextMessageClass.StatusConsoleBlue, 'Task updated.');
    expect(binding.manager.unreadCount).toBe(1);
    binding.destroy();
  });

  it('still hands refused moves to the walking code', () => {
    const { client, dispatcher } = makeClient();
    const onSmallStatus = vi.fn();
    bindChat(client, document.body, { onSmallStatus });

    textMessage(dispatcher, TextMessageClass.StatusSmall, 'There is not enough room.');
    expect(onSmallStatus).toHaveBeenCalledWith('There is not enough room.');
    expect(glanceText()).not.toContain('There is not enough room.');
  });

  it('keeps messages for channels opened by the server', () => {
    const { client, dispatcher } = makeClient();
    registerWireSkips(dispatcher, client.getProtocol());
    const binding = bindChat(client);

    const out = new OutputPacket();
    out.addU8(0xac);
    out.addU16(4);
    out.addString('Server Events');
    out.addU8(0xaa);
    out.addString('Jamera');
    out.addU8(0x05);
    out.addU16(4);
    out.addString('Server restart in five minutes');
    dispatcher.dispatch(new InputPacket(out.toArrayBuffer()));

    expect(binding.manager.getChannel(4)?.messages[0].text).toBe('Server restart in five minutes');
    binding.presentation.openQuick();
    const serverEventsTab = [...document.querySelectorAll('.quick-chat-tabs button')]
      .find((button) => button.textContent === 'Server Events') as HTMLButtonElement | undefined;
    expect(serverEventsTab).toBeDefined();

    serverEventsTab!.click();
    expect(document.querySelector('.quick-chat-messages')!.textContent).toContain('Server restart in five minutes');
    binding.destroy();
  });

  it('fires onDeathMessage for a class 0x13 "You are dead." and shows it as a notice only', () => {
    const { client, dispatcher } = makeClient();
    const onDeathMessage = vi.fn();
    bindChat(client, document.body, { onDeathMessage });

    const out = new OutputPacket();
    out.addU8(0xb4);
    out.addU8(0x13);
    out.addString('You are dead.');
    dispatcher.dispatch(new InputPacket(out.toArrayBuffer()));

    expect(onDeathMessage).toHaveBeenCalledTimes(1);
    expect(noticeText()).toContain('You are dead.');
    expect(glanceText()).not.toContain('You are dead.');
  });

  it('does not fire onDeathMessage for class 0x13 with different text', () => {
    const { client, dispatcher } = makeClient();
    const onDeathMessage = vi.fn();
    bindChat(client, document.body, { onDeathMessage });

    const out = new OutputPacket();
    out.addU8(0xb4);
    out.addU8(0x13);
    out.addString('You advanced in sword fighting.');
    dispatcher.dispatch(new InputPacket(out.toArrayBuffer()));

    expect(onDeathMessage).not.toHaveBeenCalled();
    expect(noticeText()).toContain('You advanced in sword fighting.');
  });

  it('does not fire onDeathMessage for the same text in a different class', () => {
    const { client, dispatcher } = makeClient();
    const onDeathMessage = vi.fn();
    bindChat(client, document.body, { onDeathMessage });

    const out = new OutputPacket();
    out.addU8(0xb4);
    out.addU8(0x11);
    out.addString('You are dead.');
    dispatcher.dispatch(new InputPacket(out.toArrayBuffer()));

    expect(onDeathMessage).not.toHaveBeenCalled();
  });

  it('sends typed messages through the client from quick chat', () => {
    const { client, sent } = makeClient();
    const binding = bindChat(client);
    sent.length = 0; // the login tabs' channel joins
    binding.presentation.openQuick();

    const input = document.querySelector('.quick-chat-input-row input') as HTMLInputElement;
    input.value = 'hi everyone';
    (document.querySelector('.quick-chat-input-row button') as HTMLButtonElement).click();

    expect(sent).toHaveLength(1);
    expect(sent[0][0]).toBe(0x96);
    binding.destroy();
  });

  it('swallows send failures instead of crashing the UI handler', () => {
    const { client } = makeClient();
    (client as { send: (p: OutputPacket) => void }).send = () => { throw new Error('not in_game'); };
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const binding = bindChat(client);
    binding.presentation.openQuick();

    const input = document.querySelector('.quick-chat-input-row input') as HTMLInputElement;
    input.value = 'hi';
    expect(() => (document.querySelector('.quick-chat-input-row button') as HTMLButtonElement).click()).not.toThrow();
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
    binding.destroy();
  });

  it('close button in quick chat returns to glance mode', () => {
    const { client } = makeClient();
    const binding = bindChat(client);
    binding.presentation.openQuick();
    expect(binding.presentation.mode).toBe('quick');

    (document.querySelector('.quick-chat-head-actions button[aria-label="Close chat"]') as HTMLButtonElement).click();
    expect(binding.presentation.mode).toBe('glance');
    expect(document.querySelector('.quick-chat.open')).toBeNull();
    binding.destroy();
  });

  it('destroy removes all chat UI', () => {
    const { client } = makeClient();
    const binding = bindChat(client);
    binding.presentation.openQuick();
    expect(document.querySelector('.quick-chat')).not.toBeNull();

    binding.destroy();
    expect(document.querySelector('.quick-chat')).toBeNull();
    expect(document.querySelector('.chat-open-btn')).toBeNull();
    expect(document.body.querySelectorAll('button').length).toBe(0);
  });
});

describe('quick-chat spell buttons (#846)', () => {
  it('cast through the host, so a hotkey\'s checks (secure mode, cooldown) apply to them too', () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener() {}, removeEventListener() {} }));
    Object.defineProperty(window, 'visualViewport', { configurable: true,
      value: { offsetTop: 0, offsetLeft: 0, width: window.innerWidth, height: window.innerHeight - 200, addEventListener() {}, removeEventListener() {} } });
    const { client, sent } = makeClient();
    const castSpell = vi.fn(() => false);
    const chat = bindChat(client, document.body, { castSpell });
    document.querySelector<HTMLInputElement>('.quick-chat-bar input, .quick-chat input')!.dispatchEvent(new Event('focus'));
    const buttons = [...document.querySelectorAll<HTMLButtonElement>('.quick-chat-emergency button')];
    expect(buttons.length).toBeGreaterThan(0);
    sent.length = 0;
    buttons[0].click();
    expect(castSpell).toHaveBeenCalledTimes(1);
    expect(sent).toHaveLength(0);
    chat.destroy();
    vi.unstubAllGlobals();
    Reflect.deleteProperty(window, 'visualViewport');
  });
});
