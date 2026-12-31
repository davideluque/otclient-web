import '../ui/gamePanel.css';
import { createIcon } from '../ui/icon';
import { DEFAULT_CHANNEL_ID, NPC_CHANNEL_ID, SERVER_LOG_CHANNEL_ID, type Channel, type ChatManager } from './ChatManager';
import type { ChatMessage } from '../net/common/types';
import { isPersistentGlanceMessage } from './chatDom';
import { createMessageMenu, type MessageMenuOptions } from './messageMenu';

export interface GlanceChatOverlayHandle {
  readonly el: HTMLElement;
  readonly buttonEl: HTMLButtonElement;
  render(): void;
  destroy(): void;
}

const STYLE_ID = 'glance-chat-style';
const CHAT = [{ d: 'M3 4h18v13H10l-5 4v-4H3zM6 8v2h12V8zM6 12v2h8v-2z', evenOdd: true }];
const GLANCE_MAX = 3;
/** Lines that stay in view; what does not fit whole is left out. */
const STAY_MAX = 5;
/** Without "Keep chat in view" the preview goes away this long after its last line. */
export const GLANCE_IDLE_MS = 8000;
/** Older speech does not come back beside a new line. */
const CONVERSATION_MS = 60_000;

const FADES_KEY = 'otclient.chat.fades';
const root = document.documentElement;
/** Settings → Display → Keep chat in view (#808), until the player switches it off. */
export const chatStaysInView = (): boolean => !root.classList.contains('chat-fades');
function choose(fades: string | null): void {
  root.classList.toggle('chat-fades', fades === 'on');
}
export function keepChatInView(on: boolean): void {
  const fades = on ? 'off' : 'on';
  choose(fades);
  try { localStorage.setItem(FADES_KEY, fades); } catch { /* Session only. */ }
}
try { choose(localStorage.getItem(FADES_KEY)); } catch { /* Storage is optional. */ }

function ensureStyles(): void {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = `
    /* Plain lines on a soft shade in the corner (#693, #808), a few rows high. The lines fill it from
       the bottom, and the first that does not fit whole wraps to a next column, out of sight.
       A press on the words opens their chat (#1087). Beside them it goes to the tile below (#1131). */
    .chat-glance-stack {
      -webkit-tap-highlight-color: transparent; pointer-events: none;
      position: fixed; z-index: 19; display: flex; flex-direction: column-reverse; /* The newest line comes first. */ user-select: none;
      left: var(--glance-left); bottom: var(--glance-bottom); color: var(--gp-text);
      box-sizing: border-box; width: var(--glance-width); padding: var(--chat-pad) 0 var(--chat-pad) var(--chat-side);
      background: linear-gradient(90deg, rgba(18,12,8,.8), rgba(18,12,8,0)); border-left: 3px solid var(--gp-frame);
      font: 600 var(--glance-font)/var(--chat-line) var(--gp-font); text-shadow: 0 1px 2px #000; transition: opacity .2s;
      flex-wrap: wrap; max-height: calc(1em * var(--chat-line) * var(--glance-lines) + 2 * var(--chat-pad) + (var(--glance-lines) - 1) * var(--chat-gap)); overflow: hidden; contain: layout paint;
    }
    /* Room for the line that says what R3 does (gamepad/hud.css), also while it is empty: the chat never jumps. */
    .tv-layout.pad-input .chat-glance-stack, .tv-layout.computer .chat-glance-stack { bottom: calc(max(var(--game-inset-bottom, 0px), 20 * var(--gp-u)) + calc(34 * var(--gp-u)) + 10 * var(--gp-u)); }
    .chat-glance-stack:empty { display: none; }
    /* Play goes on under a panel, but its lines would stick out from behind it. */
    .tv-modal-open.tv-layout .chat-glance-stack { visibility: hidden; }
    .chat-fades:not(.phone-strip) .chat-glance-stack.idle { opacity: 0; visibility: hidden; transition: opacity .8s, visibility 0s .8s; }
    /* Quick phrases: read what the others say while you answer. */
    .tv-modal-open.tv-layout.phrases-open .chat-glance-stack.chat-glance-stack { opacity: 1; visibility: visible; transition: none; }
    .chat-glance-stack > * + * { margin-bottom: var(--chat-gap); }
    .chat-glance-msg {
      box-sizing: border-box; padding-right: var(--chat-side);
      flex: none; width: 100%; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 4; overflow: hidden; overflow-wrap: break-word; overflow-wrap: anywhere;
    }
    .chat-glance-msg .timestamp { display: none; }
    html:not(.pad-input) .chat-glance-msg > * { pointer-events: auto; cursor: pointer; touch-action: manipulation; }
    .chat-fades:not(.phone-strip) .chat-glance-stack.idle .chat-glance-msg > * { pointer-events: none; }
    .chat-glance-msg:active { background: var(--gp-selected-fill); }
    .chat-open-btn {
      position: fixed; z-index: 19;
      width: calc(44*var(--px)); height: calc(44*var(--px)); min-width: calc(44*var(--px)); min-height: calc(44*var(--px));
      border-radius: calc(4*var(--px)); border: 2px solid var(--gp-frame); padding: 0;
      background: var(--gp-raised); color: var(--gp-text);
      cursor: pointer; touch-action: manipulation;
    }
    .tv-layout .chat-open-btn { left: calc(8*var(--px) + var(--game-inset-left, 0px)); bottom: calc(8*var(--px) + var(--game-inset-bottom, 0px)); }
    .chat-open-btn .badge {
      position: absolute; top: calc(-4*var(--px)); right: calc(-4*var(--px));
      min-width: calc(18*var(--px)); height: calc(18*var(--px)); padding: 0 calc(4*var(--px));
      border-radius: calc(9*var(--px)); background: var(--gp-gold); color: var(--gp-surface);
      font-size: max(var(--readable), .65rem); font-weight: 700; line-height: calc(18*var(--px));
      text-align: center; display: none;
    }
    .chat-open-btn.has-unread .badge { display: block; }
  `;
  document.head.appendChild(style);
}

export interface GlanceChatOverlayOptions extends MessageMenuOptions {
  chatManager: ChatManager;
  onOpenQuick: (msg?: ChatMessage) => void;
  /** The chat button: it closes the quick chat again. Without it the button only opens. */
  onToggle?: () => void;
  parent?: HTMLElement;
}

export function createGlanceChatOverlay(opts: GlanceChatOverlayOptions): GlanceChatOverlayHandle {
  ensureStyles();
  const parent = opts.parent ?? document.body;

  const stack = document.createElement('div');
  stack.className = 'chat-glance-stack';
  stack.setAttribute('role', 'log');
  stack.setAttribute('aria-label', 'Recent chat messages');
  parent.appendChild(stack);
  const lines = createMessageMenu(stack, opts.chatManager, opts, () => opts.onOpenQuick());
  lines.bind(stack);

  const buttonEl = document.createElement('button');
  buttonEl.type = 'button';
  buttonEl.className = 'chat-open-btn';
  buttonEl.setAttribute('aria-label', 'Open chat');
  buttonEl.innerHTML = '<span class="badge" aria-hidden="true"></span>';
  buttonEl.prepend(createIcon(CHAT, 'button-icon'));
  parent.appendChild(buttonEl);

  const badgeEl = buttonEl.querySelector('.badge') as HTMLElement;

  buttonEl.addEventListener('click', () => (opts.onToggle ?? opts.onOpenQuick)());

  let idleTimer: ReturnType<typeof setTimeout> | undefined;
  let shown: readonly ChatMessage[] = [];
  const age = (msg: ChatMessage) => Date.now() - msg.timestamp;
  /** What people say in the open channel. The Server Log is no conversation: with it open, Default is shown. */
  const talk = (open: Channel): { channel: Channel; isDefault: boolean } => {
    const channel = open.id === SERVER_LOG_CHANNEL_ID ? opts.chatManager.getChannel(DEFAULT_CHANNEL_ID) ?? open : open;
    return { channel, isDefault: channel.id === DEFAULT_CHANNEL_ID };
  };
  const asHeard = (a: ChatMessage, b: ChatMessage) => (a.order ?? 0) - (b.order ?? 0) || a.timestamp - b.timestamp;
  /** The newest `max` lines for this place, with the server's own whatever tab is open. The talk with NPCs is heard with Default, which has a copy of what the player said aloud. */
  const newest = (open: Channel, max: number, newsAge = Infinity): ChatMessage[] => {
    const { channel, isDefault } = talk(open), found: ChatMessage[] = [];
    const add = (messages: readonly ChatMessage[] = [], wanted: (msg: ChatMessage) => boolean = () => true) => {
      for (let i = messages.length - 1, n = 0; i >= 0 && n < max; i--) {
        if (messages[i].inPreview !== false && wanted(messages[i])) { found.push(messages[i]); n++; }
      }
    };
    add(channel.messages);
    add(opts.chatManager.getChannel(SERVER_LOG_CHANNEL_ID)?.messages, msg => isDefault || age(msg) < newsAge);
    if (isDefault) add(opts.chatManager.getChannel(NPC_CHANNEL_ID)?.messages, msg => !msg.toNpc && !found.includes(msg));
    return found.reverse().sort(asHeard);
  };
  const latest = (channel: Channel): ChatMessage[] => newest(channel, STAY_MAX).slice(-STAY_MAX);
  /** The last few lines of what is going on now. While people talk, only the newest server line joins them. */
  const current = (channel: Channel): ChatMessage[] => {
    const lines = newest(channel, GLANCE_MAX, GLANCE_IDLE_MS);
    const talking = lines.some((msg) => !msg.system && age(msg) < GLANCE_IDLE_MS);
    const serverLines = lines.filter((msg) => msg.system);
    const last = serverLines[serverLines.length - 1];
    return (talking ? lines.filter((msg) => msg.system ? msg === last : age(msg) < CONVERSATION_MS) : lines).slice(-GLANCE_MAX);
  };
  const render = (): void => {
    const channel = opts.chatManager.activeChannel;
    const recent = !channel ? [] : chatStaysInView() ? latest(channel) : current(channel);
    // A hit in a fight is a message too, but not one of these: then the page stays as it is.
    if (recent.length !== shown.length || recent.some((msg, i) => msg !== shown[i])) {
      shown = recent;
      stack.replaceChildren(...recent.map((msg, i) => {
        const row = lines.row(msg, 'chat-glance-msg');
        row.onclick = () => opts.onOpenQuick(msg);
        if (isPersistentGlanceMessage(msg)) row.classList.add('persistent');
        else if (i < recent.length - 1) row.classList.add('faded');
        return row;
      }).reverse());
    }

    // Counted from when the last line came: old ones, read elsewhere or of another channel, do not come back.
    const last = recent[recent.length - 1];
    const left = last ? last.timestamp + GLANCE_IDLE_MS - Date.now() : 0;
    clearTimeout(idleTimer);
    stack.classList.toggle('idle', left <= 0);
    if (left > 0) idleTimer = setTimeout(() => stack.classList.add('idle'), left);

    const unread = opts.chatManager.unreadCount;
    badgeEl.textContent = unread > 99 ? '99+' : String(unread);
    buttonEl.classList.toggle('has-unread', unread > 0);
  };

  return {
    el: stack,
    buttonEl,
    render,
    destroy: () => {
      lines.destroy();
      clearTimeout(idleTimer);
      stack.remove();
      buttonEl.remove();
    },
  };
}
