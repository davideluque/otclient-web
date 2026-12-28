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
    .changelog-list { padding-bottom: calc(8*var(--gp-u)); }
    .changelog-date { margin: calc(12*var(--gp-u)) 0 calc(4*var(--gp-u)); color: var(--gp-soft); font-size: .9em; letter-spacing: .04em; }
    .changelog-item { position: relative; margin: 0 0 calc(8*var(--gp-u)); padding-left: calc(18*var(--gp-u)); }
    .changelog-item::before { content: '•'; position: absolute; left: calc(3*var(--gp-u)); color: var(--gp-soft); }
  `;
  document.head.appendChild(style);
}

export function createChangelogPane(
  entries: ChangelogEntry[] = CHANGELOG,
  parent: HTMLElement = document.body,
): ChangelogPaneHandle {
  ensureStyles();

  const el = document.createElement('div');
  el.className = 'changelog-pane gp-shade';

  const card = document.createElement('div');
  card.className = 'changelog-card gp-panel gp-card';

  const head = document.createElement('div');
  head.className = 'gp-head';
  const title = document.createElement('h2');
  title.className = 'gp-title';
  title.textContent = 'Changelog';
  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'gp-close';
  closeBtn.textContent = '✕';
  closeBtn.setAttribute('aria-label', 'Close changelog');
  head.append(title, closeBtn);
  const stopDragging = makeDraggable(card, head, 'news');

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
