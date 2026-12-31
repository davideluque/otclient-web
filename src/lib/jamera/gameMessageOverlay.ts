import '../ui/gamePanel.css';
import './gameMessageOverlay.css';
import type { TextMessageKind } from '../net/common/types';
import { isImportant, isLookText } from '../chat/serverTextRouting';
import { VIEWPORT_EVENT } from './viewport';

export interface GameMessageOverlayHandle {
  readonly el: HTMLElement;
  readonly look: HTMLElement;
  /** A refusal already in the chat may be left out while important news is shown. */
  show(messageClass: TextMessageKind, text: string, inChat?: boolean): void;
  restart(seconds: number): void;
  destroy(): void;
}

const MESSAGE_TTL_MS = 2000;
const SHORT_LENGTH = 52;
const REPEAT_MS = 2000;
const IMPORTANT_MIN_MS = 3500;
/** More waiting than this is a flood: the oldest are then only in the chat. */
const MAX_WAITING = 3;
const READ_MIN_MS = 4500;
const READ_MAX_MS = 20000;

function messageTtl(important: boolean, text: string): number {
  if (important) return Math.max(IMPORTANT_MIN_MS, 1500 + text.length * 55);
  return text.length <= SHORT_LENGTH ? MESSAGE_TTL_MS : readingTime(text);
}
const readingTime = (text: string): number => Math.min(READ_MAX_MS, Math.max(READ_MIN_MS, 1500 + text.length * 70));
const LETTERS = [1, .85, .72, .6];

function line(className: string, text = ''): HTMLElement {
  return Object.assign(document.createElement('div'), { className, textContent: text });
}

/** Important news waits for its turn. Loot, reading and the restart clock have their own lifetimes. */
export function createGameMessageOverlay(parent: HTMLElement = document.body): GameMessageOverlayHandle {
  const el = line('game-message-overlay'), look = line('look-text');
  el.setAttribute('aria-live', 'polite');
  look.setAttribute('aria-live', 'polite');
  parent.append(look, el);
  let lookTimer: ReturnType<typeof setTimeout> | undefined;
  let lootTimer: ReturnType<typeof setTimeout> | undefined;
  let newsTimer: ReturnType<typeof setTimeout> | undefined;
  let answerTimer: ReturnType<typeof setTimeout> | undefined;
  let tick: ReturnType<typeof setTimeout> | undefined;
  let answer: HTMLElement | undefined, news: HTMLElement | undefined;
  let loot: HTMLElement | undefined, clock: HTMLElement | undefined;
  let waiting: { messageClass: TextMessageKind; text: string }[] = [];
  let lastRestart = 0;
  let last = '', lastAt = -Infinity;
  let lastLoot = '', lastLootAt = -Infinity;

  function clear(): void {
    clearTimeout(newsTimer);
    newsTimer = undefined;
    news?.remove();
    news = undefined;
    const next = waiting.shift();
    if (next) draw(next.messageClass, next.text);
    else place();
  }

  function draw(messageClass: TextMessageKind, text: string): void {
    if (isImportant(messageClass)) {
      news = line('message important ' + (messageClass === 'warning' ? 'warning' : 'news'), text);
      news.onclick = clear;
      el.append(news);
    } else {
      answer?.remove();
      answer = line('message answer', text);
      el.append(answer);
      clearTimeout(answerTimer);
      answerTimer = setTimeout(() => {
        answer?.remove();
        answer = undefined;
        if (!news) clear();
        else place();
      }, messageTtl(false, text));
    }
    place();
  }

  function stopClock(): void {
    clearTimeout(tick);
    clock?.remove();
    clock = undefined;
    place();
  }

  /** Reuse one line, ticking only at the next change. Read the deadline again after a sleeping tab wakes. */
  function restart(seconds: number): void {
    if (clock && lastRestart === seconds) return;
    lastRestart = seconds;
    clearTimeout(tick);
    const end = Date.now() + seconds * 1000;
    if (!clock) {
      clock = line('message warning restart');
      clock.setAttribute('aria-live', 'off');
      clock.onclick = stopClock;
      el.append(clock);
    }
    function update(): void {
      if (!clock) return;
      const left = end - Date.now();
      if (left <= 0) { stopClock(); return; }
      const unit = left <= 60000 ? 1000 : 60000;
      const count = Math.ceil(left / unit);
      const word = unit === 1000 ? 'second' : 'minute';
      clock.textContent = `The server restarts in ${count} ${word}${count === 1 ? '' : 's'}.`;
      place();
      tick = setTimeout(update, left - (count - 1) * unit);
    }
    update();
  }

  function place(): void {
    // Move the live region intact, even when empty, so the next message is announced only once.
    const home = document.documentElement.matches('.phone-upright.sorting') ? parent.querySelector('.inventory-messages') ?? parent : parent;
    if (el.parentElement && el.parentElement !== home) home.appendChild(el);
    if (!el.childElementCount && !look.childElementCount) {
      sizes?.disconnect();
      watched.clear();
      return;
    }
    const panels = document.querySelectorAll(
      '.gp-popup,.chat-glance-stack,.quick-chat,.body-row,.loot-row,.controller-hud-notes > *,.controller-r3,.controller-hud-hold,' +
      '.controller-hud,.joystick,.action-bar,.touch-hotkeys,html:not(.tv-layout) .touch-set,body > .combat-buttons,.battle-list,.hud,.minimap,.npc-talk,.phrase-bar',
    );
    for (const panel of watched) {
      if (!panel.isConnected) { sizes?.unobserve(panel); watched.delete(panel); }
    }
    const obstacles: DOMRect[] = [];
    const popups: DOMRect[] = [];
    let above = Infinity;
    for (const panel of panels) {
      if (!watched.has(panel)) { sizes?.observe(panel); watched.add(panel); }
      if (panel.hasAttribute('hidden') || getComputedStyle(panel).visibility === 'hidden') continue;
      let rect = panel.getBoundingClientRect();
      if (panel.matches('.gp-popup')) {
        if (!rect.width || !rect.height) continue;
        // Leave room even when the two lines would just miss each other.
        rect = new DOMRect(rect.left - 6, rect.top - 6, rect.width + 12, rect.height + 12);
        popups.push(rect);
      }
      if (panel.matches('.npc-talk,.phrase-bar')) above = Math.min(above, rect.top);
      obstacles.push(rect);
    }
    // A letter can stay under the player's feet until OK. Stack above the name if the lower space runs out.
    const px = (key: string) => parseFloat(document.documentElement.style.getPropertyValue(key));
    const y = px('--player-y'), tile = px('--world-tile');
    let aboveName = y - 1.5 * tile - 4;
    function lift(message: HTMLElement): void {
      if (!popups.length || !Number.isFinite(aboveName) || message.closest('.inventory-messages')) return;
      const controls = document.querySelectorAll('.hud-facts,.status-bar,.menu-quick-btn,.game-menu-btn,.chat-open-btn');
      const blocked = obstacles.concat(Array.from(controls, panel => panel.getBoundingClientRect()));
      // With chat open the bars may fill the top. Try a tighter wrap below the player too.
      blocked.push(new DOMRect(0, y - 1.5 * tile, window.innerWidth, 2 * tile));
      for (const bottom of [aboveName, el.getBoundingClientRect().bottom - 8]) for (const scale of LETTERS) {
        position(message, blocked, undefined, undefined, { bottom, scale });
        if (!message.style.visibility) { aboveName = message.getBoundingClientRect().top - 6; return; }
      }
    }
    if (news) {
      position(news, obstacles);
      // On a sideways phone there may be room below the popup, between the thumbs.
      if (news.style.visibility === 'hidden' && popups.length) {
        const box = news.getBoundingClientRect();
        const popup = popups.find(rect => overlap(box, rect));
        if (popup) {
          position(news, obstacles, popup.bottom - 6);
          if (news.getBoundingClientRect().bottom > el.getBoundingClientRect().bottom) news.style.visibility = 'hidden';
        }
      }
      if (news.style.visibility) lift(news);
      // A body or a conversation can fill the space below the player. Wait there, never move news onto the player.
      if (news.style.visibility === 'hidden') {
        clearTimeout(newsTimer);
        newsTimer = undefined;
      } else if (newsTimer === undefined) newsTimer = setTimeout(clear, messageTtl(true, news.textContent ?? ''));
    }
    if (clock) {
      // Ordinary warnings take the red place briefly without stopping the clock.
      clock.hidden = !!news?.classList.contains('warning');
      if (!clock.hidden) position(clock, obstacles, news?.style.visibility ? undefined : news?.getBoundingClientRect().bottom);
      if (!clock.hidden && clock.style.visibility) lift(clock);
    }
    if (loot) position(loot, obstacles);
    for (const other of [news, clock]) {
      if (other && !other.hidden && !other.style.visibility) obstacles.push(other.getBoundingClientRect());
    }
    if (answer) position(answer, obstacles, undefined, above);
    if (answer && popups.length && answer.getBoundingClientRect().top < y + tile / 2) lift(answer);
    const book = look.querySelector<HTMLElement>('.message');
    if (book) {
      for (const other of [answer, loot]) {
        if (other && !other.style.visibility) obstacles.push(other.getBoundingClientRect());
      }
      fit(book, obstacles);
    }
  }

  // A phone was turned or the chat, a body or the controller's lines changed size.
  const watched = new Set<Element>();
  const sizes = typeof ResizeObserver === 'function' ? new ResizeObserver(place) : null;
  const changes = new MutationObserver(place);
  changes.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
  changes.observe(parent, { childList: true });
  if (parent !== document.body) changes.observe(document.body, { childList: true });
  const glance = document.querySelector('.chat-glance-stack');
  glance?.addEventListener('transitionend', place);
  window.addEventListener(VIEWPORT_EVENT, place);
  document.fonts?.addEventListener('loadingdone', place);

  return {
    el, look, restart,
    show: (messageClass, text, inChat = false) => {
      if (isLookText(messageClass, text)) {
        look.replaceChildren(line('message', text));
        place();
        clearTimeout(lookTimer);
        lookTimer = setTimeout(() => { look.replaceChildren(); place(); }, readingTime(text));
        return;
      }
      const now = Date.now();
      if (messageClass === 'infoDescription') {
        const repeated = text === lastLoot && now - lastLootAt < REPEAT_MS;
        lastLoot = text;
        lastLootAt = now;
        if (repeated) return;
        loot?.remove();
        loot = line('message loot', text);
        el.append(loot);
        place();
        clearTimeout(lootTimer);
        lootTimer = setTimeout(() => { loot?.remove(); loot = undefined; place(); }, messageTtl(false, text));
        return;
      }
      if (news && inChat && messageClass === 'statusSmall') return;
      const key = `${messageClass}\u0000${text}`;
      const repeated = key === last && now - lastAt < REPEAT_MS;
      last = key;
      lastAt = now;
      if (repeated) return;
      if (news && (!inChat || isImportant(messageClass))) {
        waiting = [...waiting, { messageClass, text }].slice(-MAX_WAITING);
        return;
      }
      draw(messageClass, text);
    },
    destroy: () => {
      clearTimeout(newsTimer); clearTimeout(answerTimer); clearTimeout(lookTimer); clearTimeout(lootTimer); clearTimeout(tick);
      sizes?.disconnect();
      changes.disconnect();
      glance?.removeEventListener('transitionend', place);
      window.removeEventListener(VIEWPORT_EVENT, place);
      document.fonts?.removeEventListener('loadingdone', place);
      el.remove(); look.remove();
    },
  };
}

function overlap(a: DOMRect, b: DOMRect): boolean {
  return a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
}

/** Wrap beside the side panels. A short answer can also move up over a row across the world. */
function position(message: HTMLElement, obstacles: DOMRect[], below?: number, above?: number, fallback?: { bottom: number; scale: number }): void {
  const style = message.style;
  style.visibility = '';
  style.marginTop = style.bottom = style.left = style.maxWidth = style.top = style.fontSize = '';
  if (message.closest('.inventory-messages')) return;
  if (fallback) Object.assign(style, {
    top: 'auto', bottom: `calc(var(--edge-y) - ${fallback.bottom}px)`, left: 'var(--x)',
    maxWidth: 'calc(100vw - 16px)', fontSize: `max(11px, ${fallback.scale}em)`,
  });
  let box = message.getBoundingClientRect();
  if (below !== undefined && box.top < below + 6) {
    style.marginTop = (below + 6 - box.top) + 'px';
    box = message.getBoundingClientRect();
  }
  const answer = message.classList.contains('answer');
  const middle = (box.left + box.right) / 2;
  let left = 8, right = window.innerWidth - 8;
  // Wrapping can reach a second panel. Each pass only narrows the available column.
  for (let pass = 0; pass < 3 && box.width; pass++) {
    for (const other of obstacles) {
      if (box.bottom <= other.top || box.top >= other.bottom) continue;
      if (other.right < middle) left = Math.max(left, other.right + 8);
      if (other.left > middle) right = Math.min(right, other.left - 8);
    }
    if ((box.left >= left - .5 && box.right <= right + .5) || right - left < 100) break;
    const width = Math.min(box.width, right - left);
    style.maxWidth = width + 'px';
    style.left = Math.max(left + width / 2, Math.min(middle, right - width / 2)) + 'px';
    box = message.getBoundingClientRect();
  }
  if (!answer || fallback) {
    if ((fallback && box.top < 0) || obstacles.some(rect => overlap(box, rect))) style.visibility = 'hidden';
    return;
  }
  let bottom = Math.min(box.bottom, (above ?? Infinity) - 8);
  for (const other of obstacles.sort((a, b) => b.top - a.top)) {
    if (box.left < other.right && other.left < box.right && bottom - box.height < other.bottom && other.top < bottom) bottom = other.top - 8;
  }
  if (bottom < box.bottom) style.bottom = (8 + box.bottom - bottom) + 'px';
}

/** Keep the book centred even when news needs the space below it. Leave room for the note about the log. */
function fit(message: HTMLElement, obstacles: DOMRect[]): void {
  const look = message.parentElement!;
  look.querySelector('.rest')?.remove();
  look.style.maxWidth = '';
  const box = look.getBoundingClientRect(), y = (box.top + box.bottom) / 2, x = (box.left + box.right) / 2;
  let room = Infinity, width = box.width;
  // Wrap equally on both sides of the player beside an open chat or battle list.
  for (const rect of obstacles) {
    if (!rect.height || rect.left >= box.right || rect.right <= box.left) continue;
    const side = Math.max(x - rect.right, rect.left - x);
    const distance = Math.max(rect.top - y, y - rect.bottom);
    if (side > 0 && distance < side) width = Math.min(width, 2 * (side - 6));
    else if (distance > 0) room = Math.min(room, 2 * (distance - 6));
  }
  if (width < box.width) look.style.maxWidth = Math.max(80, width) + 'px';
  message.style.setProperty('--room', room === Infinity ? '100vh' : Math.max(16, room) + 'px');
  const fits = LETTERS.some(letters => {
    message.style.setProperty('--letters', String(letters));
    return message.scrollHeight <= message.clientHeight + 1;
  });
  if (!fits) {
    const rest = line('rest', 'Read the rest in Server Log.');
    look.append(rest);
    const reserved = 2 * rest.getBoundingClientRect().height;
    message.style.setProperty('--room', Math.max(16, Math.min(message.clientHeight, room - reserved)) + 'px');
  }
}
