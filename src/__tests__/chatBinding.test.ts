// @vitest-environment happy-dom

import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_CHANNEL_ID, NPC_CHANNEL_ID, SERVER_LOG_CHANNEL_ID } from '../lib/chat/ChatManager';
import { createDrafts } from '../lib/chat/drafts';
import { keepChatInView } from '../lib/chat/GlanceChatOverlay';
import { bindChat } from '../lib/jamera/chatBinding';
import { submitChatInput } from '../lib/chat/ChatUI';
import { resolveProtocolProfile } from '../lib/net/createProtocol';
import { GameProtocol } from '../lib/net/7.6/GameProtocol';
import { registerWireSkips } from '../lib/net/7.6/wireSkips';
import { PacketDispatcher } from '../lib/net/common/PacketDispatcher';
import { InputPacket } from '../lib/net/common/InputPacket';
import { OutputPacket } from '../lib/net/common/OutputPacket';
import type { GameClient } from '../lib/net/common/GameClient';
import { TextMessageClass } from '../lib/net/7.6/chatProtocol';

afterEach(() => keepChatInView(true));

function makeClient(protocol = new GameProtocol()) {
  const dispatcher = new PacketDispatcher();
  const sent: Uint8Array[] = [];
  const client = {
    getProtocol: () => protocol,
    getState: () => 'in_game',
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

function npcSays(dispatcher: PacketDispatcher, text: string, name = 'Sam'): void {
  const out = new OutputPacket();
  out.addU8(0xaa);
  out.addString(name);
  out.addU8(0x01); // Say
  out.addU16(100); out.addU16(200); out.addU8(7);
  out.addString(text);
  dispatcher.dispatch(new InputPacket(out.toArrayBuffer()));
}

const glanceText = (): string => document.querySelector('.chat-glance-stack')!.textContent ?? '';
const noticeText = (): string => document.querySelector('.game-message-overlay')!.textContent ?? '';

it('shows nothing of a look the game asked for itself (#966)', () => {
  const { client, dispatcher } = makeClient();
  const onLook = vi.fn((text: string) => text.startsWith('You see yourself'));
  const { manager } = bindChat(client, document.body, { onLook });
  textMessage(dispatcher, TextMessageClass.InfoDescription, 'You see yourself. You are a knight.');
  textMessage(dispatcher, TextMessageClass.InfoDescription, 'Loot of a rat: nothing.');
  expect(onLook).toHaveBeenCalledTimes(1);
  expect(noticeText()).not.toContain('yourself');
  textMessage(dispatcher, TextMessageClass.InfoDescription, 'You see a sign.');
  expect(manager.getChannel(SERVER_LOG_CHANNEL_ID)?.messages.map(m => m.text)).toEqual(['Loot of a rat: nothing.', 'You see a sign.']);
});

it('keeps its tabs and lines over a lost connection, and joins its channels again (#1221)', () => {
  const first = makeClient(), old = bindChat(first.client);
  const open = new OutputPacket(); open.addU8(0xac); open.addU16(77); open.addString('Guild hall');
  first.dispatcher.dispatch(new InputPacket(open.toArrayBuffer()));
  npcSays(first.dispatcher, 'Hello again.');
  old.manager.openPrivateChannel('Neo');
  old.manager.setActiveChannel(77);
  const heard = vi.fn(), tabs = old.manager.channelList.map(channel => channel.name);
  old.manager.subscribe(heard);
  old.destroy();
  const next = makeClient(), binding = bindChat(next.client, document.body, { before: old.manager });
  expect(binding.manager.channelList.map(channel => channel.name)).toEqual(tabs);
  expect(binding.manager.activeChannelId).toBe(77);
  const joins = next.sent.filter(packet => packet[0] === 0x98).map(packet => packet[1]);
  expect(joins).toContain(77);
  expect(new Set(joins).size).toBe(joins.length);
  npcSays(next.dispatcher, 'You again?');
  expect(binding.manager.getChannel(DEFAULT_CHANNEL_ID)?.messages.map(m => m.text)).toEqual(['Hello again.', 'You again?']);
  expect(heard).not.toHaveBeenCalled(); // Whoever listened belongs to the last session.
});

it.each([[true, false], [false, true]])('a kept channel without an answer: the server leaves channels on connect %s, its tab stays %s', (leaves, stays) => {
  vi.useFakeTimers();
  const protocol = new GameProtocol();
  Object.assign(protocol.chat, { leavesChannelsOnConnect: leaves });
  const old = bindChat(makeClient().client);
  old.manager.addChannel(77, 'Guild hall');
  old.manager.addChannel(78, 'My channel');
  old.destroy();
  const next = makeClient(protocol), { manager } = bindChat(next.client, document.body, { before: old.manager });
  const open = new OutputPacket(); open.addU8(0xac); open.addU16(77); open.addString('Guild hall');
  next.dispatcher.dispatch(new InputPacket(open.toArrayBuffer()));
  vi.advanceTimersByTime(10_000);
  expect(manager.getChannel(77)).toBeDefined();
  expect(manager.getChannel(78) !== undefined).toBe(stays);
  vi.useRealTimers();
});

describe('a tab for each kind of message, as in Tibia (#951)', () => {
  function setup() {
    const { client, dispatcher, sent } = makeClient();
    let near = true;
    const binding = bindChat(client, document.body, { isNpc: name => name === 'Sam', isSelf: name => name === 'Trinity', npcsNear: () => near ? ['Sam'] : [] });
    const lines = (id: number) => binding.manager.getChannel(id)?.messages.map(m => m.text);
    return { binding, dispatcher, sent, lines, says: (name: string, text: string) => npcSays(dispatcher, text, name), walkAway: () => { near = false; } };
  }

  it('opens the conversation of the tapped line, including a private tab closed since it came', () => {
    const t = setup(), { manager, presentation } = t.binding;
    const click = (selector: string) => document.querySelector<HTMLElement>(selector)!.click();
    const close = () => presentation.setMode('glance');
    const field = document.querySelector<HTMLInputElement>('.quick-chat input')!;
    t.says('Ann', 'here');
    manager.handleMessage({ senderName: 'Bob', messageType: 'privateFrom', text: 'where?', timestamp: Date.now() });
    manager.removeChannel(manager.channelList.find(tab => tab.privateWith === 'Bob')!.id);
    click('.chat-glance-msg.private .sender');
    expect(document.activeElement).toBe(field);
    expect(manager.activeChannel?.privateWith).toBe('Bob');
    field.value = 'in the';
    field.dispatchEvent(new Event('input'));
    close();
    textMessage(t.dispatcher, TextMessageClass.EventDefault, 'You are poisoned.');
    click('.chat-glance-msg.system');
    expect(manager.activeChannelId).toBe(SERVER_LOG_CHANNEL_ID);
    expect(field.value).toBe('');
    close();
    click('.chat-glance-msg:last-child');
    expect(manager.activeChannelId).toBe(DEFAULT_CHANNEL_ID);
    close();
    click('.chat-glance-msg.private');
    expect(field.value).toBe('in the');
    t.binding.destroy();
  });

  it.each(['quick', 'full'])('keeps the draft in %s chat when the NPC walks away, even where NPCs hear public speech', size => {
    const t = setup(), { manager, presentation } = t.binding;
    t.says('Trinity', 'hi');
    manager.removeChannel(NPC_CHANNEL_ID);
    document.querySelector<HTMLElement>('.chat-glance-msg')!.click();
    expect(manager.activeChannelId).toBe(NPC_CHANNEL_ID);
    if (size === 'full') presentation.openFull();
    const field = document.querySelector<HTMLInputElement>(`.${size}-chat-input-row input`)!;
    field.value = 'balance';
    field.dispatchEvent(new Event('input'));
    t.walkAway();
    t.sent.length = 0;
    field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    expect(t.sent).toEqual([]);
    expect(noticeText()).toBe('No NPC is close enough.');
    expect(field.value).toBe('balance');
    t.binding.destroy();
  });

  it('sorts players, NPCs and the server, and still shows all of them at the bottom left', () => {
    const t = setup();
    expect(t.binding.manager.channelList.map(c => c.name)).toEqual(['Default', 'Server Log']);
    t.says('Ann', 'anyone hunting?');
    t.says('Trinity', 'hi');
    t.says('Sam', 'Hello, Trinity!');
    textMessage(t.dispatcher, TextMessageClass.EventDefault, 'You lose 20 hitpoints due to an attack by a cyclops.');
    textMessage(t.dispatcher, TextMessageClass.EventDefault, 'You are poisoned.');
    expect(t.binding.manager.channelList.map(c => c.name)).toEqual(['Default', 'Server Log', 'NPCs']);
    expect(t.lines(DEFAULT_CHANNEL_ID)).toEqual(['anyone hunting?', 'hi']);
    expect(t.lines(NPC_CHANNEL_ID)).toEqual(['hi', 'Hello, Trinity!']);
    expect(t.lines(SERVER_LOG_CHANNEL_ID)).toEqual(['You lose 20 hitpoints due to an attack by a cyclops.', 'You are poisoned.']);
    for (const text of ['hi', 'Hello, Trinity!', 'You are poisoned.']) expect(glanceText()).toContain(text);
    expect(glanceText().match(/Trinity: ?hi/g)).toHaveLength(1);
    // With the Server Log open the game still shows what people say.
    t.binding.manager.setActiveChannel(SERVER_LOG_CHANNEL_ID);
    t.says('Ann', 'at the bridge');
    expect(glanceText()).toContain('at the bridge');
    t.binding.destroy();
  });

  it('keeps the order in which lines came, also within one moment', () => {
    keepChatInView(false);
    vi.useFakeTimers();
    const t = setup();
    for (const [name, text] of [['Ann', 'one'], ['Ann', 'two'], ['Ann', 'three'], ['Trinity', 'hi'], ['Sam', 'Hello!']]) t.says(name, text);
    textMessage(t.dispatcher, TextMessageClass.EventDefault, 'You are poisoned.');
    const rows = () => [...document.querySelectorAll('.chat-glance-stack .text')].map(el => el.textContent).reverse();
    expect(rows()).toEqual(['hi', 'Hello!', 'You are poisoned.']);
    keepChatInView(true);
    t.says('Ann', 'four');
    expect(rows()).toEqual(['three', 'hi', 'Hello!', 'You are poisoned.', 'four']);
    document.documentElement.className = '';
    t.binding.destroy();
    vi.useRealTimers();
  });

  it('does not count own words as unread, and keeps what is said to an NPC alone', () => {
    keepChatInView(false);
    const t = setup();
    t.says('Sam', 'Hello!');
    t.binding.manager.setActiveChannel(NPC_CHANNEL_ID);
    t.says('Trinity', 'trade');
    expect(t.binding.manager.getChannel(DEFAULT_CHANNEL_ID)?.unread).toBe(0);
    t.says('Ann', 'hey');
    expect(t.binding.manager.getChannel(DEFAULT_CHANNEL_ID)?.unread).toBe(1);
    t.binding.manager.setQuietSpeakers(['Sam', 'Trinity']); // Their window shows it.
    t.binding.manager.recordOwnToNpc('balance');
    expect(glanceText()).not.toContain('balance');
    t.binding.manager.setQuietSpeakers(null);
    t.binding.manager.recordOwnToNpc('bye');
    t.says('Sam', 'Good bye.');
    expect(t.lines(NPC_CHANNEL_ID)).toEqual(['Hello!', 'trade', 'balance', 'bye', 'Good bye.']);
    t.binding.manager.setActiveChannel(DEFAULT_CHANNEL_ID);
    const rows = [...document.querySelectorAll('.chat-glance-stack .text')].map(el => el.textContent).reverse();
    expect(rows).toEqual(['hey', 'bye', 'Good bye.']); // Each goodbye once.
    t.binding.destroy();
  });

  it('knows an NPC by an answer to this player alone, also when it is out of view (8.60, Canary)', () => {
    for (const version of ['860', '860-canary']) {
      const protocol = resolveProtocolProfile(version).createGameProtocol(), dispatcher = new PacketDispatcher();
      const client = { getProtocol: () => protocol, getDispatcher: () => dispatcher, send: () => true } as unknown as GameClient;
      const binding = bindChat(client, document.body, { isNpc: () => false });
      const out = new OutputPacket();
      out.addU8(0xaa); out.addU32(0); out.addString('Sam'); out.addU16(0); out.addU8(5);
      out.addU16(100); out.addU16(200); out.addU8(7); out.addString('Your balance is 5 gold.');
      dispatcher.dispatch(new InputPacket(out.toArrayBuffer()));
      expect(binding.manager.getChannel(NPC_CHANNEL_ID)?.messages.map(m => m.text)).toEqual(['Your balance is 5 gold.']);
      binding.destroy();
    }
  });

  it('has nothing to do with any channel a server can open or close', () => {
    const t = setup();
    for (const id of [0xfff1, 0xfff2, 0xffff]) {
      const open = new OutputPacket(); open.addU8(0xac); open.addU16(id); open.addString('Guild hall');
      t.dispatcher.dispatch(new InputPacket(open.toArrayBuffer()));
      const close = new OutputPacket(); close.addU8(0xb3); close.addU16(id);
      t.dispatcher.dispatch(new InputPacket(close.toArrayBuffer()));
    }
    textMessage(t.dispatcher, TextMessageClass.EventDefault, 'You are poisoned.');
    expect(t.lines(SERVER_LOG_CHANNEL_ID)).toEqual(['You are poisoned.']);
    t.binding.destroy();
  });

  it('keeps own words out of the NPCs tab when no NPC can hear them', () => {
    const t = setup();
    t.walkAway();
    t.says('Trinity', 'hello world');
    expect(t.lines(DEFAULT_CHANNEL_ID)).toEqual(['hello world']);
    expect(t.lines(NPC_CHANNEL_ID)).toBeUndefined();
    t.binding.destroy();
  });

  it('says aloud what is typed in either tab, and leaving the NPCs tab tells the server nothing', () => {
    const t = setup();
    t.says('Sam', 'Hello!');
    for (const id of [SERVER_LOG_CHANNEL_ID, NPC_CHANNEL_ID]) {
      t.sent.length = 0;
      t.binding.manager.setActiveChannel(id);
      submitChatInput(t.binding.manager, new GameProtocol(), p => { t.sent.push(p.toUint8Array()); }, 'bye');
      expect(t.sent.map(p => [...p].slice(0, 2))).toEqual([[0x96, 1]]);
      expect(t.binding.manager.isServerChannel(id)).toBe(false);
    }
    t.binding.manager.removeChannel(NPC_CHANNEL_ID);
    expect(t.binding.manager.activeChannelId).toBe(DEFAULT_CHANNEL_ID);
    t.says('Sam', 'Good bye.');
    expect(t.lines(NPC_CHANNEL_ID)).toEqual(['Good bye.']);
    t.binding.destroy();
  });
});

function holdTab(name: string) {
  const tab = [...document.querySelectorAll('.quick-chat-tabs button')].find(el => el.textContent === name)!;
  const finger = { pointerType: 'touch', pointerId: 1, isPrimary: true, bubbles: true };
  tab.dispatchEvent(new PointerEvent('pointerdown', finger));
  vi.advanceTimersByTime(499);
  expect(document.querySelector('.action-sheet')).toBeNull();
  vi.advanceTimersByTime(50);
  const action = document.querySelector<HTMLButtonElement>('.action-sheet .gp-list button');
  const native = new MouseEvent('contextmenu', { cancelable: true, bubbles: true });
  tab.dispatchEvent(native);
  expect(native.defaultPrevented).toBe(true);
  tab.dispatchEvent(new PointerEvent('pointerup', finger));
  tab.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
  expect(document.querySelector('.action-sheet .gp-list button')).toBe(action);
  return action;
}

describe('holding a small chat tab', () => {
  afterEach(() => { vi.useRealTimers(); });

  it('leaves a server channel once, without first switching to it', () => {
    vi.useFakeTimers();
    const { client, sent } = makeClient(), binding = bindChat(client);
    binding.manager.addChannel(5, 'Trade');
    binding.presentation.openQuick();
    sent.length = 0;
    const close = holdTab('Trade');
    expect(close?.textContent).toBe('Close channel');
    expect(binding.manager.activeChannelId).toBe(DEFAULT_CHANNEL_ID);
    expect(sent).toEqual([]);
    close!.click();
    expect(sent.map(packet => [...packet])).toEqual([[0x99, 5, 0]]);
    expect(binding.manager.getChannel(5)).toBeUndefined();
    binding.destroy();
  });

  it('keeps both permanent tabs and closes a private talk locally', () => {
    vi.useFakeTimers();
    const { client, sent } = makeClient(), binding = bindChat(client);
    const id = binding.manager.openPrivateChannel('Other player', true);
    binding.presentation.openQuick();
    sent.length = 0;
    for (const name of ['Default', 'Server Log']) {
      expect(holdTab(name)).toBeNull();
      expect(binding.manager.activeChannelId).toBe(id);
    }
    const close = holdTab('Other player');
    expect(close?.textContent).toBe('Close channel');
    close!.click();
    expect(binding.manager.getChannel(id)).toBeUndefined();
    expect(binding.manager.activeChannelId).toBe(DEFAULT_CHANNEL_ID);
    expect(binding.presentation.mode).toBe('quick');
    expect(sent).toEqual([]);
    binding.destroy();
  });
});

describe('a talk with an NPC on the 8.60 server (#1093)', () => {
  const CLOSE_TALK = 0x9e;
  function enter(drafts = createDrafts()) {
    const protocol = resolveProtocolProfile('860-canary').createGameProtocol(), dispatcher = new PacketDispatcher();
    const sent: number[][] = [];
    const client = { getProtocol: () => protocol, getDispatcher: () => dispatcher,
      send: (p: OutputPacket) => { sent.push([...p.toUint8Array()]); return true; } } as unknown as GameClient;
    const binding = bindChat(client, document.body, { isNpc: name => name === 'Naji', npcsNear: () => ['Naji'], npcInView: () => true, drafts });
    return {
      binding, sent, manager: binding.manager,
      write: (text: string) => submitChatInput(binding.manager, protocol, p => { client.send(p); }, text),
      answers(text: string) {
        const out = new OutputPacket();
        out.addU8(0xaa); out.addU32(0); out.addString('Naji'); out.addU16(0); out.addU8(5);
        out.addU16(100); out.addU16(200); out.addU8(7); out.addString(text);
        dispatcher.dispatch(new InputPacket(out.toArrayBuffer()));
      },
    };
  }

  it('ends the talk on the server when holding a small chat tab and choosing Close channel', () => {
    vi.useFakeTimers();
    const t = enter();
    try {
      t.write('hi');
      t.answers('Hello!');
      t.binding.presentation.openQuick();
      t.sent.length = 0;
      const close = holdTab('NPCs');
      expect(close?.textContent).toBe('Close channel');
      close!.click();
      expect(t.sent).toEqual([[CLOSE_TALK]]);
      expect(t.manager.talk.partners).toEqual([]);
      expect(t.manager.npcTabClosed).toBe(true);
      expect(t.manager.getChannel(NPC_CHANNEL_ID)).toBeUndefined();
    } finally {
      t.binding.destroy();
      vi.useRealTimers();
    }
  });

  it('ends what the server still holds open, before the first greeting of every game entry', () => {
    // A refresh, a lost connection, a closed browser tab and another device: each one enters the game again.
    for (let entry = 0; entry < 2; entry++) {
      const t = enter();
      t.write('hi');
      const greeting = t.sent.findIndex(p => p[0] === 0x96);
      expect(t.sent.filter(p => p[0] === CLOSE_TALK)).toEqual([[CLOSE_TALK]]);
      expect(t.sent.findIndex(p => p[0] === CLOSE_TALK)).toBeLessThan(greeting);
      t.binding.destroy();
    }
  });

  it('sends the 7.6 server nothing it does not know', () => {
    const { client, sent } = makeClient();
    const binding = bindChat(client, document.body);
    expect(sent.filter(p => p[0] === CLOSE_TALK)).toEqual([]);
    binding.destroy();
  });

  it('comes to the front with the answer, and is over when its tab is closed', () => {
    const t = enter();
    t.write('hi');
    expect(t.manager.activeChannelId).toBe(DEFAULT_CHANNEL_ID);
    t.answers('Hello!');
    expect(t.manager.activeChannelId).toBe(NPC_CHANNEL_ID);
    expect(t.manager.talk.partners).toEqual(['Naji']);
    t.binding.destroy();
  });

  it('puts a late answer in the normal chat when the player closed the tab', () => {
    const t = enter();
    t.write('hi');
    t.answers('Hello!');
    expect([t.binding.lastAnswer('Naji'), t.binding.lastAnswer('Benjamin')]).toEqual(['Hello!', null]);
    t.binding.presentation.openFull();
    document.querySelector<HTMLElement>('[aria-label="Leave NPCs"]')!.click();
    expect(t.binding.lastAnswer('Naji')).toBeNull();
    expect(t.sent.filter(p => p[0] === CLOSE_TALK)).toHaveLength(2);
    t.answers('Good bye.');
    expect(t.manager.getChannel(NPC_CHANNEL_ID)).toBeUndefined();
    expect(t.manager.getChannel(DEFAULT_CHANNEL_ID)!.messages.map(m => m.text)).toContain('Good bye.');
    t.manager.recordOwnToNpc('hi');
    t.answers('Hello!');
    expect(t.manager.getChannel(NPC_CHANNEL_ID)!.messages.map(m => m.text)).toEqual(['hi', 'Hello!']);
    t.binding.destroy();
  });

  it('takes along what was written since the greeting', () => {
    const drafts = createDrafts(), t = enter(drafts), normal = t.manager.activeChannel;
    t.write('hi');
    drafts.set(normal, 'tra');
    t.answers('Hello!');
    expect(t.manager.activeChannelId).toBe(NPC_CHANNEL_ID);
    expect(drafts.get(t.manager.activeChannel)).toBe('tra');
    expect(drafts.get(normal)).toBe('');
    t.binding.destroy();
  });

  it('never takes the tab away from a line that is half written later in the talk', () => {
    const drafts = createDrafts(), t = enter(drafts);
    t.write('hi');
    t.answers('Hello!');
    t.manager.setActiveChannel(DEFAULT_CHANNEL_ID);
    drafts.set(t.manager.activeChannel, 'wait for');
    t.answers('Do you want to trade?');
    expect(t.manager.activeChannelId).toBe(DEFAULT_CHANNEL_ID);
    expect(drafts.get(t.manager.activeChannel)).toBe('wait for');
    t.binding.destroy();
  });

  it('leaves a message to a friend where it is written', () => {
    const drafts = createDrafts(), t = enter(drafts);
    t.write('hi');
    t.manager.setActiveChannel(t.manager.openPrivateChannel('Ann'));
    drafts.set(t.manager.activeChannel, 'psst');
    t.answers('Hello!');
    expect(t.manager.activeChannel?.privateWith).toBe('Ann');
    expect(drafts.get(t.manager.activeChannel)).toBe('psst');
    t.binding.destroy();
  });

  it('stays where the player is after a goodbye', () => {
    const t = enter();
    t.write('hi');
    t.answers('Hello!');
    t.write('bye');
    t.manager.setActiveChannel(DEFAULT_CHANNEL_ID);
    t.answers('Good bye.');
    expect(t.manager.activeChannelId).toBe(DEFAULT_CHANNEL_ID);
    t.binding.destroy();
  });
});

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
    ['StatusDefault', TextMessageClass.StatusDefault, 'notice'],
    ['InfoDescription', TextMessageClass.InfoDescription, 'notice'],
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

    const texts = binding.manager.getChannel(SERVER_LOG_CHANNEL_ID)!.messages.map((m) => m.text);
    expect(texts).toEqual(['You see a sign.', 'Sorry, not possible.', 'Welcome to Jamera!']);
    expect(noticeText()).toContain('Sorry, not possible.');
    binding.manager.setActiveChannel(SERVER_LOG_CHANNEL_ID);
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

    expect(binding.manager.getChannel(SERVER_LOG_CHANNEL_ID)!.messages.map((m) => m.text)).toEqual(lines);
    expect(noticeText()).toBe('');
    expect(glanceText()).not.toContain('hitpoint');
    expect(onHitBy.mock.calls).toEqual([['a snake']]);
    textMessage(dispatcher, TextMessageClass.EventDefault, 'You are poisoned.');
    expect(noticeText()).toBe('');
    expect(glanceText()).toContain('You are poisoned.');
    binding.destroy();
  });

  it('shows long answers, ordinary warnings and signs without duplicating them in the preview', () => {
    const { client, dispatcher } = makeClient();
    const binding = bindChat(client);
    const long = 'The server will be saved in five minutes, please find a safe place to stand.';
    textMessage(dispatcher, TextMessageClass.StatusDefault, long);
    expect(document.querySelector('.game-message-overlay .answer')!.textContent).toBe(long);
    expect(glanceText()).not.toContain(long);
    textMessage(dispatcher, TextMessageClass.StatusWarning, long + ' Now.');
    expect(document.querySelector('.warning.important')!.textContent).toBe(long + ' Now.');
    expect(glanceText()).not.toContain('Now.');
    textMessage(dispatcher, TextMessageClass.InfoDescription, 'You see a sign.\nYou read: North to the harbour.');
    expect(document.querySelector('.look-text')!.textContent).toContain('North to the harbour.');
    expect(binding.manager.getChannel(SERVER_LOG_CHANNEL_ID)!.messages.map(m => m.text)).toContain('You see a sign.\nYou read: North to the harbour.');
    expect(glanceText()).not.toContain('North to the harbour.');
    binding.destroy();
  });

  it('does not let server lines push what people said out of the preview', () => {
    keepChatInView(false);
    const { client, dispatcher } = makeClient();
    const binding = bindChat(client);

    npcSays(dispatcher, 'Hello, traveller.');
    for (let i = 0; i < 5; i++) textMessage(dispatcher, TextMessageClass.InfoDescription, 'Loot ' + i);
    textMessage(dispatcher, TextMessageClass.StatusSmall, 'Sorry, not possible.');
    textMessage(dispatcher, TextMessageClass.EventAdvance, 'You advanced in fishing.');
    textMessage(dispatcher, TextMessageClass.StatusWarning, 'Server is saving.');

    expect(glanceText()).toContain('Hello, traveller.');
    expect(glanceText()).not.toContain('Loot');
    expect(document.querySelector('.game-message-overlay .loot')!.textContent).toBe('Loot 4');
    expect(document.querySelectorAll('.chat-glance-msg')).toHaveLength(1);
    binding.destroy();
  });

  it.each([
    ['760', 0x16, 0x12], ['761', 0x16, 0x12], ['860', 25, 21], ['860-canary', 25, 21],
  ] as const)('keeps loot and restart packets in the log, never the ticks (%s)', (profile, info, warning) => {
    vi.useFakeTimers();
    const protocol = resolveProtocolProfile(profile).createGameProtocol();
    const { client, dispatcher } = makeClient();
    client.getProtocol = () => protocol;
    const binding = bindChat(client);
    try {
      const loot = 'Loot of a rat: 3 gold coins.', first = 'Server restart in five minutes';
      const last = 'The server restarts in 42 seconds. Log out now!';
      textMessage(dispatcher, info, loot);
      expect(document.querySelector('.game-message-overlay .loot')!.textContent).toBe(loot);
      expect(glanceText()).not.toContain(loot);
      textMessage(dispatcher, info, loot);
      textMessage(dispatcher, warning, first);
      const clock = document.querySelector('.restart')!;
      expect(clock.textContent).toContain('5 minutes');
      textMessage(dispatcher, warning, last);
      vi.advanceTimersByTime(2000);
      expect(document.querySelector('.restart')).toBe(clock);
      expect(clock.textContent).toContain('40 seconds');
      expect(binding.manager.getChannel(SERVER_LOG_CHANNEL_ID)!.messages.map(m => m.text)).toEqual([loot, loot, first, last]);
      expect(binding.manager.unreadCount).toBe(0);
    } finally { binding.destroy(); vi.useRealTimers(); }
  });

  it.each(['Server restart soon.', 'The server restarts in 0 minutes.', 'Server restart in 1.5 minutes.',
    'Server restart in 5 minutes cancelled.', 'The server will be saved in five minutes, please find a safe place to stand.',
    'The server restarts in 1 minute and 30 seconds.'])('leaves an unmatched warning alone: %s', text => {
    const { client, dispatcher } = makeClient();
    const binding = bindChat(client);
    textMessage(dispatcher, TextMessageClass.StatusWarning, text);
    expect(document.querySelector('.warning.important')!.textContent).toBe(text);
    expect(document.querySelector('.restart')).toBeNull();
    binding.destroy();
  });

  it('keeps a restart mentioned in a description out of the clock', () => {
    const { client, dispatcher } = makeClient();
    const binding = bindChat(client);
    textMessage(dispatcher, TextMessageClass.InfoDescription, 'The server restarts in 5 minutes.');
    expect(document.querySelector('.restart')).toBeNull();
    binding.destroy();
  });

  it('counts on the chat button what people say and long announcements, not NPCs or the server', () => {
    const { client, dispatcher } = makeClient();
    const binding = bindChat(client);

    textMessage(dispatcher, TextMessageClass.StatusSmall, 'Sorry, not possible.');
    expect(binding.manager.unreadCount).toBe(0);
    textMessage(dispatcher, TextMessageClass.StatusConsoleBlue, 'Task updated.');
    textMessage(dispatcher, TextMessageClass.StatusWarning, 'Please find a safe place.');
    expect(binding.manager.unreadCount).toBe(0);
    textMessage(dispatcher, TextMessageClass.StatusWarning, 'Tonight the server moves. '.repeat(8));
    expect(binding.manager.unreadCount).toBe(1);

    const said = { text: 'Hello', messageType: 'say' as const, position: { x: 1, y: 2, z: 7 }, timestamp: 1 };
    binding.manager.handleMessage({ ...said, senderName: 'Rashid', fromNpc: true });
    binding.manager.handleMessage({ ...said, senderName: 'Me', own: true });
    expect(binding.manager.unreadCount).toBe(1);
    expect(binding.manager.getChannel(NPC_CHANNEL_ID)!.unread).toBe(1);
    binding.manager.handleMessage({ ...said, senderName: 'Bob' });
    binding.manager.handleMessage({ senderName: 'GM', messageType: 'broadcast', text: 'Welcome!', timestamp: 2 });
    expect(binding.manager.unreadCount).toBe(3);
    binding.destroy();
  });

  it('knows a refusal by the small text directly before it (#949)', () => {
    const { client, dispatcher } = makeClient();
    const binding = bindChat(client, document.body), heard: boolean[] = [];
    dispatcher.on(0xb5, p => { p.getU8(); heard.push(binding.afterSmallStatus()); });
    dispatcher.on(0xa3, () => {});
    const packet = (...ops: Array<'refused' | 'hit' | 'no target' | 'cancel'>) => {
      const out = new OutputPacket();
      for (const op of ops) {
        if (op === 'cancel') { out.addU8(0xb5); out.addU8(1); }
        else if (op === 'no target') out.addU8(0xa3);
        else { out.addU8(0xb4); out.addU8(op === 'hit' ? TextMessageClass.EventDefault : TextMessageClass.StatusSmall); out.addString('Sorry, not possible.'); }
      }
      dispatcher.dispatch(new InputPacket(out.toArrayBuffer()));
    };
    packet('refused', 'cancel');
    packet('refused'); packet('cancel'); // Split over two frames.
    packet('cancel'); // The end of a route.
    packet('hit', 'cancel');
    packet('refused', 'no target', 'cancel'); // The end of a chase on 7.6.
    expect(heard).toEqual([true, true, false, false, false]);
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

  it('recognises own words without a map position and only offers copying on right click', () => {
    const { client, dispatcher } = makeClient();
    const binding = bindChat(client, document.body, { isSelf: name => name === 'Ada' });
    const out = new OutputPacket();
    out.addU8(0xaa);
    out.addString('Ada');
    out.addU8(0x05);
    out.addU16(4);
    out.addString('Hello');
    dispatcher.dispatch(new InputPacket(out.toArrayBuffer()));
    expect(binding.manager.getChannel(4)?.unread).toBe(0);
    binding.manager.setActiveChannel(4);
    binding.presentation.openQuick();
    const text = document.querySelector('.quick-chat-messages .text')!;
    const mouse = { button: 2, bubbles: true, cancelable: true };
    text.dispatchEvent(new PointerEvent('pointerdown', { ...mouse, pointerType: 'mouse' }));
    expect(text.dispatchEvent(new MouseEvent('contextmenu', mouse))).toBe(false);
    text.dispatchEvent(new MouseEvent('mouseup', mouse));
    expect([...document.querySelectorAll('.action-sheet .gp-list button')].map(button => button.textContent))
      .toEqual(['Copy name', 'Copy message']);
    binding.destroy();
    expect(document.querySelector('.action-sheet')).toBeNull();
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
    chat.presentation.openQuick(true);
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
