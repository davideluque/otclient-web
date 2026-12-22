import { debugConsole } from '../debugConsole';
import { ChatManager } from '../chat/ChatManager';
import { ChannelListRequests } from '../chat/channelListRequests';
import type { ChatChannelActions } from '../chat/channelPicker';
import { createChatPresentation, type ChatPresentationHandle } from '../chat/ChatPresentation';
import type { NpcChatContext } from '../chat/npcContext';
import type { GameClient } from '../net/common/GameClient';
import type { TextMessageKind } from '../net/common/types';
import { createGameMessageOverlay } from './gameMessageOverlay';
import { loadSpellSlots, spellByWords } from '../spells';

/**
 * Wires the chat stack to a live game session: server speak packets
 * (0xAA) land in the ChatManager, server text messages (0xB4 — login
 * MOTD, status lines) land in the default channel as "Server", channel
 * open/close packets keep tabs in sync, and the input box sends through
 * the client. Registered after registerWireSkips so these handlers
 * override the discard consumers per opcode.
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
  destroy(): void;
}

export interface ChatBindingOptions {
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
  /**
   * Shared channel-list reply queue (the host delivers each ChannelsDialog
   * to it). Without one, the channel picker's request still goes out but
   * nothing hands it the reply.
   */
  channelLists?: ChannelListRequests;
}

const EMERGENCY_SPELL_LIMIT = 3;

export function bindChat(
  client: GameClient,
  parent: HTMLElement = document.body,
  opts: ChatBindingOptions = {},
): ChatBindingHandle {
  const protocol = client.getProtocol();
  const manager = new ChatManager(protocol.chat.publicChannels);
  const gameMessages = createGameMessageOverlay(parent);

  const send = (packet: Parameters<GameClient['send']>[0]): void => {
    try {
      client.send(packet);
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

  // Channels the player picked; only their confirmations switch tabs, not
  // the joins for the login tabs below.
  const requestedOpens = new Set<number>();
  const channelLists = opts.channelLists ?? new ChannelListRequests();
  const channelActions: ChatChannelActions = {
    requestList: (onList) => {
      channelLists.request(() => sendChecked(protocol.chat.buildRequestChannels()), onList);
    },
    open: (channelId) => {
      if (manager.getChannel(channelId) && manager.isServerChannel(channelId)) {
        manager.setActiveChannel(channelId);
        return;
      }
      if (sendChecked(protocol.chat.buildOpenChannel(channelId))) requestedOpens.add(channelId);
    },
    openPrivate: (name) => {
      send(protocol.chat.buildOpenPrivateChannel(name));
    },
    close: (channelId) => {
      if (manager.isServerChannel(channelId)) send(protocol.chat.buildCloseChannel(channelId));
      manager.removeChannel(channelId);
    },
  };

  const presentation = createChatPresentation({
    chatManager: manager,
    protocol,
    sendPacket: send,
    parent,
    channelActions,
    getEmergencySpells: () => loadSpellSlots()
      .slice(0, EMERGENCY_SPELL_LIMIT)
      .map((words) => {
        const def = spellByWords(words);
        return {
          id: words,
          label: def?.name ?? words,
          onCast: () => send(protocol.chat.buildSay(words)),
        };
      }),
  });

  const dispatcher = client.getDispatcher();
  const op = protocol.serverOpcodes;
  dispatcher.on(op.CreatureSpeak, (p) => {
    manager.handleMessage(protocol.chat.parseSpeak(p));
  });
  dispatcher.on(op.ChannelOpen, (p) => {
    const channel = protocol.chat.parseChannelOpen(p);
    manager.addChannel(channel.id, channel.name, requestedOpens.delete(channel.id));
  });
  // The player's own private chat channel, created by the server.
  dispatcher.on(op.PrivateChannelCreate, (p) => {
    const channel = protocol.chat.parseChannelOpen(p);
    manager.addChannel(channel.id, channel.name, true);
  });
  dispatcher.on(op.PrivateChannelOpen, (p) => {
    manager.openPrivateChannel(protocol.chat.parsePrivateChannelOpen(p), true);
  });
  dispatcher.on(op.ChannelClose, (p) => {
    manager.removeChannel(protocol.chat.parseChannelClose(p));
  });
  // Join the tabs shown from login, so talk in them reaches the server and
  // the server relays the channel to this player.
  for (const channel of protocol.chat.publicChannels) send(protocol.chat.buildOpenChannel(channel.id));

  dispatcher.on(op.TextMessage, (p) => {
    const { messageClass, text } = protocol.chat.parseTextMessage(p);
    gameMessages.show(messageClass, text);
    if (opts.onSmallStatus && protocol.chat.isMoveRefusal(messageClass, text)) opts.onSmallStatus(text);
    if (messageClass === 'eventAdvance' && text === 'You are dead.') {
      try {
        opts.onDeathMessage?.();
      } catch (e) {
        debugConsole?.warn('[jamera] death handler failed:', e instanceof Error ? e.message : e);
      }
    }
    manager.handleMessage({
      senderName: 'Server',
      messageType: 'say',
      text,
      timestamp: Date.now(),
    });
  });

  return {
    manager,
    fullView: presentation.fullView,
    presentation,
    setNpcContext: (ctx) => presentation.setNpcContext(ctx),
    showGameMessage: (messageClass, text) => gameMessages.show(messageClass, text),
    destroy: () => {
      dispatcher.off(op.CreatureSpeak);
      dispatcher.off(op.ChannelOpen);
      dispatcher.off(op.PrivateChannelCreate);
      dispatcher.off(op.PrivateChannelOpen);
      dispatcher.off(op.ChannelClose);
      dispatcher.off(op.TextMessage);
      presentation.destroy();
      gameMessages.destroy();
    },
  };
}
