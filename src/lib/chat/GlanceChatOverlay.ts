import '../ui/gamePanel.css';
import { DEFAULT_CHANNEL_ID, type ChatManager } from './ChatManager';
import { buildMessageRow, isPersistentGlanceMessage } from './chatDom';

export interface GlanceChatOverlayHandle {
  readonly el: HTMLElement;
  readonly buttonEl: HTMLButtonElement;
  render(): void;
  destroy(): void;
}

const STYLE_ID = 'glance-chat-style';
const GLANCE_MAX = 3;
/** On the big screen the preview goes away this long after its last line. */
export const GLANCE_IDLE_MS = 8000;
/** Older speech does not come back beside a new line. */
const CONVERSATION_MS = 60_000;

function ensureStyles(): void {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = `
    .chat-glance-stack {
      position: fixed; z-index: 19; pointer-events: auto;
      display: flex; flex-direction: column;
      max-width: min(58vw, 280px);
      font-family: system-ui, sans-serif; font-size: 0.72rem;
      user-select: none;
    }
    /* Sibling margins stand in for flex gap, which the TV's Chromium 79 ignores. */
    .chat-glance-stack > * + * { margin-top: 3px; }
    @media (orientation: portrait) {
      .chat-glance-stack {
        left: calc(8px + var(--game-inset-left, env(safe-area-inset-left, 0px)));
        bottom: calc(148px + var(--game-inset-bottom, env(safe-area-inset-bottom, 0px)));
      }
    }
    @media (orientation: landscape) {
      .chat-glance-stack {
        left: calc(8px + var(--game-inset-left, env(safe-area-inset-left, 0px)));
        top: calc(52px + var(--game-inset-top, env(safe-area-inset-top, 0px)));
        bottom: auto;
      }
    }
    .chat-glance-msg {
      background: rgba(0,0,0,0.55); color: #e8e8e8;
      border-radius: 8px; padding: 4px 8px; line-height: 1.35;
      pointer-events: auto; cursor: pointer;
      backdrop-filter: blur(4px);
    }
    .chat-glance-msg .timestamp { color: #666; font-size: 0.65rem; margin-right: 4px; }
    .chat-glance-msg.faded { opacity: 0.45; }
    .chat-glance-msg.persistent { opacity: 0.92; }
    .chat-open-btn {
      position: fixed; z-index: 19;
      width: 44px; height: 44px; min-width: 44px; min-height: 44px;
      border-radius: 10px; border: 1px solid #777;
      background: rgba(22,22,22,0.88); color: #e0e0e0;
      font-size: 1.1rem; cursor: pointer; touch-action: manipulation;
    }
    @media (orientation: portrait) {
      .chat-open-btn {
        left: calc(8px + var(--game-inset-left, env(safe-area-inset-left, 0px)));
        bottom: calc(96px + var(--game-inset-bottom, env(safe-area-inset-bottom, 0px)));
      }
    }
    @media (orientation: landscape) {
      .chat-open-btn {
        left: calc(8px + var(--game-inset-left, env(safe-area-inset-left, 0px)));
        bottom: calc(8px + var(--game-inset-bottom, env(safe-area-inset-bottom, 0px)));
      }
    }
    .chat-open-btn .badge {
      position: absolute; top: -4px; right: -4px;
      min-width: 18px; height: 18px; padding: 0 4px;
      border-radius: 9px; background: #d9534f; color: #fff;
      font-size: 0.65rem; font-weight: 700; line-height: 18px;
      text-align: center; display: none;
    }
    .chat-open-btn.has-unread .badge { display: block; }
    /* Big screen (#693): plain lines on a soft shade, gone when nobody talks. */
    .tv-layout .chat-glance-stack {
      left: max(var(--game-inset-left, 0px), calc(20 * var(--gp-u))); bottom: max(var(--game-inset-bottom, 0px), calc(20 * var(--gp-u))); top: auto;
      box-sizing: border-box; width: max(200px, 410 * var(--gp-u)); max-width: 50vw; padding: calc(8 * var(--gp-u)) calc(14 * var(--gp-u));
      background: linear-gradient(90deg, rgba(18,12,8,.8), rgba(18,12,8,0)); border-left: 3px solid var(--gp-frame);
      font: 600 max(13px, 21 * var(--gp-u))/1.3 var(--gp-font); text-shadow: 0 1px 2px #000; transition: opacity .2s;
    }
    /* Room for the line that says what R3 does (gamepad/hud.css), also while it is empty: the chat never jumps. */
    .tv-layout.pad-input .chat-glance-stack { bottom: calc(max(var(--game-inset-bottom, 0px), 20 * var(--gp-u)) + max(26px, 34 * var(--gp-u)) + 10 * var(--gp-u)); }
    .tv-layout .chat-glance-stack:empty { display: none; }
    .tv-layout .chat-glance-stack.idle { opacity: 0; visibility: hidden; transition: opacity .8s, visibility 0s .8s; }
    .tv-layout .chat-glance-stack > * + * { margin-top: calc(4 * var(--gp-u)); }
    .tv-layout .chat-glance-msg, .tv-layout .chat-glance-msg.faded, .tv-layout .chat-glance-msg.persistent {
      background: none; color: var(--gp-text); border-radius: 0; padding: 0; line-height: inherit; opacity: 1; backdrop-filter: none;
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
  const render = (): void => {
    const channel = opts.chatManager.activeChannel;
    stack.replaceChildren();
    if (!channel) return;

    // The last few lines that belong in the preview, not the last few of
    // everything. While people talk, only the newest server line joins them.
    const age = (msg: { timestamp: number }) => Date.now() - msg.timestamp;
    let lines = channel.messages.filter((msg) => msg.inPreview !== false);
    if (channel.id !== DEFAULT_CHANNEL_ID) {
      // The server's own lines go to Default; news must show whatever tab is open.
      const news = opts.chatManager.getChannel(DEFAULT_CHANNEL_ID)?.messages
        .filter((msg) => msg.system && msg.inPreview !== false && age(msg) < GLANCE_IDLE_MS) ?? [];
      if (news.length) lines = [...lines, ...news].sort((a, b) => a.timestamp - b.timestamp);
    }
    const talking = lines.some((msg) => !msg.system && age(msg) < GLANCE_IDLE_MS);
    const serverLines = lines.filter((msg) => msg.system);
    const newest = serverLines[serverLines.length - 1];
    const recent = (talking ? lines.filter((msg) => msg.system ? msg === newest : age(msg) < CONVERSATION_MS) : lines).slice(-GLANCE_MAX);
    recent.forEach((msg, i) => {
      const row = buildMessageRow(msg, 'chat-glance-msg');
      const newer = recent.length - 1 - i;
      if (isPersistentGlanceMessage(msg)) {
        row.classList.add('persistent');
      } else if (newer >= 1) {
        row.classList.add('faded');
      }
      stack.appendChild(row);
    });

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
