import '../ui/gamePanel.css';
import type { TextMessageKind } from '../net/common/types';
import { IMPORTANT_MAX, isImportant, isLookText, NOTICE_MAX } from '../chat/serverTextRouting';
import { radius, space, zIndex } from '../ui/tokens';
import { VIEWPORT_EVENT } from './viewport';

export interface GameMessageOverlayHandle {
  /** The line at the bottom. */
  readonly el: HTMLElement;
  /** What the player looked at, in the middle. */
  readonly look: HTMLElement;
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
function messageTtl(important: boolean, text: string): number {
  if (important) return Math.max(IMPORTANT_MIN_MS, 1500 + text.length * 55);
  return text.length <= NOTICE_MAX ? MESSAGE_TTL_MS : readingTime(text);
}
const readingTime = (text: string): number => Math.min(READ_MAX_MS, Math.max(READ_MIN_MS, 1500 + text.length * 70));
/** A long book gets smaller letters until all of it fits, as far as they can still be read. */
const LETTERS = [1, .85, .72, .6];

function ensureStyles(): void {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = `
    .game-message-overlay, .look-text { position: fixed; left: 50%; z-index: ${zIndex.hud}; display: flex; flex-direction: column; align-items: center; pointer-events: none; text-align: center; }
    /* White at the bottom, in the letters of the headings, with the dark edge of the names in the world. */
    .game-message-overlay {
      bottom: calc(21vh + var(--game-inset-bottom, env(safe-area-inset-bottom, 0px))); transform: translateX(-50%);
      width: min(86vw, 560*var(--px)); font: 700 calc(16*var(--px))/1.3 var(--gp-title-font);
    }
    .look-text .message, .game-message-overlay .message {
      max-width: 100%; box-sizing: border-box; animation: game-message-in 120ms ease-out;
      text-shadow: 1px 0 #000, -1px 0 #000, 0 1px #000, 0 -1px #000, 1px 1px #000, -1px -1px #000, 1px -1px #000, -1px 1px #000, 0 0 5px #000;
    }
    .game-message-overlay .message { padding: ${space.xs}px ${space.md}px; color: #fff; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    /* Big screen: over the row of what R3 does and of the pad's own notes (hud.css). */
    .tv-layout .game-message-overlay {
      bottom: calc(max(var(--game-inset-bottom, 0px), 20 * var(--gp-u)) + 44 * var(--gp-u)); width: calc(560 * var(--gp-u)); font-size: calc(22 * var(--gp-u));
    }
    @media (max-width: 700px) { .tv-layout .game-message-overlay { width: 86vw; bottom: 45vh; font-size: calc(15*var(--px)); } }
    /* Green in the middle, as in Tibia (#952). --letters is smaller for a text that would not fit. */
    .look-text { top: 50%; transform: translate(-50%,-50%); width: min(86vw, 640*var(--px)); --size: calc(15*var(--px)); font: 700 var(--size)/1.35 var(--gp-font); }
    .tv-layout .look-text { width: min(86vw, 760 * var(--gp-u)); --size: calc(20 * var(--gp-u)); }
    @media (max-width: 700px) { .tv-layout .look-text { --size: calc(15*var(--px)); } }
    .look-text .message {
      --most: 62vh; font-size: max(11px, calc(var(--size) * var(--letters, 1))); max-height: var(--most); overflow: hidden; color: #7dff7d;
      padding: ${space.sm}px ${space.lg}px; background: rgba(0,0,0,.4); border-radius: ${radius.md}px; white-space: pre-wrap; overflow-wrap: break-word; overflow-wrap: anywhere;
    }
    .look-text .message.long { background: rgba(0,0,0,.74); }
    .look-text .rest { margin-top: 4px; padding: 2px ${space.lg}px; font-size: max(11px, calc(var(--size) * .8)); color: #fff; background: rgba(0,0,0,.74); border-radius: ${radius.md}px; }
    .game-message-overlay .warning { color: #ff6961; }
    .game-message-overlay .info { color: #7dff7d; }
    /* The game's own longer notes stand nowhere else, so they are shown in full. */
    .game-message-overlay .message.long { white-space: normal; overflow-wrap: break-word; overflow-wrap: anywhere; }
    /* Over a long green text its own ground keeps it readable. */
    .game-message-overlay .message.over { background: rgba(0,0,0,.88); }
    .game-message-overlay .message.important { border: 1px solid var(--gp-gold); background: rgba(0,0,0,0.8); }
    @keyframes game-message-in { from { opacity: 0; transform: translateY(calc(4*var(--px))); } }
  `;
  document.head.appendChild(style);
}

function classNameFor(messageClass: TextMessageKind): string {
  if (messageClass === 'warning') return ' warning';
  return messageClass === 'infoDescription' ? ' info' : '';
}

function overlap(a: DOMRect, b: DOMRect): boolean {
  return a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
}

/**
 * What the player looks at or reads stands green in the middle until the next one or
 * until it was long enough to read (#952). Everything else is one message at the
 * bottom of the screen: the next one takes its place (#773).
 * Important ones come one after the other instead, and a refusal does not push
 * them away; it is in the chat (#853). It stands on the Talk panel or the chat preview when it would cover them.
 */
export function createGameMessageOverlay(parent: HTMLElement = document.body): GameMessageOverlayHandle {
  ensureStyles();
  const el = document.createElement('div');
  el.className = 'game-message-overlay';
  el.setAttribute('aria-live', 'polite');
  const look = document.createElement('div');
  look.className = 'look-text';
  look.setAttribute('aria-live', 'polite');
  parent.append(look, el); // Short news stands on a long text, never under it.
  let lookTimer: ReturnType<typeof setTimeout> | undefined;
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

  // A phone was turned, or its chat opened.
  function resized(): void {
    const text = look.querySelector<HTMLElement>('.message');
    if (text) fit(text);
    if (el.firstElementChild) place(el.firstElementChild);
  }
  window.addEventListener(VIEWPORT_EVENT, resized);

  return {
    el,
    look,
    show: (messageClass, text, inChat = false) => {
      if (isLookText(messageClass, text)) { drawLook(text); return; }
      const next = holding;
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
      clearTimeout(timer); clearTimeout(lookTimer);
      window.removeEventListener(VIEWPORT_EVENT, resized);
      el.remove(); look.remove();
    },
  };

  function drawLook(text: string): void {
    const message = document.createElement('div');
    message.className = 'message' + (text.length > IMPORTANT_MAX ? ' long' : '');
    message.textContent = text;
    look.replaceChildren(message);
    fit(message);
    if (el.firstElementChild) place(el.firstElementChild);
    clearTimeout(lookTimer);
    lookTimer = setTimeout(() => { look.replaceChildren(); }, readingTime(text));
  }

  function fit(message: HTMLElement): void {
    look.querySelector('.rest')?.remove();
    const fits = LETTERS.some(letters => {
      message.style.setProperty('--letters', String(letters));
      return message.scrollHeight <= message.clientHeight + 1;
    });
    // Smaller letters nobody could read, so it says where the rest is.
    if (!fits) look.append(Object.assign(document.createElement('div'), { className: 'rest', textContent: 'All of it is in the chat, under Server Log.' }));
  }

  /** Up from its usual place, over whatever it would cover there. Some screens hang it from the top, some from the bottom. */
  function place(message: Element): void {
    el.style.margin = '';
    const talk = document.querySelector('.npc-talk:not([hidden]),.phrase-bar'), box = message.getBoundingClientRect();
    // The chat, the bodies being looted and the lines of the controller.
    const under = talk ? [talk] : [...document.querySelectorAll('.chat-glance-stack,.loot-row:not([hidden]),.controller-hud-notes > *,.controller-r3')]
      .filter(other => getComputedStyle(other).visibility !== 'hidden' && overlap(box, other.getBoundingClientRect()));
    const up = Math.round(box.bottom - Math.min(...under.map(other => other.getBoundingClientRect().top))) + 8;
    if (under.length && up > 0) el.style.margin = `${-up}px 0 ${up}px`;
    const read = look.querySelector('.message');
    message.classList.toggle('over', !!read && overlap(message.getBoundingClientRect(), read.getBoundingClientRect()));
  }

  function draw(messageClass: TextMessageKind, text: string): void {
    const important = isImportant(messageClass);
    holding = important;
    const message = document.createElement('div');
    message.className = `message${classNameFor(messageClass)}${text.length > NOTICE_MAX || text.includes('\n') ? ' long' : ''}${important ? ' important' : ''}`;
    message.textContent = text;
    el.replaceChildren(message);
    place(message);
    clearTimeout(timer);
    timer = setTimeout(clear, messageTtl(important, text));
  }
}
