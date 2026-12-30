/**
 * Game menu (#748) — the hamburger button (Options on a controller) opens a
 * short list of names at the right edge, related entries together. It fits one
 * screen; on a small phone the list fades out where it goes on.
 * Self-contained component (joystick.ts pattern).
 */
import './characterView.css';
import { buildLine } from './buildStamp';
import { createIcon, type IconShape } from './ui/icon';
import { paneSlot } from './openPanes';
import { onPadChange, padInput, padUsed, showHints, updateFade, watchFade, type PadInputDetail, type PanelButtonName } from './ui/gamePanel';

export interface GameMenuItem {
  label: string;
  onSelect?: () => void;
  /** Entries behind this one. They take its place in the menu until the player goes back. */
  items?: GameMenuItem[];
  /** With `items`: stands above them, and gives them the room of a view of its own. Drawn each time. */
  top?: () => HTMLElement;
  /** Stands above this entry, where another part of that view begins. */
  heading?: string;
  /** One of several to choose from: whether it is the one now. Choosing leaves the menu open. */
  chosen?: () => boolean;
  /** An SVG before the name, and a line below it. */
  picture?: string;
  hint?: string;
  /** Checked each time the menu opens, e.g. controller entries once a pad is found. */
  visible?: () => boolean;
  /** For a pane that stays open: draws a switch that shows whether it is. */
  on?: () => boolean;
  /** A small picture at the end of the entry, and how many new things are behind it. */
  mark?: () => { picture: string; count: number };
  /** A phone also has a button of its own for this entry. */
  icon?: readonly IconShape[];
  /** Neighbours with the same group stay together; a thin line separates groups. */
  group?: string;
}

export interface GameMenuHandle {
  readonly el: HTMLElement;
  open(): void;
  close(): void;
  setItems(items: GameMenuItem[]): void;
  destroy(): void;
}

const STYLE_ID = 'game-menu-style';
const BARS = [{ d: 'M4 6h16M4 12h16M4 18h16', line: 2.4 }];
/** A backpack. */
export const BAG: readonly IconShape[] = [
  { d: 'M9.5 4.5V3.2h5v1.3', line: 1.8 },
  // The body with its flap, and a pocket with a buckle below.
  { d: 'M7.5 4.5h9a3 3 0 0 1 3 3V11h-15V7.5a3 3 0 0 1 3-3zM4.5 12.5h15V20a2 2 0 0 1-2 2h-11a2 2 0 0 1-2-2zM8 15v4.5h8V15h-2.5v1.8h-3V15z', evenOdd: true },
  { d: 'M2.6 13v6M21.4 13v6', line: 1.8 },
];
/** Somebody between the places for their things. */
export const CHARACTER: readonly IconShape[] = [
  { d: 'M12 1.500a3.100 3.100 0 1 1 0 6.200 3.100 3.100 0 0 1 0-6.200zM8 9h8l1 7h-2.200l-.5 6h-4.600l-.5-6H7z' },
  { d: 'M1.500 5h4v4h-4zM1.500 12h4v4h-4zM18.500 5h4v4h-4zM18.500 12h4v4h-4z', line: 1.3 },
];

function ensureStyles(): void {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = `
    .game-menu-btn {
      position: fixed; top: calc(8*var(--px) + var(--game-inset-top, env(safe-area-inset-top, 0px))); right: calc(8*var(--px) + var(--game-inset-right, env(safe-area-inset-right, 0px)));
      width: calc(40*var(--px)); height: calc(40*var(--px)); border-radius: calc(4*var(--px));
      background: var(--gp-raised); color: var(--gp-text);
      border: 2px solid var(--gp-frame); padding: 0;
      z-index: 41; cursor: pointer; touch-action: manipulation;
    }
    .menu-quick-btn {
      position: fixed; z-index: 19; padding: 0; border-radius: calc(4*var(--px)); background: var(--gp-raised); color: var(--gp-text);
      border: 2px solid var(--gp-frame); cursor: pointer; touch-action: manipulation;
    }
    .tv-layout .menu-quick-btn { display: none; }
    .button-icon { display: block; width: 58%; height: 58%; margin: auto; }
    /* The look is ui/gamePanel.css. */
    .game-menu-pane.gp-panel {
      display: none; top: 0; right: 0; bottom: 0; width: min(75vw, 280*var(--px)); z-index: 40;
      border-width: 0 0 0 2px; border-radius: 0;
      padding: calc(8*var(--px) + var(--game-inset-top, env(safe-area-inset-top, 0px))) calc(12*var(--px) + var(--game-inset-right, env(safe-area-inset-right, 0px))) calc(12*var(--px) + var(--game-inset-bottom, env(safe-area-inset-bottom, 0px))) calc(12*var(--px));
    }
    .game-menu-pane.gp-panel.open { display: flex; }
    .game-menu-pane .gp-head { min-height: calc(40*var(--px)); align-items: center; }
    /* On its own line: beside the title it would cut that off. */
    .game-menu-pane .gp-head [data-pad-back] { margin-right: calc(10*var(--px)); }
    .game-menu-list { display: flex; flex-direction: column; margin-top: calc(6*var(--px)); }
    .game-menu-version { flex: none; margin-top: auto; padding-top: 1.5em; text-align: center;
      color: var(--gp-soft); font-size: max(var(--readable), 16*var(--gp-u)); font-weight: 500; line-height: 1.5; }
    @media (max-width: 345px) { .game-menu-version { font-size: 14px; } }
    .game-menu-list button {
      flex: 0 0 auto; box-sizing: border-box; min-height: calc(44*var(--px)); padding: 0 calc(12*var(--px)); overflow: hidden;
      background: none; border: 2px solid transparent; border-radius: 3px; text-align: left; white-space: nowrap; text-overflow: ellipsis;
    }
    .game-menu-list button[hidden] { display: none; }
    /* A switch: the knob right and gold while the pane is open. */
    .game-menu-list button[aria-pressed] { position: relative; }
    .game-menu-list button[aria-pressed]::after {
      content: ''; position: absolute; right: .6em; top: 50%; width: 1.9em; height: 1em; margin-top: -.5em; box-sizing: border-box;
      border: 1px solid var(--gp-key-edge); border-radius: 1em;
      background: radial-gradient(circle at .5em 50%, var(--gp-soft) .3em, transparent .34em) var(--gp-sunken);
    }
    .game-menu-list button[aria-pressed=true]::after { border-color: var(--gp-gold); background: radial-gradient(circle at 1.35em 50%, var(--gp-gold) .3em, transparent .34em) var(--gp-sunken); }
    .game-menu-list button .mark { position: absolute; right: .5em; top: 0; bottom: 0; display: flex; align-items: center; color: var(--gp-gold); }
    .game-menu-list .mark img { width: 1.4em; height: 1.4em; margin-left: .4em; }
    .game-menu-list button.marked { position: relative; }
    .game-menu-list .starts-group { margin-top: calc(13*var(--px)); position: relative; overflow: visible; }
    .game-menu-list .starts-group::before { content: ''; position: absolute; left: calc(10*var(--px)); right: calc(10*var(--px)); top: calc(-9*var(--px)); border-top: 1px solid var(--gp-divider); }
    .game-menu-list button:active { background: var(--gp-raised); }
    .pad-active .game-menu-pane .game-menu-list button:focus, .game-menu-pane .game-menu-list button:focus {
      outline: none !important; background: var(--gp-selected-fill); border-color: var(--gp-selected); color: #fff;
    }
    .game-menu-backdrop {
      position: fixed; top: 0; right: 0; bottom: 0; left: 0; background: rgba(0,0,0,0.4);
      z-index: 39; opacity: 0; pointer-events: none;
    }
    .game-menu-backdrop.open { opacity: 1; pointer-events: auto; }

    /* TV: inside the 5% margins, and low enough rows for every entry at each interface size. */
    .tv-layout .game-menu-btn { z-index: 39; }
    .tv-layout .game-menu-pane.gp-panel {
      top: 5vh; right: 5vw; bottom: auto; max-height: 90vh; width: min(90vw, calc(330*var(--gp-u)));
      border-width: 2px; border-radius: calc(4*var(--px)); padding: calc(10*var(--gp-u)) calc(14*var(--gp-u));
    }
    .tv-layout .game-menu-pane .gp-head { min-height: 0; padding: 0 calc(8*var(--gp-u)); }
    .tv-layout .game-menu-list { margin-top: calc(4*var(--gp-u)); }
    .tv-layout .game-menu-list button { flex: 0 1 calc(42*var(--gp-u)); min-height: calc(30*var(--gp-u)); padding: 0 calc(10*var(--gp-u)); }
    .tv-layout .game-menu-list .starts-group { margin-top: calc(9*var(--gp-u)); }
    .tv-layout .game-menu-list .starts-group::before { top: calc(-6*var(--gp-u)); }
    /* Big screen chosen on a phone keeps rows for a finger. */
    @media (max-width: 899px), (max-height: 499px) {
      .tv-layout .game-menu-list button { flex: 0 0 auto; min-height: calc(44*var(--px)); }
    }
    .game-menu-pane .gp-hints { padding: 0 calc(8*var(--gp-u)); }
  `;
  document.head.appendChild(style);
}

export function createGameMenu(
  items: GameMenuItem[],
  parent: HTMLElement = document.body,
  /** The names of the pad in use, for the line of hints. */
  buttonName: () => PanelButtonName | null = () => null,
): GameMenuHandle {
  ensureStyles();

  const el = document.createElement('div');

  const btn = document.createElement('button');
  btn.className = 'game-menu-btn';
  btn.type = 'button';
  btn.setAttribute('aria-label', 'Menu');
  btn.append(createIcon(BARS, 'button-icon'));

  const backdrop = document.createElement('div');
  backdrop.className = 'game-menu-backdrop';

  const pane = document.createElement('div');
  pane.className = 'game-menu-pane gp-panel';
  const head = document.createElement('div');
  head.className = 'gp-head';
  const title = document.createElement('div');
  title.className = 'gp-title';
  title.textContent = 'Menu';
  head.appendChild(title);
  const list = document.createElement('div');
  list.className = 'game-menu-list gp-list';
  const version = document.createElement('div');
  version.className = 'game-menu-version';
  version.textContent = buildLine();
  const hints = document.createElement('div');
  hints.className = 'gp-hints';
  pane.append(head, list, hints);

  el.append(btn, backdrop, pane);
  parent.appendChild(el);

  let shown: GameMenuItem[] = [], buttons: HTMLButtonElement[] = [];
  let main: GameMenuItem[] = [];
  /** The entry whose own entries are shown. */
  let inside: GameMenuItem | null = null;
  const isOpen = () => pane.classList.contains('open');
  function drawHints(): void {
    showHints(hints, padInput() ? buttonName() : null, [[['cross'], 'Select'], [['circle'], 'Back']]);
  }
  function drawMark(button: HTMLElement, label: string, { picture, count }: { picture: string; count: number }): void {
    const mark = document.createElement('span'), image = document.createElement('img');
    mark.className = 'mark';
    image.src = picture;
    image.alt = '';
    if (count) mark.append(String(count));
    mark.append(image);
    button.classList.add('marked');
    button.setAttribute('aria-label', count ? `${label}, ${count} new` : label);
    button.replaceChildren(label, mark);
  }
  /** Which entries there are, and where a group begins, depend on what is visible now. */
  function arrange(): void {
    let previous: GameMenuItem | null = null;
    shown.forEach((item, i) => {
      const button = buttons[i];
      button.hidden = !!item.visible && !item.visible();
      if (item.chosen) button.setAttribute('aria-checked', String(item.chosen()));
      if (item.on) button.setAttribute('aria-pressed', String(item.on()));
      if (item.mark) drawMark(button, item.label, item.mark());
      if (button.hidden) return;
      button.classList.toggle('starts-group', previous !== null && previous.group !== item.group);
      previous = item;
    });
  }
  function selectFirst(): void {
    list.querySelector<HTMLElement>('button:not([hidden])')?.focus({ preventScroll: true });
    list.scrollTop = 0;
  }
  const open = (): void => {
    if (inside) show(null);
    arrange();
    drawHints();
    pane.classList.add('open'); backdrop.classList.add('open'); slot.set(true);
    list.scrollTop = 0;
    updateFade(list);
    if (padUsed()) selectFirst(); // A finger or mouse needs no selected entry.
  };
  const close = (): void => { pane.classList.remove('open'); backdrop.classList.remove('open'); slot.set(false); };
  const slot = paneSlot(close);

  btn.addEventListener('click', () => { if (isOpen()) close(); else open(); });
  backdrop.addEventListener('click', close);
  hints.addEventListener('pad-input', event => {
    const { input } = (event as CustomEvent<PadInputDetail>).detail;
    if (input !== 'back' && input !== 'activate') return;
    event.preventDefault();
    if (input === 'back') { if (inside) leave(); else close(); return; }
    // A pointer that pressed the title took the selection away.
    if (!list.contains(document.activeElement)) selectFirst();
    else (document.activeElement as HTMLElement).click();
  });
  const stopPad = onPadChange(() => {
    if (!isOpen()) return;
    drawHints();
    // A mouse button may be down on an entry, which must stay where it is until the next opening.
    if (!padUsed()) return;
    const selected = document.activeElement;
    arrange(); // An entry can belong to the controller or to touch only.
    if (selected instanceof HTMLElement && selected.hidden) selectFirst();
  });
  const stopFade = watchFade(list);

  /** Back from an entry's own entries, to that entry. */
  function leave(): void {
    const at = inside ? main.indexOf(inside) : -1;
    show(null);
    if (padUsed()) buttons[at]?.focus({ preventScroll: true });
  }
  function show(entry: GameMenuItem | null): void {
    inside = entry;
    shown = entry?.items ?? main;
    title.textContent = entry?.label ?? 'Menu';
    pane.querySelector('[data-pad-back]')?.remove();
    if (entry) {
      const up = document.createElement('button');
      up.type = 'button';
      up.className = 'gp-close gp-touch';
      up.textContent = '‹';
      up.setAttribute('aria-label', 'Back to the menu');
      up.dataset.padBack = '';
      up.addEventListener('click', leave);
      head.prepend(up); // The menu's own button lies over the other end.
    }
    pane.classList.toggle('view', !!entry?.top);
    list.toggleAttribute('data-pad-columns', !!entry?.top);
    buttons = shown.map(item => {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = item.label;
      if (item.chosen) b.setAttribute('role', 'radio');
      if (item.picture || item.hint) {
        const name = document.createElement('span'), hint = document.createElement('small');
        name.className = 'words';
        name.textContent = item.label;
        hint.textContent = item.hint ?? '';
        name.append(hint);
        b.innerHTML = item.picture ?? '';
        b.append(name);
        b.setAttribute('aria-label', item.label);
        b.title = item.hint ?? '';
      }
      b.addEventListener('click', () => {
        if (item.items) {
          show(item);
          if (padUsed()) selectFirst();
          return;
        }
        if (!item.chosen) close();
        item.onSelect?.();
        if (item.chosen) arrange();
      });
      return b;
    });
    if (entry?.top) list.replaceChildren(...parts(entry.top())); else list.replaceChildren(...buttons);
    if (!entry) list.append(version);
    arrange();
    list.scrollTop = 0;
    updateFade(list);
  }
  /** The parts of a view, each in its own box: side by side where the screen is wide. */
  function parts(top: HTMLElement): HTMLElement[] {
    const all: HTMLElement[] = [];
    const begin = (first: HTMLElement): void => {
      const part = document.createElement('section');
      part.className = 'part';
      part.append(first);
      all.push(part);
    };
    begin(top);
    shown.forEach((item, i) => {
      if (item.heading) {
        const heading = document.createElement('h3');
        heading.textContent = item.heading;
        begin(heading);
        if (item.chosen) all[all.length - 1].setAttribute('role', 'radiogroup');
        all[all.length - 1].setAttribute('aria-label', item.heading);
      }
      all[all.length - 1].append(buttons[i]);
    });
    return all;
  }
  function setItems(next: GameMenuItem[]): void {
    main = next;
    for (const old of el.querySelectorAll('.menu-quick-btn')) old.remove();
    for (const item of next) if (item.icon) {
      const quick = document.createElement('button');
      quick.type = 'button';
      quick.className = 'menu-quick-btn ' + item.label.toLowerCase();
      quick.setAttribute('aria-label', item.label);
      quick.append(createIcon(item.icon, 'button-icon'));
      quick.addEventListener('click', () => item.onSelect?.());
      el.append(quick);
    }
    show(null);
  }
  setItems(items);

  return { el, open, close, setItems, destroy: () => { slot.set(false); stopPad(); stopFade(); el.remove(); } };
}
