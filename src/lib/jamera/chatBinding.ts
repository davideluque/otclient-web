import { debugConsole } from '../debugConsole';
import { ChatManager, DEFAULT_CHANNEL_ID, GUILD_CHANNEL_TAB_ID, NPC_CHANNEL_ID, SERVER_LOG_CHANNEL_ID } from '../chat/ChatManager';
import { ChannelListRequests } from '../chat/channelListRequests';
import type { ChatChannelActions } from '../chat/channelPicker';
import type { MessageMenuOptions } from '../chat/messageMenu';
import { createDrafts, type ChatDrafts } from '../chat/drafts';
import { createChatPresentation, type ChatPresentationHandle } from '../chat/ChatPresentation';
import type { NpcChatContext } from '../chat/npcContext';
import { NpcTalk, opensOrEnds } from '../chat/npcTalk';
import type { GameClient } from '../net/common/GameClient';
import type { TextMessageKind } from '../net/common/types';
import { isImportant, isLookText, routeServerText } from '../chat/serverTextRouting';
import { createGameMessageOverlay } from './gameMessageOverlay';
import { noteHotkeyUse } from '../items/hotkeyItems';
import { characterHotkeys } from '../gamepad/characterHotkeys';
import { spellByWords } from '../spells';
import type { PanelButtonName } from '../ui/gamePanel';

/**
 * Wires the chat stack to a live game session: server speak packets
 * (0xAA) land in the ChatManager, server text messages (0xB4 — status
 * lines, console text) go to the Server Log and, by kind, to the preview
 * or over the world. Channel open/close packets keep tabs in sync,
 * and the input box sends through the client. Registered after
 * registerWireSkips so these handlers override the discard consumers per opcode.
 *
 * Gameplay uses a three-mode presentation: glance (default overlay),
 * quick (bottom sheet / side panel), and full (menu → Chat). All modes
 * share one ChatManager — history, channel, draft, and unread state.
 */
export interface ChatBindingHandle {
  /** The live ChatManager — the renderer reads speech bubbles from it. */
  manager: ChatManager;
  /** Full-screen chat interface (menu → Chat) sharing the same manager. */
  fullView: ChatPresentationHandle['fullView'];
  /** Presentation controller — mode transitions and NPC context. */
  presentation: ChatPresentationHandle;
  /** Activate NPC quick-reply chips in quick-chat mode. */
  setNpcContext(ctx: NpcChatContext | null): void;
  /** Show a short line in the on-screen game-message overlay. */
  showGameMessage(messageClass: TextMessageKind, text: string): void;
  /**
   * In a packet handler: was the packet directly before it a small status text? With 0xB5 that means a refused
   * step: the servers send the reason and then the cancel (Game::internalMoveCreature on 7.6, Creature::onWalk
   * on 8.60). A route or chase that ends, or a character that may not move, gets the cancel alone.
   */
  afterSmallStatus(): boolean;
  /** What this NPC said last, while the player talks with it. */
  lastAnswer(name: string): string | null;
  destroy(): void;
}

export interface ChatBindingOptions {
  vip?: MessageMenuOptions['vip'];
  /**
   * Fired when the server's death announcement lands — a 0xB4 of kind
   * `eventAdvance` (7.6 MSG_EVENT_ADVANCE) with the exact text "You are dead." (game.cpp:3941).
   * Jamera signals death this way because its ReloginWindow (0x28) call
   * site is commented out server-side (player.cpp:3398). Hooked here
   * instead of a second 0xB4 dispatcher handler: PacketDispatcher.on is
   * last-write-wins, so a separate handler would silence chat.
   */
  onDeathMessage?: () => void;
  onSmallStatus?: (text: string) => void;
  /** Hide the refusal only if the player looked at the object instead. */
  onUseAnswer?: (cannotUse: boolean) => boolean;
  /** The answer to a Look. True when the game had asked by itself: then nobody sees it. */
  onLook?: (text: string) => boolean;
  /** The server said that this attacker ("a snake") hurt the player. */
  onHitBy?: (attacker: string) => void;
  /** Is an NPC of this name in view? Its {keywords} are then highlighted. */
  isNpc?: (name: string) => boolean;
  isMonster?: (name: string) => boolean;
  ownSender?: ChatManager['ownSender'];
  /** Is this the player's own character? */
  isSelf?: (name: string) => boolean;
  /**
   * Shared channel-list reply queue (the host delivers each ChannelsDialog
   * to it). Without one, the channel picker's request still goes out but
   * nothing hands it the reply.
   */
  channelLists?: ChannelListRequests;
  /** The names of the NPCs that stand close enough to hear the player. */
  npcsNear?: () => readonly string[];
  /** Is any NPC in view? */
  npcInView?: () => boolean;
  /** Names a button of the controller in use; null without one. */
  buttonName?: () => PanelButtonName | null;
  /** The tabs and lines from before a reconnect. */
  before?: ChatManager;
  /** Text not sent yet, from before a reconnect. */
  drafts?: ChatDrafts;
  /** Casts a quick-chat spell button through the same checks as a hotkey (cooldown, secure mode). */
  castSpell?: (words: string) => boolean;
}

const EMERGENCY_SPELL_LIMIT = 3;
/** So long a kept channel may take to answer after a reconnect. */
const JOIN_MS = 8000;
/** So often the chat looks who is near enough to talk to. */
const FOLLOW_MS = 500;
/** A refusal repeated sooner than this is one line in the chat. */
const REPEATED_NOTICE_MS = 10_000;

export function bindChat(
  client: GameClient,
  parent: HTMLElement = document.body,
  opts: ChatBindingOptions = {},
): ChatBindingHandle {
  const protocol = client.getProtocol();
  // Server tabs appear when the server confirms a join (0xAC), so a refused
  // login join (e.g. Trade for a player without vocation) shows no dead tab.
  const manager = opts.before ?? new ChatManager();
  opts.before?.startOver();
  const talk = manager.talk = new NpcTalk({
    near: () => opts.npcsNear?.() ?? [],
    inView: () => opts.npcInView?.() ?? false,
    tell: text => gameMessages.show('statusSmall', text),
  });
  /** A line is half written, in the field or on the controller's keyboard. */
  manager.ownSender = opts.ownSender;
  manager.writing = () => !!drafts.get(manager.activeChannel) || !!document.querySelector('.pad-keyboard');
  const drafts = opts.drafts ?? createDrafts();

  const send = (packet: Parameters<GameClient['send']>[0], fromPlayer = true): void => {
    try {
      client.send(packet, fromPlayer);
    } catch (e) {
      debugConsole?.warn('[jamera] chat send failed:', e instanceof Error ? e.message : e);
    }
  };

  const sendChecked = (packet: Parameters<GameClient['send']>[0]): boolean => {
    try {
      return client.send(packet) !== false;
    } catch (e) {
      debugConsole?.warn('[jamera] chat send failed:', e instanceof Error ? e.message : e);
      return false;
    }
  };

  // Server channel ids ↔ tab ids: the guild channel is server id 0, which
  // is the Default tab here.
  const { guildChannelId, newPrivateChannelId } = protocol.chat;
  const toTab = (serverId: number): number => (serverId === guildChannelId ? GUILD_CHANNEL_TAB_ID : serverId);
  const toServer = (tabId: number): number => (tabId === GUILD_CHANNEL_TAB_ID ? guildChannelId : tabId);
  // Server ids the server confirmed (0xAC/0xB2) and the player has not left.
  const joined = new Set<number>();
  // The channel the player last picked: only its confirmation switches tabs,
  // not the login joins below. A newer pick replaces one never confirmed
  // (the rule-violations channel answers 0xAE, for instance).
  let pickedChannel: number | null = null;
  const channelLists = opts.channelLists ?? new ChannelListRequests();
  const channelActions: ChatChannelActions = {
    requestList: (onList) => {
      channelLists.request(() => sendChecked(protocol.chat.buildRequestChannels()), onList);
    },
    open: (channelId) => {
      if (joined.has(channelId)) {
        manager.setActiveChannel(toTab(channelId));
        return;
      }
      // "Private Chat Channel" creates the player's own channel; the server
      // answers 0xB2 with its real id, never 0xAC.
      if (channelId === newPrivateChannelId) {
        pickedChannel = null;
        send(protocol.chat.buildCreatePrivateChannel());
        return;
      }
      if (sendChecked(protocol.chat.buildOpenChannel(channelId))) pickedChannel = channelId;
    },
    openPrivate: (name) => {
      send(protocol.chat.buildOpenPrivateChannel(name));
    },
    close: (tabId) => {
      if (manager.isServerChannel(tabId)) {
        const serverId = toServer(tabId);
        joined.delete(serverId);
        send(protocol.chat.buildCloseChannel(serverId));
      }
      if (tabId === NPC_CHANNEL_ID) {
        if (protocol.chat.buildCloseNpcTalk) send(protocol.chat.buildCloseNpcTalk());
        talk.end();
        manager.npcTabClosed = true;
      }
      manager.removeChannel(tabId);
    },
  };

  const presentation = createChatPresentation({
    vip: opts.vip,
    tell: text => gameMessages.show('statusSmall', text),
    chatManager: manager,
    protocol,
    sendPacket: send,
    parent,
    channelActions,
    rejoin: channel => {
      const id = toServer(channel.id);
      if (joined.has(id)) return;
      channel.joining = true;
      // The player can already write here. A late answer must not take them back to this tab.
      send(protocol.chat.buildOpenChannel(id));
    },
    buttonName: opts.buttonName,
    drafts,
    // The first spells among the hotkeys that need no name.
    getEmergencySpells: () => characterHotkeys.words.filter(words => { const spell = spellByWords(words); return !!spell && !spell.parameter; })
      .slice(0, EMERGENCY_SPELL_LIMIT)
      .map((words) => {
        const def = spellByWords(words);
        return {
          id: words,
          label: def?.name ?? words,
          onCast: () => opts.castSpell ? opts.castSpell(words) : send(protocol.chat.buildSay(words)),
        };
      }),
  });

  // After the full chat, which it may stand over (see its style).
  const gameMessages = createGameMessageOverlay(parent);
  const stopFollowing = setInterval(() => talk.follow(), FOLLOW_MS);

  const dispatcher = client.getDispatcher();
  const op = protocol.serverOpcodes;
  dispatcher.on(op.CreatureSpeak, (p) => {
    const msg = protocol.chat.parseSpeak(p);
    if (msg.channelId !== undefined) msg.channelId = toTab(msg.channelId);
    // An answer to this player alone comes from an NPC, also one that has just left the view.
    if (msg.toPlayer || msg.position && opts.isNpc?.(msg.senderName)) msg.fromNpc = true;
    if (opts.isSelf?.(msg.senderName)) {
      msg.own = true;
      if (msg.position) msg.toNpc = talk.near.length > 0 && (!protocol.chat.buildSayToNpc || opensOrEnds(msg.text));
    }
    if ((msg.messageType === 'monsterSay' || msg.messageType === 'monsterYell') && opts.isMonster?.(msg.senderName)) msg.onMapOnly = true;
    manager.handleMessage(msg);
    // The 7.6 server says everything aloud: there the answer is what comes after the greeting.
    const answer = msg.toPlayer || !protocol.chat.buildSayToNpc && msg.fromNpc && talk.waiting && talk.near.includes(msg.senderName);
    // As in Tibia the talk comes to the front, and what was written since the greeting comes along: it is for the NPC (#1289).
    // Later answers never take the tab away from a line that is half written.
    const first = talk.waiting;
    if (answer && talk.answered(msg.senderName)) {
      const npcs = manager.getChannel(NPC_CHANNEL_ID);
      if (first && npcs && manager.activeChannelId === DEFAULT_CHANNEL_ID && !manager.talksElsewhere
        && !drafts.get(npcs) && !document.querySelector('.pad-keyboard')) drafts.carry(manager.activeChannel, npcs);
      manager.bringToFront(NPC_CHANNEL_ID);
    }
  });
  // A talk from before a refresh or a lost connection may still be open, and no NPC answers a second greeting (#1093).
  if (protocol.chat.buildCloseNpcTalk) send(protocol.chat.buildCloseNpcTalk(), false);
  dispatcher.on(op.ChannelOpen, (p) => {
    const channel = protocol.chat.parseChannelOpen(p);
    joined.add(channel.id);
    const picked = pickedChannel === channel.id;
    if (picked) pickedChannel = null;
    manager.addChannel(toTab(channel.id), channel.name, picked);
  });
  // The player's own private chat channel, created by the server.
  dispatcher.on(op.PrivateChannelCreate, (p) => {
    const channel = protocol.chat.parseChannelOpen(p);
    joined.add(channel.id);
    manager.addChannel(toTab(channel.id), channel.name, true);
  });
  dispatcher.on(op.PrivateChannelOpen, (p) => {
    manager.openPrivateChannel(protocol.chat.parsePrivateChannelOpen(p), true);
  });
  dispatcher.on(op.ChannelClose, (p) => {
    const serverId = protocol.chat.parseChannelClose(p);
    joined.delete(serverId);
    manager.removeChannel(toTab(serverId));
  });
  // Join the tabs shown from login, so talk in them reaches the server and
  // the server relays the channel to this player.
  const joins = new Set(protocol.chat.publicChannels.map(channel => channel.id));
  // A reconnect finds the character still in the game: then the server tells nothing of the channels it is in.
  if (opts.before) for (const { id } of manager.channelList) if (manager.isServerChannel(id)) joins.add(toServer(id));
  for (const id of joins) send(protocol.chat.buildOpenChannel(id), false);
  // One that no longer exists, or that the character has left, gets no answer: its tab would take text and send it nowhere.
  const unanswered = setTimeout(() => {
    if (!opts.before || !protocol.chat.leavesChannelsOnConnect || client.getState() !== 'in_game') return;
    for (const { id } of manager.channelList) if (manager.isServerChannel(id) && !joined.has(toServer(id))) manager.removeChannel(id);
  }, JOIN_MS);

  let lastTextKind: TextMessageKind | null = null;
  dispatcher.on(op.TextMessage, (p) => {
    const { messageClass, text, restartSeconds, itemUse, cannotUse } = protocol.chat.parseTextMessage(p);
    if (itemUse) noteHotkeyUse(itemUse);
    lastTextKind = messageClass;
    if ((messageClass === 'statusSmall' || itemUse) && opts.onUseAnswer?.(!!cannotUse)) return;
    if (isLookText(messageClass, text) && opts.onLook?.(text)) return;
    const route = routeServerText(messageClass, text);
    if (restartSeconds !== undefined) gameMessages.restart(restartSeconds);
    else if (route.notice) gameMessages.show(messageClass, text, true);
    if (opts.onSmallStatus && protocol.chat.isMoveRefusal(messageClass, text)) opts.onSmallStatus(text);
    const attacker = protocol.chat.damageAttacker(messageClass, text);
    if (attacker) opts.onHitBy?.(attacker);
    if (messageClass === 'eventAdvance' && text === 'You are dead.') {
      try {
        opts.onDeathMessage?.();
      } catch (e) {
        debugConsole?.warn('[jamera] death handler failed:', e instanceof Error ? e.message : e);
      }
    }
    if (!route.history) return;
    // Two monsters can drop exactly the same things. Keep both records even when the overlay combines them.
    if (route.notice && (messageClass !== 'infoDescription' || isLookText(messageClass, text))) {
      const lines = manager.getChannel(SERVER_LOG_CHANNEL_ID)?.messages ?? [];
      const last = lines[lines.length - 1];
      if (last?.system && last.text === text && Date.now() - last.timestamp < REPEATED_NOTICE_MS) return;
    }
    manager.handleMessage({
      senderName: 'Server',
      system: true,
      messageType: 'say',
      text,
      timestamp: Date.now(),
      ...(route.preview ? { announcement: isImportant(messageClass) } : { inPreview: false }),
    });
  });

  return {
    manager,
    fullView: presentation.fullView,
    presentation,
    setNpcContext: (ctx) => presentation.setNpcContext(ctx),
    showGameMessage: (messageClass, text) => gameMessages.show(messageClass, text),
    afterSmallStatus: () => dispatcher.previousOpcode === op.TextMessage && lastTextKind === 'statusSmall',
    lastAnswer: name => {
      if (!talk.partners.includes(name)) return null;
      const said = manager.getChannel(NPC_CHANNEL_ID)?.messages.filter(line => line.fromNpc && line.senderName === name) ?? [];
      return said.length ? said[said.length - 1].text : null;
    },
    destroy: () => {
      dispatcher.off(op.CreatureSpeak);
      dispatcher.off(op.ChannelOpen);
      dispatcher.off(op.PrivateChannelCreate);
      dispatcher.off(op.PrivateChannelOpen);
      dispatcher.off(op.ChannelClose);
      dispatcher.off(op.TextMessage);
      clearInterval(stopFollowing);
      clearTimeout(unanswered);
      talk.destroy();
      presentation.destroy();
      gameMessages.destroy();
    },
  };
}
