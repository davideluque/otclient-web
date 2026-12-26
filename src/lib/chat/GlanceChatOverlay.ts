import '../ui/gamePanel.css';
import { DEFAULT_CHANNEL_ID, NPC_CHANNEL_ID, SERVER_LOG_CHANNEL_ID, type Channel, type ChatManager } from './ChatManager';
import type { ChatMessage } from '../net/common/types';
import { buildMessageRow, isPersistentGlanceMessage } from './chatDom';

export interface GlanceChatOverlayHandle {
  readonly el: HTMLElement;
  readonly buttonEl: HTMLButtonElement;
  render(): void;
  destroy(): void;
}

const STYLE_ID = 'glance-chat-style';
const GLANCE_MAX = 3;
/** Lines that stay in view on the big screen; what does not fit whole is left out. */
const STAY_MAX = 5;
/** Without "Keep chat in view" the preview on the big screen goes away this long after its last line. */
export const GLANCE_IDLE_MS = 8000;
/** Older speech does not come back beside a new line. */
const CONVERSATION_MS = 60_000;

const FADES_KEY = 'jamera.chat.fades';
const root = document.documentElement;
/** Settings → Display → Keep chat in view (#808), for the big screen. */
export const chatStaysInView = (): boolean => !root.classList.contains('chat-fades');
export function keepChatInView(on: boolean): void {
  root.classList.toggle('chat-fades', !on);
  try { localStorage.setItem(FADES_KEY, on ? 'off' : 'on'); } catch { /* Session only. */ }
}
try { root.classList.toggle('chat-fades', localStorage.getItem(FADES_KEY) === 'on'); } catch { /* Storage is optional. */ }

function ensureStyles(): void {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = `
    .chat-glance-stack {
      position: fixed; z-index: 19; pointer-events: auto;
      display: flex; flex-direction: column-reverse; /* The newest line comes first. */
      max-width: min(58vw, 280*var(--px));
      font-family: system-ui, sans-serif; font-size: 0.72rem;
      user-select: none;
    }
    /* Sibling margins stand in for flex gap, which the TV's Chromium 79 ignores. */
    .chat-glance-stack > * + * { margin-bottom: 3px; }
    @media (orientation: portrait) {
      .chat-glance-stack {
        left: calc(8*var(--px) + var(--game-inset-left, env(safe-area-inset-left, 0px)));
        bottom: calc(148*var(--px) + var(--game-inset-bottom, env(safe-area-inset-bottom, 0px)));
      }
    }
    @media (orientation: landscape) {
      .chat-glance-stack {
        left: calc(8*var(--px) + var(--game-inset-left, env(safe-area-inset-left, 0px)));
        top: calc(52*var(--px) + var(--game-inset-top, env(safe-area-inset-top, 0px)));
        bottom: auto;
      }
      /* Below the condition icons, beside the minimap. */
      .hud-has-facts .chat-glance-stack {
        left: calc(104*var(--px) + var(--game-inset-left, env(safe-area-inset-left, 0px)));
        top: calc(118*var(--px) + var(--game-inset-top, env(safe-area-inset-top, 0px)));
      }
    }
    .chat-glance-msg {
      background: rgba(0,0,0,0.55); color: #e8e8e8;
      border-radius: calc(8*var(--px)); padding: calc(4*var(--px)) calc(8*var(--px)); line-height: 1.35;
      pointer-events: auto; cursor: pointer;
      backdrop-filter: blur(4px);
    }
    .chat-glance-msg .timestamp { color: #666; font-size: max(var(--readable), .65rem); margin-right: calc(4*var(--px)); }
    .chat-glance-msg.faded { opacity: 0.45; }
    .chat-glance-msg.persistent { opacity: 0.92; }
    .chat-open-btn {
      position: fixed; z-index: 19;
      width: calc(44*var(--px)); height: calc(44*var(--px)); min-width: calc(44*var(--px)); min-height: calc(44*var(--px));
      border-radius: calc(10*var(--px)); border: 1px solid #777;
      background: rgba(22,22,22,0.88); color: #e0e0e0;
      font-size: 1.1rem; cursor: pointer; touch-action: manipulation;
    }
    @media (orientation: portrait) {
      .chat-open-btn {
        left: calc(8*var(--px) + var(--game-inset-left, env(safe-area-inset-left, 0px)));
        bottom: calc(96*var(--px) + var(--game-inset-bottom, env(safe-area-inset-bottom, 0px)));
      }
    }
    @media (orientation: landscape) {
      .chat-open-btn {
        left: calc(8*var(--px) + var(--game-inset-left, env(safe-area-inset-left, 0px)));
        bottom: calc(8*var(--px) + var(--game-inset-bottom, env(safe-area-inset-bottom, 0px)));
      }
    }
    .chat-open-btn .badge {
      position: absolute; top: calc(-4*var(--px)); right: calc(-4*var(--px));
      min-width: calc(18*var(--px)); height: calc(18*var(--px)); padding: 0 calc(4*var(--px));
      border-radius: calc(9*var(--px)); background: #d9534f; color: #fff;
      font-size: max(var(--readable), .65rem); font-weight: 700; line-height: calc(18*var(--px));
      text-align: center; display: none;
    }
    .chat-open-btn.has-unread .badge { display: block; }
    /* Big screen (#693, #808): plain lines on a soft shade in the corner, at most seven rows high. The lines fill it from
       the bottom, and the first that does not fit whole wraps to a next column, out of sight. */
    .tv-layout .chat-glance-stack {
      left: var(--glance-left); bottom: max(var(--game-inset-bottom, 0px), calc(20 * var(--gp-u))); top: auto;
      box-sizing: border-box; width: var(--glance-width); max-width: none; padding: calc(8 * var(--gp-u)) 0 calc(8 * var(--gp-u)) calc(14 * var(--gp-u));
      background: linear-gradient(90deg, rgba(18,12,8,.8), rgba(18,12,8,0)); border-left: 3px solid var(--gp-frame);
      font: 600 calc(18 * var(--gp-u))/1.3 var(--gp-font); text-shadow: 0 1px 2px #000; transition: opacity .2s;
      flex-wrap: wrap; max-height: calc(9.1em + 32 * var(--gp-u)); overflow: hidden; contain: layout paint;
    }
    /* Room for the line that says what R3 does (gamepad/hud.css), also while it is empty: the chat never jumps. */
    .tv-layout.pad-input .chat-glance-stack, .tv-layout.computer .chat-glance-stack { bottom: calc(max(var(--game-inset-bottom, 0px), 20 * var(--gp-u)) + calc(34 * var(--gp-u)) + 10 * var(--gp-u)); }
    .tv-layout .chat-glance-stack:empty { display: none; }
    /* Play goes on under a panel, but its lines would stick out from behind it. */
    .tv-modal-open.tv-layout .chat-glance-stack { visibility: hidden; }
    .tv-layout.chat-fades .chat-glance-stack.idle { opacity: 0; visibility: hidden; transition: opacity .8s, visibility 0s .8s; }
    /* Quick phrases: read what the others say while you answer. */
    .tv-modal-open.tv-layout.phrases-open .chat-glance-stack.chat-glance-stack { opacity: 1; visibility: visible; transition: none; }
    .tv-layout .chat-glance-stack > * + * { margin-bottom: calc(4 * var(--gp-u)); }
    .tv-layout .chat-glance-msg, .tv-layout .chat-glance-msg.faded, .tv-layout .chat-glance-msg.persistent {
      background: none; color: var(--gp-text); border-radius: 0; box-sizing: border-box; padding: 0 calc(14 * var(--gp-u)) 0 0; line-height: inherit; opacity: 1; backdrop-filter: none;
      flex: none; width: 100%; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 4; overflow: hidden; overflow-wrap: break-word; overflow-wrap: anywhere;
    }
    .tv-layout .chat-glance-msg .timestamp { display: none; }
  `;
  document.head.appendChild(style);
}

export interface GlanceChatOverlayOptions {
  chatManager: ChatManager;
  onOpenQuick: () => void;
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

  const buttonEl = document.createElement('button');
  buttonEl.type = 'button';
  buttonEl.className = 'chat-open-btn';
  buttonEl.setAttribute('aria-label', 'Open chat');
  buttonEl.innerHTML = '💬<span class="badge" aria-hidden="true"></span>';
  parent.appendChild(buttonEl);

  const badgeEl = buttonEl.querySelector('.badge') as HTMLElement;

  const openQuick = (): void => opts.onOpenQuick();
  stack.addEventListener('click', openQuick);
  buttonEl.addEventListener('click', openQuick);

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
    if (isDefault) add(opts.chatManager.getChannel(NPC_CHANNEL_ID)?.messages, msg => !msg.toNpc);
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
    const recent = !channel ? [] : root.classList.contains('tv-layout') && chatStaysInView() ? latest(channel) : current(channel);
    // A hit in a fight is a message too, but not one of these: then the page stays as it is.
    if (recent.length !== shown.length || recent.some((msg, i) => msg !== shown[i])) {
      shown = recent;
      stack.replaceChildren(...recent.map((msg, i) => {
        const row = buildMessageRow(msg, 'chat-glance-msg');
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
      clearTimeout(idleTimer);
      stack.remove();
      buttonEl.remove();
    },
  };
}
