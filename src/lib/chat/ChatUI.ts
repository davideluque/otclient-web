import { DEFAULT_CHANNEL_ID, GUILD_CHANNEL_TAB_ID, isLocalChannel, NPC_CHANNEL_ID, SERVER_LOG_CHANNEL_ID, type ChatManager } from './ChatManager';
import { isGreeting, opensOrEnds } from './npcTalk';
import type { GameProtocol } from '../net/common/types';
import type { OutputPacket } from '../net/common/OutputPacket';
import { buildMessageRow, makeSpan } from './chatDom';

export type SendPacketFn = (packet: OutputPacket) => void;

/**
 * Creates the chat UI DOM elements and wires them to the ChatManager.
 * Returns the root element to append to the document.
 */
export interface ChatUIOptions {
  /**
   * Renders a ✕ button at the right of the tab strip and invokes this
   * when it's pressed. The host owns what "close" means (the jamera
   * binding hides the panel; menu → Chat reopens); without the option
   * the button isn't rendered.
   */
  onClose?: () => void;
}

export interface ChatUIHandle {
  readonly el: HTMLElement;
  destroy(): void;
}

export function createChatUI(
  chatManager: ChatManager,
  protocol: GameProtocol,
  sendPacket: SendPacketFn,
  opts: ChatUIOptions = {},
): ChatUIHandle {
  const root = document.createElement('div');
  root.id = 'chat-ui';
  root.innerHTML = `
    <div class="chat-tabs-row">
      <div class="chat-tabs" id="chat-tabs"></div>
      <button class="chat-close" title="Close chat" aria-label="Close chat">✕</button>
    </div>
    <div class="chat-messages" id="chat-messages"></div>
    <div class="chat-input-row">
      <input type="text" id="chat-input" placeholder="Type a message..." autocomplete="off" />
      <button id="chat-send">Send</button>
    </div>
  `;

  const style = document.createElement('style');
  style.textContent = `
    #chat-ui {
      position: fixed; bottom: 0; left: 0; right: 0;
      background: rgba(0, 0, 0, 0.85); color: #e0e0e0;
      font-family: system-ui, sans-serif; font-size: 0.76rem;
      display: flex; flex-direction: column;
      z-index: 20; border-top: 1px solid #333;
      padding: 0 var(--game-inset-right, env(safe-area-inset-right, 0px)) var(--game-inset-bottom, env(safe-area-inset-bottom, 0px)) var(--game-inset-left, env(safe-area-inset-left, 0px));
    }
    .chat-tabs-row {
      display: flex; align-items: center;
      border-bottom: 1px solid #333; flex-shrink: 0;
    }
    .chat-tabs {
      display: flex; padding: calc(4*var(--px)) calc(8*var(--px)); overflow-x: auto;
      flex: 1; min-width: 0;
    }
    /* Sibling margins stand in for flex gap, which the TV's Chromium 79 ignores. */
    .chat-tabs > * + * { margin-left: 2px; }
    .chat-tabs button {
      background: #222; color: #aaa; border: 1px solid #444;
      border-radius: calc(4*var(--px)) calc(4*var(--px)) 0 0; padding: calc(4*var(--px)) calc(12*var(--px)); cursor: pointer;
      font-size: 0.75rem; white-space: nowrap;
    }
    .chat-tabs button.active { background: #333; color: #fff; border-bottom-color: #333; }
    .chat-tabs button.unread { color: #9a9a9a; }
    .chat-close {
      background: none; border: none; color: #888;
      font-size: 0.95rem; padding: calc(4*var(--px)) calc(12*var(--px)); cursor: pointer;
      flex-shrink: 0;
    }
    :where(html:not(.pad-input)) .chat-close:hover { color: #fff; }
    .chat-close:active { color: #fff; }
    /* Fixed compact height — roughly four message lines. The panel must
       not grow/shrink with whichever channel happens to be active; on a
       phone a content-driven height makes the whole panel jump on every
       tab switch and bury the joystick when a channel is busy. */
    .chat-messages {
      height: 6.5em; flex: none; overflow-y: auto; padding: calc(6*var(--px)) calc(8*var(--px));
    }
    .chat-messages .msg { margin: 2px 0; line-height: 1.4; }
    .chat-messages .msg .text { color: #ddd; }
    .chat-messages .msg .timestamp { color: #555; font-size: 0.7rem; margin-right: calc(4*var(--px)); }
    .chat-input-row {
      display: flex; padding: calc(4*var(--px)) calc(8*var(--px)); flex-shrink: 0;
    }
    .chat-input-row > * + * { margin-left: calc(4*var(--px)); }
    #chat-input {
      flex: 1; background: #111; color: #eee; border: 1px solid #444;
      border-radius: calc(4*var(--px)); padding: calc(6*var(--px)) calc(8*var(--px));
      /* 16px minimum: iOS pinch-zooms the page on focusing any smaller
         input and stays zoomed — same bug as the login form. */
      font-size: calc(16*var(--px));
      outline: none;
    }
    #chat-input:focus { border-color: #9a9a9a; }
    #chat-send {
      background: #2e2e2e; color: #fff; border: 1px solid #777;
      border-radius: calc(4*var(--px)); padding: calc(6*var(--px)) calc(12*var(--px)); cursor: pointer;
      font-size: 0.85rem;
    }
  `;
  root.prepend(style);

  const tabsEl = root.querySelector('#chat-tabs') as HTMLElement;
  const messagesEl = root.querySelector('#chat-messages') as HTMLElement;
  const inputEl = root.querySelector('#chat-input') as HTMLInputElement;
  const sendBtn = root.querySelector('#chat-send') as HTMLButtonElement;
  const closeBtn = root.querySelector('.chat-close') as HTMLButtonElement;

  if (opts.onClose) {
    closeBtn.addEventListener('click', opts.onClose);
  } else {
    closeBtn.style.display = 'none';
  }

  function renderTabs() {
    tabsEl.innerHTML = '';
    for (const channel of chatManager.channelList) {
      const btn = document.createElement('button');
      btn.textContent = channel.name;
      if (channel.id === chatManager.activeChannelId) btn.classList.add('active');
      btn.addEventListener('click', () => {
        chatManager.setActiveChannel(channel.id);
        renderTabs();
        renderMessages();
      });
      tabsEl.appendChild(btn);
    }
  }

  function renderMessages() {
    const channel = chatManager.activeChannel;
    if (!channel) return;

    messagesEl.replaceChildren();
    for (const msg of channel.messages) {
      messagesEl.appendChild(buildMessageRow(msg));
    }
    messagesEl.scrollTop = messagesEl.scrollHeight;
  }

  function handleSend() {
    const text = inputEl.value.trim();
    if (!text) return;
    inputEl.value = '';
    submitChatInput(chatManager, protocol, sendPacket, text);
  }

  sendBtn.addEventListener('click', handleSend);
  inputEl.addEventListener('keydown', (e) => {
    // A key still held from choosing something else must not send what was written before.
    if (e.key === 'Enter' && !e.repeat) handleSend();
  });

  // Re-render when messages arrive; channel open/close packets refresh tabs.
  const unsubscribeMessages = chatManager.subscribe(() => renderMessages());
  const unsubscribeChannels = chatManager.subscribeChannels(() => {
    renderTabs();
    renderMessages();
  });

  renderTabs();
  renderMessages();

  return {
    el: root,
    destroy: () => {
      unsubscribeMessages();
      unsubscribeChannels();
      root.remove();
    },
  };
}

/**
 * Send one line typed into a chat input: local commands first, then the
 * packet for the active tab. A private tab sends to its player and shows
 * the line there.
 */
export function submitChatInput(
  chatManager: ChatManager,
  protocol: GameProtocol,
  sendPacket: SendPacketFn,
  text: string,
): void {
  if (chatManager.handleLocalCommand(text)) return;
  if (tooFarToTell(chatManager, protocol, text)) return;
  const active = chatManager.activeChannelId, recipient = chatManager.activeChannel?.privateWith;
  const packet = parseCommand(text, active, protocol, recipient);
  if (!packet) return;
  const aloud = recipient === undefined && isLocalChannel(active) && !text.trimStart().startsWith('/');
  if (!aloud) sendPacket(packet);
  else if (active === NPC_CHANNEL_ID) tellNpc(chatManager, protocol, sendPacket, text.trimStart());
  else {
    speak(chatManager, protocol, sendPacket, text.trimStart());
    // What is written in the server's log is said in the normal chat, as in OTClient: there it can be read.
    if (chatManager.activeChannelId === SERVER_LOG_CHANNEL_ID) chatManager.bringToFront(DEFAULT_CHANNEL_ID);
  }
  if (recipient !== undefined && !text.trimStart().startsWith('/')) {
    chatManager.recordOwnPrivateMessage(recipient, text);
  }
}

/** A line for the NPCs that none of them would hear: the player is told, and the line should stay in the field. */
export function tooFarToTell({ activeChannelId, talk }: ChatManager, protocol: GameProtocol, text: string): boolean {
  if (activeChannelId !== NPC_CHANNEL_ID || !protocol.chat.buildSayToNpc || talk.near.length || !text.trim() || text.trimStart().startsWith('/')) return false;
  talk.tooFar();
  return true;
}

/** The coloured words of an NPC say themselves when they are tapped or clicked, as in Tibia. */
export function sayNpcWords(el: HTMLElement, chatManager: ChatManager, protocol: GameProtocol, sendPacket: SendPacketFn): void {
  el.addEventListener('click', event => {
    const word = (event.target as Element).closest('.npc-word')?.textContent;
    if (!word) return;
    event.stopPropagation(); // A tap on these lines opens the chat otherwise.
    if (chatManager.talk.near.length) tellNpc(chatManager, protocol, sendPacket, word); else chatManager.talk.tooFar();
  }, true);
}

/** Says it to the NPCs around and to nobody else, or aloud where the server knows no such thing. */
export function tellNpc(chatManager: ChatManager, protocol: GameProtocol, sendPacket: SendPacketFn, text: string): void {
  const toNpc = protocol.chat.buildSayToNpc?.(text);
  sendPacket(toNpc ?? protocol.chat.buildSay(text));
  if (toNpc) chatManager.recordOwnToNpc(text);
  chatManager.talk.said(text);
}

/**
 * Says it to everybody around, NPCs included. During a talk with an NPC it goes to the NPC alone: in the tab of that talk,
 * and with a second greeting, which leads back to that tab. A greeting reaches the NPCs first: greeted that way they no
 * longer listen to the "hi" said aloud, and answer once.
 */
export function speak(chatManager: ChatManager, protocol: GameProtocol, sendPacket: SendPacketFn, text: string): void {
  const { chat } = protocol, { talk } = chatManager;
  if (chat.buildSayToNpc && talk.partners.length && (chatManager.activeChannelId === NPC_CHANNEL_ID || isGreeting(text))) {
    tellNpc(chatManager, protocol, sendPacket, text);
    chatManager.bringToFront(NPC_CHANNEL_ID);
    return;
  }
  if (chat.buildSayToNpc && talk.near.length && opensOrEnds(text)) sendPacket(chat.buildSayToNpc(text));
  sendPacket(chat.buildSay(text));
  talk.said(text);
}

/**
 * Parse chat commands:
 * - /w Name msg → private message to Name
 * - /whisper Name msg → private message to Name (alias for /w)
 * - /whisper msg (single word) → local whisper speech
 * - /yell msg → yell speech
 *
 * Ambiguity note: `/whisper Name msg` is treated as private — preserving the
 * "/whisper Name msg" command contract — so a multi-word local whisper must
 * be sent without the `/whisper` prefix.
 *
 * Unknown commands: any input starting with `/` that doesn't match a known
 * command above returns null (silent no-op). This prevents typo-driven
 * privacy leaks — e.g. `/wAlice secret` (missing space) or `/pm Bob secret`
 * would otherwise fall through to the public Say/channel branch.
 *
 * Leading whitespace is stripped before any prefix matching so callers can't
 * accidentally bypass the slash-command guards by passing `"  /w Alice hi"`
 * — `String.prototype.trimStart` covers Unicode whitespace per the spec.
 */
export function parseCommand(
  text: string,
  activeChannelId: number,
  protocol: GameProtocol,
  privateRecipient?: string,
): OutputPacket | null {
  text = text.trimStart();

  if (text.startsWith('/w ')) {
    return parsePrivateOrNull(text.slice(3), protocol);
  }

  if (text.startsWith('/whisper ')) {
    const whisperText = text.slice(9).trimStart();
    const privateMessage = parseRecipientAndMessage(whisperText);
    if (privateMessage) {
      return protocol.chat.buildPrivateMessage(privateMessage.recipientName, privateMessage.message);
    }
    return protocol.chat.buildWhisper(whisperText);
  }

  if (text.startsWith('/yell ')) {
    return protocol.chat.buildYell(text.slice(6));
  }

  // Any other slash input is an unrecognised command — drop it rather than
  // leak intended-private text to the public channel.
  if (text.startsWith('/')) {
    return null;
  }

  if (privateRecipient !== undefined) {
    return protocol.chat.buildPrivateMessage(privateRecipient, text);
  }
  if (isLocalChannel(activeChannelId)) {
    return protocol.chat.buildSay(text);
  }
  const channelId = activeChannelId === GUILD_CHANNEL_TAB_ID ? protocol.chat.guildChannelId : activeChannelId;
  return protocol.chat.buildChannelMessage(channelId, text);
}

function parsePrivateOrNull(rest: string, protocol: GameProtocol): OutputPacket | null {
  const privateMessage = parseRecipientAndMessage(rest);
  if (!privateMessage) return null;
  return protocol.chat.buildPrivateMessage(privateMessage.recipientName, privateMessage.message);
}

function parseRecipientAndMessage(text: string): { recipientName: string; message: string } | null {
  const match = text.trimStart().match(/^(\S+)\s+(.+)$/);
  if (!match) return null;
  return { recipientName: match[1], message: match[2] };
}

// Re-export for tests that import makeSpan via ChatUI.
export { makeSpan };
