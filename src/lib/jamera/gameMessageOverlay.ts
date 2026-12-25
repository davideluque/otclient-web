import '../ui/gamePanel.css';
import type { TextMessageKind } from '../net/common/types';
import { isImportant, isReadText, NOTICE_MAX } from '../chat/serverTextRouting';
import { font, radius, space, zIndex } from '../ui/tokens';

export interface GameMessageOverlayHandle {
  readonly el: HTMLElement;
  /** `inChat`: the text can be read in the chat too, so a refusal may be left out while important news is shown. */
  show(messageClass: TextMessageKind, text: string, inChat?: boolean): void;
  destroy(): void;
}

const STYLE_ID = 'game-message-overlay-style';
const MESSAGE_TTL_MS = 2000;
/** The same line again within this time of the last one is the same news. */
const REPEAT_MS = 2000;
/** Important news stays longer, and the next one waits for it. */
const IMPORTANT_MIN_MS = 3500;
/** More waiting than this is a flood: the oldest are then only in the chat. */
const MAX_WAITING = 3;
const READ_MIN_MS = 4500;
const READ_MAX_MS = 20000;

/** Long text stays long enough to read from the sofa: a base plus time per character. */
function messageTtl(reading: boolean, important: boolean, text: string): number {
  if (important) return Math.max(IMPORTANT_MIN_MS, 1500 + text.length * 55);
  if (!reading && text.length <= NOTICE_MAX) return MESSAGE_TTL_MS;
  return Math.min(READ_MAX_MS, Math.max(READ_MIN_MS, 1500 + text.length * 70));
}

function ensureStyles(): void {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = `
    .game-message-overlay {
      position: fixed; left: 50%; bottom: calc(21vh + var(--game-inset-bottom, env(safe-area-inset-bottom, 0px)));
      transform: translateX(-50%); z-index: ${zIndex.hud};
      width: min(86vw, 560px); display: flex; flex-direction: column;
      align-items: center; pointer-events: none;
      font-family: ${font.ui}; font-size: 0.76rem; text-align: center;
    }
    .game-message-overlay .message {
      max-width: 100%; padding: ${space.sm}px ${space.lg}px;
      color: #f3f3f3; background: rgba(0,0,0,0.58);
      border-radius: ${radius.md}px; text-shadow: 1px 1px #000;
      box-sizing: border-box; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
      animation: game-message-in 120ms ease-out;
    }
    /* Big screen: over the pad's own notes, between the chat and the spell buttons (hud.css). */
    .tv-layout .game-message-overlay:not(.reading) {
      --large: calc(286 * (max(1, var(--hotkey-k, 1)) - 1) * var(--gp-u)); /* What large hotkeys take (Settings). */
      left: auto; right: calc(max(var(--game-inset-right, 0px), 12 * var(--gp-u)) + 294 * var(--gp-u) + var(--large)); transform: none;
      bottom: calc(max(var(--game-inset-bottom, 0px), 12 * var(--gp-u)) + 104 * var(--gp-u)); width: calc(440 * var(--gp-u) - var(--large));
      font: 700 calc(19 * var(--gp-u))/1.3 var(--gp-font);
    }
    @media (max-width: 700px) {
      .tv-layout .game-message-overlay:not(.reading) { right: 7vw; width: 86vw; bottom: 45vh; font-size: 13px; }
    }
    .game-message-overlay .warning { color: #ff6961; }
    .game-message-overlay .advance { color: #f3f3f3; }
    .game-message-overlay .info { color: #7dff7d; }
    .game-message-overlay .status { color: #e7e7e7; }
    .game-message-overlay .message.reading {
      font-size: 1.05rem; line-height: 1.35; white-space: pre-wrap; overflow-wrap: break-word; overflow-wrap: anywhere;
      max-height: 40vh; overflow: hidden; background: rgba(0,0,0,0.74);
    }
    /* The game's own longer notes stand nowhere else, so they are shown in full. */
    .game-message-overlay .message.long { white-space: normal; overflow-wrap: break-word; overflow-wrap: anywhere; }
    .game-message-overlay .message.important { border: 1px solid var(--gp-gold); background: rgba(0,0,0,0.8); }
    @keyframes game-message-in { from { opacity: 0; transform: translateY(4px); } }
  `;
  document.head.appendChild(style);
}

function classNameFor(messageClass: TextMessageKind): string {
  if (messageClass === 'warning') return 'warning';
  if (messageClass === 'eventAdvance') return 'advance';
  if (messageClass === 'infoDescription') return 'info';
  return 'status';
}

function overlap(a: DOMRect, b: DOMRect): boolean {
  return a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
}

/**
 * One message near the bottom of the screen: the next one takes its place (#773).
 * Important ones come one after the other instead, and a refusal does not push
 * them away; it is in the chat (#853). It stands on the Talk panel or the chat preview when it would cover them.
 */
export function createGameMessageOverlay(parent: HTMLElement = document.body): GameMessageOverlayHandle {
  ensureStyles();
  const el = document.createElement('div');
  el.className = 'game-message-overlay';
  el.setAttribute('aria-live', 'polite');
  parent.appendChild(el);
  let timer: ReturnType<typeof setTimeout> | undefined;
  let last = '';
  let lastAt = -Infinity;

  /** Important messages, and the game's own notes, not shown yet. */
  let waiting: { messageClass: TextMessageKind; text: string }[] = [];
  let holding = false;

  function clear(): void {
    holding = false;
    el.replaceChildren();
    const next = waiting.shift();
    if (next) draw(next.messageClass, next.text);
  }

  return {
    el,
    show: (messageClass, text, inChat = false) => {
      const next = holding && !isReadText(messageClass, text);
      if (next && inChat && !isImportant(messageClass)) return; // Never shown, so the next one is news.
      const key = `${messageClass}\u0000${text}`;
      const now = Date.now();
      const repeated = key === last && now - lastAt < REPEAT_MS;
      last = key;
      lastAt = now;
      if (repeated) return;
      if (next) {
        waiting = [...waiting, { messageClass, text }].slice(-MAX_WAITING);
        return;
      }
      draw(messageClass, text);
    },
    destroy: () => {
      clearTimeout(timer);
      el.remove();
    },
  };

  function draw(messageClass: TextMessageKind, text: string): void {
    const reading = isReadText(messageClass, text), important = isImportant(messageClass);
    holding = important || reading;
    const message = document.createElement('div');
    message.className = `message ${classNameFor(messageClass)}${reading ? ' reading' : text.length > NOTICE_MAX || text.includes('\n') ? ' long' : ''}${important ? ' important' : ''}`;
    message.textContent = text;
    el.classList.toggle('reading', reading);
    el.style.bottom = '';
    el.replaceChildren(message);
    const talk = document.querySelector('.npc-talk:not([hidden]),.phrase-bar');
    // Above the chat and the bodies being looted, whichever it would cover.
    const under = talk ? [talk] : (reading ? [] : [...document.querySelectorAll('.chat-glance-stack,.loot-row:not([hidden])')])
      .filter(other => getComputedStyle(other).visibility !== 'hidden' && overlap(message.getBoundingClientRect(), other.getBoundingClientRect()));
    if (under.length) el.style.bottom = `${Math.round(window.innerHeight - Math.min(...under.map(other => other.getBoundingClientRect().top))) + 8}px`;
    clearTimeout(timer);
    timer = setTimeout(clear, messageTtl(reading, important, text));
  }
}
