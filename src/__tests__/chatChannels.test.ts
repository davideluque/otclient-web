// @vitest-environment happy-dom

import { afterEach, describe, expect, it, vi } from 'vitest';
import { bindChat } from '../lib/jamera/chatBinding';
import { ChannelListRequests } from '../lib/chat/channelListRequests';
import { ChatManager, DEFAULT_CHANNEL_ID, SERVER_LOG_CHANNEL_ID, GUILD_CHANNEL_TAB_ID, OWN_PRIVATE_SENDER } from '../lib/chat/ChatManager';
import { chatLevelsSetting } from '../lib/chat/chatDom';
import { parseCommand } from '../lib/chat/ChatUI';
import { GameProtocol as GameProtocol76 } from '../lib/net/7.6/GameProtocol';
import { GameProtocol as GameProtocol86 } from '../lib/net/8.6/GameProtocol';
import { PacketDispatcher } from '../lib/net/common/PacketDispatcher';
import { InputPacket } from '../lib/net/common/InputPacket';
import { OutputPacket } from '../lib/net/common/OutputPacket';
import type { GameClient } from '../lib/net/common/GameClient';
import type { GameProtocol } from '../lib/net/common/types';

const versions: ReadonlyArray<readonly [string, () => GameProtocol]> = [
  ['7.6', () => new GameProtocol76()],
  ['8.60', () => new GameProtocol86()],
];

function bytes(packet: OutputPacket): number[] {
  return [...packet.toUint8Array()];
}

function serverPacket(write: (out: OutputPacket) => void): InputPacket {
  const out = new OutputPacket();
  write(out);
  return new InputPacket(out.toArrayBuffer());
}

describe.each(versions)('%s channel packets', (_name, make) => {
  const protocol = make();

  it('writes the channel requests (0x97-0x9A)', () => {
    expect(bytes(protocol.chat.buildRequestChannels())).toEqual([0x97]);
    expect(bytes(protocol.chat.buildOpenChannel(0x0104))).toEqual([0x98, 0x04, 0x01]);
    expect(bytes(protocol.chat.buildCloseChannel(5))).toEqual([0x99, 0x05, 0x00]);
    expect(bytes(protocol.chat.buildOpenPrivateChannel('Bob'))).toEqual([0x9a, 3, 0, 0x42, 0x6f, 0x62]);
    expect(bytes(protocol.chat.buildCreatePrivateChannel())).toEqual([0xaa]);
    expect([protocol.chat.guildChannelId, protocol.chat.newPrivateChannelId]).toEqual([0, 0xffff]);
  });

  it('reads the channel list (0xAB) and the private channel name (0xAD)', () => {
    const list = serverPacket((o) => {
      o.addU8(2);
      o.addU16(4); o.addString('Game-Chat');
      o.addU16(9); o.addString('Help');
    });
    expect(protocol.chat.parseChannelList(list)).toEqual([{ id: 4, name: 'Game-Chat' }, { id: 9, name: 'Help' }]);
    expect(list.bytesLeft).toBe(0);
    expect(protocol.chat.parsePrivateChannelOpen(serverPacket((o) => o.addString('Bob')))).toBe('Bob');
  });

  it('hands every channel list to the wire-skips callback', () => {
    const dispatcher = new PacketDispatcher();
    const lists: unknown[] = [];
    protocol.registerWireSkips(dispatcher, (channels) => lists.push(channels));
    dispatcher.dispatch(serverPacket((o) => {
      o.addU8(protocol.serverOpcodes.ChannelsDialog);
      o.addU8(1); o.addU16(3); o.addString('World Chat');
    }));
    expect(lists).toEqual([[{ id: 3, name: 'World Chat' }]]);
  });
});

describe('login tabs per version', () => {
  it('7.6 shows Game Chat, Trade and Help with the jamera ids (enums.h)', () => {
    expect(new GameProtocol76().chat.publicChannels.map((c) => c.id)).toEqual([4, 5, 7]);
  });

  it('8.60 shows no server tabs: TFS channels open from the list', () => {
    expect(new GameProtocol86().chat.publicChannels).toEqual([]);
  });
});

describe('ChannelListRequests', () => {
  it('hands replies to askers in request order and skips failed sends', () => {
    const queue = new ChannelListRequests();
    const first = vi.fn();
    const failed = vi.fn();
    const second = vi.fn();
    expect(queue.request(() => true, first)).toBeTypeOf('function');
    expect(queue.request(() => false, failed)).toBeNull();
    queue.request(() => true, second);
    queue.deliver([{ id: 1, name: 'a' }]);
    queue.deliver([{ id: 2, name: 'b' }]);
    queue.deliver([]); // unsolicited
    expect(first).toHaveBeenCalledWith([{ id: 1, name: 'a' }]);
    expect(second).toHaveBeenCalledWith([{ id: 2, name: 'b' }]);
    expect(failed).not.toHaveBeenCalled();
  });
});

describe('ChatManager private tabs', () => {
  it('shows the level in the line and addresses the reply to the bare name', () => {
    const protocol = new GameProtocol86();
    const { client, dispatcher, sent, channelLists } = makeClient(protocol);
    const binding = bindChat(client, document.body, { channelLists });
    binding.presentation.openFull();
    dispatcher.dispatch(serverPacket(o => {
      o.addU8(0xaa); o.addU32(1); o.addString('Sir Bob'); o.addU16(23); o.addU8(6); o.addString('hi');
    }));
    const tab = document.querySelector<HTMLButtonElement>('.full-chat-tabs [data-unread]')!;
    expect(tab.textContent).toBe('Sir Bob');
    tab.click();
    expect(document.querySelector('.full-chat-messages')?.textContent).toContain('Sir Bob [23]: hi');
    document.querySelector<HTMLInputElement>('.full-chat-input-row input')!.value = 'hello';
    document.querySelector<HTMLButtonElement>('.full-chat-input-row button')!.click();
    expect(sent.at(-1)).toEqual(bytes(protocol.chat.buildPrivateMessage('Sir Bob', 'hello')));
    binding.destroy();
  });

  it('opens a tab for an incoming private message and keeps it in Default', () => {
    const chat = new ChatManager();
    chat.handleMessage({ senderName: 'Bob', messageType: 'privateFrom', text: 'hi', timestamp: 1 });
    const tab = chat.channelList.find((c) => c.privateWith === 'Bob');
    expect(tab?.messages.map((m) => m.text)).toEqual(['hi']);
    expect(chat.getChannel(DEFAULT_CHANNEL_ID)?.messages.map((m) => m.text)).toEqual(['hi']);
    expect(chat.activeChannelId).toBe(DEFAULT_CHANNEL_ID);
    expect(chat.isServerChannel(tab!.id)).toBe(false);
  });

  it('reuses one tab per player, matching names without case', () => {
    const chat = new ChatManager();
    const id = chat.openPrivateChannel('Bob', true);
    expect(chat.openPrivateChannel('bob')).toBe(id);
    expect(chat.activeChannelId).toBe(id);
    expect(id).toBeGreaterThan(0xffff);
    chat.recordOwnPrivateMessage('BOB', 'hello');
    expect(chat.getChannel(id)?.messages).toMatchObject([{ senderName: OWN_PRIVATE_SENDER, text: 'hello' }]);
  });

  it('takes the current name and level for private and NPC lines without speaking on the map', () => {
    const chat = new ChatManager();
    const id = chat.openPrivateChannel('Bob');
    let level: number | null = null;
    chat.ownSender = () => ({ name: 'Trinity', level });
    chat.recordOwnPrivateMessage('Bob', 'hello');
    level = 8;
    chat.recordOwnPrivateMessage('Bob', 'hi');
    level = 9;
    chat.recordOwnToNpc('hi');
    const tab = chat.getChannel(id)!;
    expect(tab.messages[0].level).toBeUndefined();
    expect(tab.messages).toMatchObject([
      { senderName: 'Trinity', own: true },
      { senderName: 'Trinity', level: 8, own: true },
    ]);
    expect(chat.latest).toMatchObject({ senderName: 'Trinity', level: 9, own: true });
    expect(chat.latest?.position).toBeUndefined();
    expect(tab.unread).toBe(0);
    expect(chat.unreadCount).toBe(0);
    expect(chat.speechBubbles).toHaveLength(0);
    chat.handleMessage({ senderName: 'Trinity', messageType: 'say', text: 'hi', timestamp: Date.now(), position: { x: 1, y: 1, z: 7 } });
    expect(chat.speechBubbles).toHaveLength(1);
    chat.ownSender = () => ({ level: 9 });
    chat.recordOwnToNpc('bye');
    expect(chat.latest?.senderName).toBe('You');
    expect(chat.latest?.level).toBeUndefined();
  });

  it('switches to a server channel before notifying when asked to', () => {
    const chat = new ChatManager();
    let seen = -1;
    chat.subscribeChannels(() => { seen = chat.activeChannelId; });
    chat.addChannel(3, 'World Chat', true);
    expect(seen).toBe(3);
    expect(chat.isServerChannel(3)).toBe(true);
    expect(chat.isServerChannel(DEFAULT_CHANNEL_ID)).toBe(false);
  });

  it('sends from a private tab as a private message', () => {
    const protocol = new GameProtocol86();
    const packet = parseCommand('hello', 0x10000, protocol, 'Bob');
    expect(bytes(packet!)).toEqual(bytes(protocol.chat.buildPrivateMessage('Bob', 'hello')));
    // Slash commands still win over the tab.
    expect(bytes(parseCommand('/yell hey', 0x10000, protocol, 'Bob')!)).toEqual(bytes(protocol.chat.buildYell('hey')));
  });
});

function makeClient(protocol: GameProtocol) {
  const dispatcher = new PacketDispatcher();
  const sent: number[][] = [];
  const client = {
    getProtocol: () => protocol,
    getDispatcher: () => dispatcher,
    send: (p: OutputPacket) => { sent.push([...p.toUint8Array()]); return true; },
  } as unknown as GameClient;
  const channelLists = new ChannelListRequests();
  protocol.registerWireSkips(dispatcher, (channels) => channelLists.deliver(channels));
  return { client, dispatcher, sent, channelLists };
}

afterEach(() => document.body.replaceChildren());

describe('replying from the folded chat (#1087)', () => {
  const field = () => document.querySelector<HTMLInputElement>('.quick-chat input')!;
  const click = (selector: string) => document.querySelector<HTMLElement>(selector)!.click();
  const write = (text: string) => {
    field().value = text;
    field().dispatchEvent(new Event('input'));
  };
  const tab = () => document.querySelector('.quick-chat-tabs .active')!.textContent;
  function start() {
    document.documentElement.classList.add('computer', 'tv-layout');
    const protocol = new GameProtocol76(), { client, dispatcher, sent } = makeClient(protocol);
    const binding = bindChat(client);
    binding.presentation.setMode('glance');
    sent.length = 0;
    return { ...binding, protocol, dispatcher, sent };
  }
  afterEach(() => document.documentElement.classList.remove('computer', 'tv-layout'));

  function reopenParty() {
    const chat = start(), { manager } = chat;
    manager.addChannel(6, 'Party');
    manager.handleMessage({ senderName: 'Ann', messageType: 'channel', channelId: 6, text: 'Ready?', timestamp: Date.now() });
    manager.removeChannel(6);
    click('.strip-message');
    return chat;
  }

  it.each([[0, GUILD_CHANNEL_TAB_ID], [6, 6]])('waits for the server to reopen channel %i, and sends only on another press', (id, tabId) => {
    const { manager, presentation, dispatcher, sent, protocol, destroy } = start();
    const joined = () => dispatcher.dispatch(serverPacket(o => { o.addU8(0xac); o.addU16(id); o.addString('Friends'); }));
    joined();
    dispatcher.dispatch(serverPacket(o => { o.addU8(0xaa); o.addString('Ann'); o.addU8(5); o.addU16(id); o.addString('Ready?'); }));
    manager.setActiveChannel(tabId);
    presentation.openFull();
    click('.full-chat-tab-close');
    expect(sent.pop()).toEqual(bytes(protocol.chat.buildCloseChannel(id)));
    presentation.fullView.close();
    presentation.setMode('glance');
    click('.strip-message .text');
    expect(manager.activeChannelId).toBe(tabId);
    expect(document.activeElement).toBe(field());
    expect(field().placeholder).toBe('Joining Friends…');
    write('meet here');
    click('.quick-chat-input-row button');
    expect(field().value).toBe('meet here');
    expect(sent).toEqual([bytes(protocol.chat.buildOpenChannel(id))]);
    joined();
    expect(sent).toHaveLength(1);
    expect(field().placeholder).toBe('');
    click('.quick-chat-input-row button');
    expect(sent[1]).toEqual(bytes(protocol.chat.buildChannelMessage(id, 'meet here')));
    destroy();
  });

  it('does not send an old draft to a new channel with the same id', () => {
    const { dispatcher, sent, destroy } = reopenParty();
    write('for the party');
    dispatcher.dispatch(serverPacket(o => { o.addU8(0xac); o.addU16(6); o.addString('Trade'); }));
    expect(tab()).toBe('Trade');
    expect(field().value).toBe('');
    click('.quick-chat-input-row button');
    expect(sent).toEqual([[0x98, 6, 0]]);
    destroy();
  });

  it('keeps waiting in full chat and leaves a new conversation in front when the join arrives', () => {
    const { manager, dispatcher, presentation, sent, protocol, destroy } = reopenParty();
    write('meet here');
    presentation.openFull();
    click('.full-chat-input-row button');
    const input = document.querySelector<HTMLInputElement>('.full-chat-input-row input')!;
    expect(input.value).toBe('meet here');
    manager.openPrivateChannel('Ann', true);
    input.value = 'psst';
    input.dispatchEvent(new Event('input'));
    dispatcher.dispatch(serverPacket(o => { o.addU8(0xac); o.addU16(6); o.addString('Party'); }));
    expect(manager.activeChannel?.privateWith).toBe('Ann');
    expect(input.placeholder).toBe('Type a message…');
    click('.full-chat-input-row button');
    expect(sent).toEqual([bytes(protocol.chat.buildOpenChannel(6)), bytes(protocol.chat.buildPrivateMessage('Ann', 'psst'))]);
    destroy();
  });

  it('reopens the other player by name even on my own line, and never sends the next tab’s draft', () => {
    const { manager, presentation, protocol, sent, destroy } = start();
    presentation.openQuick(true);
    write('half written');
    const old = manager.openPrivateChannel('Ann', true);
    manager.recordOwnPrivateMessage('Ann', 'hello');
    write('only for Ann');
    manager.removeChannel(old);
    presentation.setMode('glance');
    click('.strip-message .sender');
    expect(manager.activeChannelId).not.toBe(old);
    expect(tab()).toBe('Ann');
    expect(field().value).toBe('only for Ann');
    const send = document.querySelector<HTMLElement>('.quick-chat-input-row button')!;
    send.dispatchEvent(new PointerEvent('pointerdown'));
    manager.removeChannel(manager.activeChannelId);
    send.dispatchEvent(new MouseEvent('click', { detail: 1 }));
    expect(sent).toEqual([]);
    expect(field().value).toBe('half written');
    presentation.setMode('glance');
    click('.strip-message');
    send.click();
    expect(sent).toEqual([bytes(protocol.chat.buildPrivateMessage('Ann', 'only for Ann'))]);
    destroy();
  });
});

describe.each(versions)('%s channel picker', (_name, make) => {
  it('lists channels, joins the picked one and leaves it from its tab', () => {
    const protocol = make();
    const { client, dispatcher, sent, channelLists } = makeClient(protocol);
    const binding = bindChat(client, document.body, { channelLists });
    sent.length = 0;

    binding.presentation.openChannels();
    expect(sent).toEqual([[0x97]]);
    expect(document.querySelector('.chat-channel-status')?.textContent).toContain('Loading');

    dispatcher.dispatch(serverPacket((o) => {
      o.addU8(0xab); o.addU8(2);
      o.addU16(3); o.addString('World Chat');
      o.addU16(9); o.addString('Help');
    }));
    const buttons = [...document.querySelectorAll<HTMLButtonElement>('.chat-channel-list button')];
    expect(buttons.map((b) => b.textContent)).toEqual(['World Chat', 'Help']);
    expect(document.activeElement).toBe(buttons[0]);

    buttons[0].click();
    expect(sent.at(-1)).toEqual([0x98, 3, 0]);
    expect(document.querySelector('.chat-channel-picker')).toBeNull();

    dispatcher.dispatch(serverPacket((o) => { o.addU8(0xac); o.addU16(3); o.addString('World Chat'); }));
    expect(binding.manager.activeChannelId).toBe(3);
    const active = document.querySelector('.full-chat-tabs [aria-pressed=true]');
    expect(active?.textContent).toBe('World Chat');

    (document.querySelector('.full-chat-tab-close') as HTMLButtonElement).click();
    expect(sent.at(-1)).toEqual([0x99, 3, 0]);
    expect(binding.manager.getChannel(3)).toBeUndefined();
    binding.destroy();
  });

  it('opens a private conversation by name and talks in it', () => {
    const protocol = make();
    const { client, dispatcher, sent, channelLists } = makeClient(protocol);
    const binding = bindChat(client, document.body, { channelLists, ownSender: () => ({ name: 'Trinity', level: 8 }) });
    binding.presentation.openFull();

    (document.querySelector('.full-chat-new') as HTMLButtonElement).click();
    const name = document.querySelector('.full-chat-private input') as HTMLInputElement;
    expect(document.activeElement).toBe(name);
    name.value = 'Bob';
    (document.querySelector('.full-chat-private button') as HTMLButtonElement).click();
    expect(sent.at(-1)).toEqual(bytes(protocol.chat.buildOpenPrivateChannel('Bob')));

    dispatcher.dispatch(serverPacket((o) => { o.addU8(0xad); o.addString('Bob'); }));
    expect(binding.manager.activeChannel?.privateWith).toBe('Bob');

    const input = document.querySelector('.full-chat-input-row input') as HTMLInputElement;
    input.value = 'hello';
    (document.querySelector('.full-chat-input-row button') as HTMLButtonElement).click();
    expect(sent.at(-1)).toEqual(bytes(protocol.chat.buildPrivateMessage('Bob', 'hello')));
    const own = document.querySelector<HTMLElement>('.full-chat-messages .mine')!;
    expect(own.textContent).toContain('Trinity [8]: hello');
    const level = own.querySelector<HTMLElement>('.sender-level')!;
    chatLevelsSetting.set(false);
    expect(level.hidden).toBe(true);
    chatLevelsSetting.set(true);
    expect(level.hidden).toBe(false);
    const before = sent.length;
    own.click();
    expect(sent.length).toBe(before);

    // Leaving a private tab sends nothing: the server has no channel for it.
    (document.querySelector('.full-chat-tab-close') as HTMLButtonElement).click();
    expect(sent.length).toBe(before);
    expect(binding.manager.activeChannelId).toBe(DEFAULT_CHANNEL_ID);
    binding.destroy();
  });

  it('closes the picker on Escape before closing chat', () => {
    const protocol = make();
    const { client, channelLists } = makeClient(protocol);
    const binding = bindChat(client, document.body, { channelLists });
    binding.presentation.openChannels();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(document.querySelector('.chat-channel-picker')).toBeNull();
    expect(document.querySelector('.full-chat')?.classList.contains('open')).toBe(true);
    binding.destroy();
  });
});

function listChannels(dispatcher: PacketDispatcher, channels: ReadonlyArray<readonly [number, string]>): void {
  dispatcher.dispatch(serverPacket((o) => {
    o.addU8(0xab); o.addU8(channels.length);
    for (const [id, name] of channels) { o.addU16(id); o.addString(name); }
  }));
}

function pick(name: string): void {
  const button = [...document.querySelectorAll<HTMLButtonElement>('.chat-channel-list button')]
    .find((b) => b.textContent === name);
  if (!button) throw new Error(`no channel button ${name}`);
  button.click();
}

describe.each(versions)('%s special channels', (_name, make) => {
  it('gives the guild channel (server id 0) its own tab, apart from Default', () => {
    const protocol = make();
    const { client, dispatcher, sent, channelLists } = makeClient(protocol);
    const binding = bindChat(client, document.body, { channelLists });
    binding.presentation.openChannels();
    listChannels(dispatcher, [[0, 'Knights']]);
    pick('Knights');
    expect(sent.at(-1)).toEqual([0x98, 0, 0]);

    dispatcher.dispatch(serverPacket((o) => { o.addU8(0xac); o.addU16(0); o.addString('Knights'); }));
    expect(binding.manager.getChannel(DEFAULT_CHANNEL_ID)?.name).toBe('Default');
    expect(binding.manager.activeChannelId).toBe(GUILD_CHANNEL_TAB_ID);
    expect(binding.manager.activeChannel?.name).toBe('Knights');

    // Guild talk in and out uses server id 0.
    const talk = protocol.chat.buildChannelMessage(0, 'hail');
    dispatcher.dispatch(serverPacket((o) => {
      // 0xAA channel speech in each version's layout, on server channel 0.
      o.addU8(0xaa);
      if (protocol instanceof GameProtocol86) { o.addU32(1); o.addString('Bob'); o.addU16(8); o.addU8(7); }
      else { o.addString('Bob'); o.addU8(5); }
      o.addU16(0); o.addString('hail');
    }));
    expect(binding.manager.getChannel(GUILD_CHANNEL_TAB_ID)?.messages.at(-1)?.text).toBe('hail');
    expect(binding.manager.getChannel(DEFAULT_CHANNEL_ID)?.messages).toEqual([]);

    const input = document.querySelector('.full-chat-input-row input') as HTMLInputElement;
    input.value = 'hail';
    (document.querySelector('.full-chat-input-row button') as HTMLButtonElement).click();
    expect(sent.at(-1)).toEqual(bytes(talk));

    (document.querySelector('.full-chat-tab-close') as HTMLButtonElement).click();
    expect(sent.at(-1)).toEqual([0x99, 0, 0]);
    expect(binding.manager.getChannel(GUILD_CHANNEL_TAB_ID)).toBeUndefined();

    // The server closing it (0xB3 0) removes the guild tab, not Default.
    dispatcher.dispatch(serverPacket((o) => { o.addU8(0xac); o.addU16(0); o.addString('Knights'); }));
    dispatcher.dispatch(serverPacket((o) => { o.addU8(0xb3); o.addU16(0); }));
    expect(binding.manager.getChannel(GUILD_CHANNEL_TAB_ID)).toBeUndefined();
    expect(binding.manager.getChannel(DEFAULT_CHANNEL_ID)).toBeDefined();
    binding.destroy();
  });

  it('creates a private chat channel (0xAA) for the list\'s 0xFFFF entry', () => {
    const protocol = make();
    const { client, dispatcher, sent, channelLists } = makeClient(protocol);
    const binding = bindChat(client, document.body, { channelLists });
    binding.presentation.openChannels();
    listChannels(dispatcher, [[0xffff, 'Private Chat Channel']]);
    pick('Private Chat Channel');
    expect(sent.at(-1)).toEqual([0xaa]);

    dispatcher.dispatch(serverPacket((o) => { o.addU8(0xb2); o.addU16(0x100); o.addString("Trinity's Channel"); }));
    expect(binding.manager.activeChannelId).toBe(0x100);
    expect(binding.manager.activeChannel?.name).toBe("Trinity's Channel");
    binding.destroy();
  });

  it('re-sends a join for a channel the server never confirmed, and only focuses joined ones', () => {
    const protocol = make();
    const { client, dispatcher, sent, channelLists } = makeClient(protocol);
    const binding = bindChat(client, document.body, { channelLists });
    sent.length = 0;
    binding.presentation.openChannels();
    listChannels(dispatcher, [[5, 'Trade'], [9, 'Help']]);
    pick('Trade');
    expect(sent.at(-1)).toEqual([0x98, 5, 0]);
    // Refused: no 0xAC. Picking it again asks again.
    binding.presentation.openChannels();
    listChannels(dispatcher, [[5, 'Trade'], [9, 'Help']]);
    pick('Trade');
    expect(sent.at(-1)).toEqual([0x98, 5, 0]);
    expect(sent.filter((p) => p[0] === 0x98)).toHaveLength(2);

    dispatcher.dispatch(serverPacket((o) => { o.addU8(0xac); o.addU16(5); o.addString('Trade'); }));
    binding.manager.setActiveChannel(DEFAULT_CHANNEL_ID);
    binding.presentation.openChannels();
    listChannels(dispatcher, [[5, 'Trade'], [9, 'Help']]);
    pick('Trade');
    expect(sent.filter((p) => p[0] === 0x98)).toHaveLength(2);
    expect(binding.manager.activeChannelId).toBe(5);
    binding.destroy();
  });
});

describe('login channel joins', () => {
  it('7.6 joins its login tabs and shows each once the server confirms it', () => {
    const protocol = new GameProtocol76();
    const { client, dispatcher, sent } = makeClient(protocol);
    const binding = bindChat(client);
    expect(sent).toEqual([[0x98, 4, 0], [0x98, 5, 0], [0x98, 7, 0]]);
    expect(binding.manager.channelList.map((c) => c.id)).toEqual([DEFAULT_CHANNEL_ID, SERVER_LOG_CHANNEL_ID]);
    dispatcher.dispatch(serverPacket((o) => { o.addU8(0xac); o.addU16(4); o.addString('Game-Chat'); }));
    expect(binding.manager.getChannel(4)?.name).toBe('Game-Chat');
    // Trade (5) was refused: no 0xAC, so no dead tab.
    expect(binding.manager.getChannel(5)).toBeUndefined();
    expect(binding.manager.activeChannelId).toBe(DEFAULT_CHANNEL_ID);
    binding.destroy();
  });

  it('8.60 sends nothing at login', () => {
    const { client, sent } = makeClient(new GameProtocol86());
    bindChat(client).destroy();
    expect(sent).toEqual([]);
  });
});
