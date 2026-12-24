import type { TextMessageKind } from '../net/common/types';
import { font, radius, space, zIndex } from '../ui/tokens';

export interface GameMessageOverlayHandle {
  readonly el: HTMLElement;
  show(messageClass: TextMessageKind, text: string): void;
  destroy(): void;
}

const STYLE_ID = 'game-message-overlay-style';
const MESSAGE_TTL_MS = 4500;
/** Repeated movement failures stay suppressed until the server goes quiet. */
const DUPLICATE_COOLDOWN_MS = 5000;
const MAX_VISIBLE = 4;
/** Sign and book text the server appends to a Look (item.cpp allowDistRead). */
const READ_TEXT = /(?:You read: |\bwrote(?: on [^:\n]+)?: )/;
const READ_MIN_MS = MESSAGE_TTL_MS;
const READ_MAX_MS = 20000;

function isReadText(messageClass: TextMessageKind, text: string): boolean {
  return messageClass === 'infoDescription' && READ_TEXT.test(text);
}

/** Long enough to read from the sofa: a base plus time per character. */
export function messageTtl(messageClass: TextMessageKind, text: string): number {
  if (!isReadText(messageClass, text)) return MESSAGE_TTL_MS;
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
    /* Sibling margins stand in for flex gap, which the TV's Chromium 79 ignores. */
    .game-message-overlay > * + * { margin-top: ${space.sm}px; }
    .game-message-overlay .message {
      max-width: 100%; padding: ${space.sm}px ${space.lg}px;
      color: #f3f3f3; background: rgba(0,0,0,0.58);
      border-radius: ${radius.md}px; text-shadow: 1px 1px #000;
      animation: game-message-in 120ms ease-out;
    }
    .game-message-overlay .warning { color: #ff6961; }
    .game-message-overlay .advance { color: #f3f3f3; }
    .game-message-overlay .info { color: #7dff7d; }
    .game-message-overlay .status { color: #e7e7e7; }
    .game-message-overlay .message.reading {
      font-size: 1.05rem; line-height: 1.35; white-space: pre-wrap; overflow-wrap: break-word; overflow-wrap: anywhere;
      max-height: 40vh; overflow: hidden; background: rgba(0,0,0,0.74);
    }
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

export function createGameMessageOverlay(parent: HTMLElement = document.body): GameMessageOverlayHandle {
  ensureStyles();
  const el = document.createElement('div');
  el.className = 'game-message-overlay';
  el.setAttribute('aria-live', 'polite');
  parent.appendChild(el);
  const timers = new Map<HTMLElement, ReturnType<typeof setTimeout>>();
  const duplicateCooldowns = new Map<string, ReturnType<typeof setTimeout>>();

  const remove = (message: HTMLElement): void => {
    const timer = timers.get(message);
    if (timer !== undefined) clearTimeout(timer);
    timers.delete(message);
    message.remove();
  };

  return {
    el,
    show: (messageClass, text) => {
      const duplicateKey = `${messageClass}\u0000${text}`;
      const existingCooldown = duplicateCooldowns.get(duplicateKey);
      if (existingCooldown !== undefined) clearTimeout(existingCooldown);
      duplicateCooldowns.set(duplicateKey, setTimeout(() => {
        duplicateCooldowns.delete(duplicateKey);
      }, DUPLICATE_COOLDOWN_MS));
      if (existingCooldown !== undefined) return;
      const message = document.createElement('div');
      const ttl = messageTtl(messageClass, text);
      message.className = `message ${classNameFor(messageClass)}${isReadText(messageClass, text) ? ' reading' : ''}`;
      message.textContent = text;
      el.appendChild(message);
      while (el.children.length > MAX_VISIBLE) remove(el.firstElementChild as HTMLElement);
      timers.set(message, setTimeout(() => remove(message), ttl));
    },
    destroy: () => {
      for (const timer of timers.values()) clearTimeout(timer);
      timers.clear();
      for (const timer of duplicateCooldowns.values()) clearTimeout(timer);
      duplicateCooldowns.clear();
      el.remove();
    },
  };
}
