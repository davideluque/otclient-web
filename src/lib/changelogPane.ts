import { watchFade } from './ui/gamePanel';
import { CHANGELOG, type ChangelogEntry } from './changelog';
import { makeDraggable } from './draggable';

/**
 * Changelog pane — a centered overlay listing what's landed on main,
 * newest first, grouped by date. Opened from the game menu so testers
 * can see what changed without leaving the game. Self-contained
 * component (joystick.ts pattern): injected styles, no page-CSS deps.
 */

export interface ChangelogPaneHandle {
  readonly el: HTMLElement;
  open(): void;
  close(): void;
  toggle(): void;
  destroy(): void;
}

const STYLE_ID = 'changelog-pane-style';

function ensureStyles(): void {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = `
    .changelog-pane {
      position: fixed; top: 0; right: 0; bottom: 0; left: 0; z-index: 60;
      display: none; align-items: center; justify-content: center;
      background: rgba(0,0,0,0.55);
      font-family: var(--gp-font); font-weight: 500; font-feature-settings: "lnum","tnum";
    }
    .changelog-pane.open { display: flex; }
    .changelog-card {
      width: min(92vw, 420px); max-height: min(75vh, 560px);
      background: var(--gp-surface); color: var(--gp-text);
      border: 1px solid var(--gp-frame); border-radius: 4px;
      display: flex; flex-direction: column; overflow: hidden;
    }
    .changelog-head {
      display: flex; align-items: center; justify-content: space-between;
      padding: 10px 14px; border-bottom: 1px solid var(--gp-divider);
      font-weight: 700; color: var(--gp-gold); font-family: var(--gp-title-font); font-size: 1.06rem;
    }
    .changelog-head button {
      background: none; border: none; color: var(--gp-soft);
      font-size: 1rem; cursor: pointer; padding: 2px 6px;
    }
    .changelog-head button:hover, .changelog-head button:active { color: #fff; }
    .changelog-list { padding: 8px 14px 14px; }
    .changelog-date {
      color: var(--gp-soft); font-size: 0.81rem; letter-spacing: 0.04em;
      margin: 10px 0 4px; text-transform: uppercase;
    }
    .changelog-item {
      font-size: 0.9rem; line-height: 1.4; margin: 0 0 6px;
      padding-left: 14px; position: relative;
    }
    .changelog-item::before { content: '•'; position: absolute; left: 2px; color: var(--gp-soft); }
  `;
  document.head.appendChild(style);
}

export function createChangelogPane(
  entries: ChangelogEntry[] = CHANGELOG,
  parent: HTMLElement = document.body,
): ChangelogPaneHandle {
  ensureStyles();

  const el = document.createElement('div');
  el.className = 'changelog-pane';

  const card = document.createElement('div');
  card.className = 'changelog-card';

  const head = document.createElement('div');
  head.className = 'changelog-head';
  const title = document.createElement('span');
  title.textContent = 'Changelog';
  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.textContent = '✕';
  closeBtn.setAttribute('aria-label', 'Close changelog');
  head.append(title, closeBtn);
  const stopDragging = makeDraggable(card, head);

  const list = document.createElement('div');
  list.className = 'changelog-list gp-list';
  list.dataset.padScroll = '';
  const stopFade = watchFade(list);
  let lastDate = '';
  for (const entry of entries) {
    if (entry.date !== lastDate) {
      lastDate = entry.date;
      const d = document.createElement('div');
      d.className = 'changelog-date';
      d.textContent = entry.date;
      list.appendChild(d);
    }
    const item = document.createElement('p');
    item.className = 'changelog-item';
    item.textContent = entry.text;
    list.appendChild(item);
  }

  card.append(head, list);
  el.appendChild(card);
  parent.appendChild(el);

  // Escape closes too; the listener only exists while the pane is open
  // so a closed pane costs nothing and can't leak past destroy().
  const onKeyDown = (e: KeyboardEvent): void => {
    if (e.key !== 'Escape') return;
    e.preventDefault(); // consumed: the Escape-to-stop shortcut must not also fire
    close();
  };
  const open = (): void => {
    el.classList.add('open');
    document.addEventListener('keydown', onKeyDown);
  };
  const close = (): void => {
    el.classList.remove('open');
    document.removeEventListener('keydown', onKeyDown);
  };

  closeBtn.addEventListener('click', close);
  // Tap outside the card closes — but not taps inside it.
  el.addEventListener('click', (e) => {
    if (e.target === el) close();
  });

  return {
    el,
    open,
    close,
    toggle: () => {
      if (el.classList.contains('open')) close();
      else open();
    },
    destroy: () => {
      document.removeEventListener('keydown', onKeyDown);
      stopFade();
      stopDragging();
      el.remove();
    },
  };
}
