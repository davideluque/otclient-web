import { onPadChange, showHints, watchFade, type Hint, type PadInput, type PadInputDetail, type PanelButtonName } from './ui/gamePanel';

const KEYS: Readonly<Record<string, PadInput>> = {
  ArrowUp: 'up', ArrowRight: 'right', ArrowDown: 'down', ArrowLeft: 'left', Enter: 'activate', ' ': 'activate', Escape: 'back',
};

export interface ListWindowRow { label: string; /** Small text at the right end. */ note?: string; /** The address of a small one, before the label. */ picture?: string }
export interface ListWindowButton { label: string; press: () => void }

/** A window with a text, rows to choose from, parts to read, and buttons. Every part but the title may be absent. */
export interface ListWindowContent {
  title: string;
  text?: string;
  /** Fills the text itself, for pictures and buttons in it. Called again when the player takes another controller or none. */
  write?: (el: HTMLElement) => void;
  rows?: readonly ListWindowRow[];
  selected?: number;
  sections?: ReadonlyArray<{ title: string; text: string }>;
  /** The game's own buttons, for example of a server's question. ← → goes through them, ✕ presses the marked one. */
  buttons?: readonly ListWindowButton[];
  selectedButton?: number;
  /** ✕ on a row where there are no buttons. */
  open?: (row: number) => void;
  onSelect?: (row: number) => void;
  /** For a window that moves through its own text: first at every press of a pad, a remote or the arrow keys. True when it took it. */
  input?: (input: PadInput, repeat: boolean) => boolean;
  /** What its presses do, for the line of buttons. */
  hints?: () => readonly Hint[];
  /** ○, or the small ✕ of a mouse. */
  back: () => void;
  backLabel: string;
}

export interface ListWindowHandle { readonly el: HTMLElement; drawHints(): void; destroy(): void }

const STYLE_ID = 'list-window-style';

function ensureStyles(): void {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = `
    .list-window { z-index: 62; }
    .list-window:focus { outline: none !important; }
    .list-window .text { flex: none; max-height: calc(260*var(--gp-u)); padding: calc(10*var(--gp-u)) 0; white-space: pre-wrap; overflow-wrap: anywhere; }
    .list-window .gp-row { height: auto; min-height: calc(48*var(--gp-u)); padding: calc(6*var(--gp-u)) calc(12*var(--gp-u)); }
    .list-window .gp-label { white-space: normal; }
    .list-window .gp-row img { flex: none; width: calc(40*var(--gp-u)); height: calc(40*var(--gp-u)); margin: calc(-4*var(--gp-u)) calc(12*var(--gp-u)) calc(-4*var(--gp-u)) 0; }
    .list-window .text > img { float: left; width: calc(130*var(--gp-u)); margin: 0 calc(16*var(--gp-u)) calc(6*var(--gp-u)) 0; }
    .list-window .text::after { content: ''; display: block; clear: both; }
    .list-window .gp-row .gp-soft { margin-left: calc(12*var(--gp-u)); }
    .list-window h3 { margin: calc(12*var(--gp-u)) 0 0; color: var(--gp-gold); font-size: 1em; }
    .list-window .gp-list p { margin: calc(2*var(--gp-u)) 0 calc(10*var(--gp-u)); white-space: pre-wrap; overflow-wrap: anywhere; }
    .list-window .buttons { display: flex; flex: none; flex-wrap: wrap; justify-content: flex-end; padding-top: calc(6*var(--gp-u)); }
    /* Sibling margins stand in for flex gap, which the TV's Chromium 79 ignores. */
    .list-window .buttons .gp-button { margin: calc(4*var(--gp-u)) 0 0 calc(8*var(--gp-u)); }
    .list-window .gp-button.marked { border-color: var(--gp-selected); background: var(--gp-selected-fill); color: #fff; }
  `;
  document.head.appendChild(style);
}

function element<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text = ''): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  el.className = className;
  el.textContent = text; // The server's text is untrusted.
  return el;
}

export function openListWindow(content: ListWindowContent, buttonName: () => PanelButtonName | null = () => null,
  parent: HTMLElement = document.body): ListWindowHandle {
  ensureStyles();
  const { rows = [], sections = [], buttons = [] } = content;
  const el = element('div', 'list-window gp-shade open');
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-label', content.title);
  el.dataset.padInput = '';
  el.dataset.gpList = ''; // OK on a remote counts here, and is not taken twice when a pad sends it too.
  el.tabIndex = -1;
  const card = element('div', 'card gp-panel gp-card');
  const head = element('div', 'gp-head');
  const close = element('button', 'gp-close', '✕');
  close.type = 'button';
  close.setAttribute('aria-label', content.backLabel);
  close.addEventListener('click', content.back);
  head.append(element('h2', 'gp-title', content.title), close);
  card.append(head);
  let write = (): void => {};
  if (content.text || content.write) {
    const text = element('div', 'text gp-list', content.text);
    write = () => content.write?.(text);
    write();
    text.dataset.padScroll = 'stick'; // The d-pad goes through the rows.
    card.append(text);
  }

  let selected = Math.min(Math.max(content.selected ?? 0, 0), rows.length - 1);
  let marked = Math.min(Math.max(content.selectedButton ?? 0, 0), buttons.length - 1);
  const list = element('div', 'gp-list');
  list.setAttribute('role', 'listbox');
  const rowEls = rows.map((row, i) => {
    const line = element('div', 'gp-row');
    line.setAttribute('role', 'option');
    if (row.picture) {
      const picture = line.appendChild(document.createElement('img'));
      picture.src = row.picture;
      picture.alt = '';
    }
    line.append(element('span', 'gp-label', row.label));
    if (row.note) line.append(element('span', 'gp-soft', row.note));
    line.addEventListener('click', () => { select(i); if (!buttons.length) content.open?.(i); });
    return line;
  });
  list.append(...rowEls);
  for (const section of sections) list.append(element('h3', '', section.title), element('p', '', section.text));
  if (rows.length || sections.length) card.append(list);

  const buttonEls = buttons.map(button => {
    const b = element('button', 'gp-button', button.label);
    b.type = 'button';
    b.addEventListener('click', button.press);
    return b;
  });
  if (buttons.length) {
    const line = element('div', 'buttons');
    line.append(...buttonEls);
    card.append(line);
  }
  const hints = element('div', 'gp-hints');
  card.append(hints);
  el.append(card);

  function select(row: number): void {
    selected = row;
    rowEls.forEach((line, i) => line.setAttribute('aria-selected', String(i === row)));
    rowEls[row]?.scrollIntoView?.({ block: 'nearest' });
    if (row >= 0) content.onSelect?.(row);
  }
  function mark(button: number): void {
    marked = button;
    buttonEls.forEach((b, i) => b.classList.toggle('marked', i === button));
    drawHints();
  }
  function drawHints(): void {
    const does = buttons.length ? buttons[marked].label : rows.length && content.open ? 'Open' : '';
    const line: readonly Hint[] = content.hints ? content.hints() : does ? [[['cross'], does]] : [];
    showHints(hints, buttonName(), [...line, [['circle'], content.backLabel]]);
  }

  function handle(input: PadInput, repeat: boolean): boolean {
    if (content.input?.(input, repeat)) return true;
    const by = input === 'down' || input === 'right' ? 1 : -1;
    switch (input) {
      case 'up': case 'down':
        if (rows.length) select(Math.min(rows.length - 1, Math.max(0, selected + by)));
        else for (const part of card.querySelectorAll('.gp-list')) part.scrollTop += by * part.clientHeight / 4;
        break;
      case 'left': case 'right':
        if (buttons.length) mark(Math.min(buttons.length - 1, Math.max(0, marked + by)));
        break;
      case 'activate':
        // A press held from before the window opened answers nothing.
        if (repeat) break;
        if (buttons.length) buttons[marked].press();
        else if (rows.length) content.open?.(selected);
        break;
      case 'back': content.back(); break;
      default: return false;
    }
    return true;
  }
  el.addEventListener('pad-input', event => {
    const { input, repeat } = (event as CustomEvent<PadInputDetail>).detail;
    if (handle(input, repeat)) event.preventDefault();
  });
  // A keyboard, or OK on a remote. A button that has the focus keeps its own Enter.
  el.addEventListener('keydown', event => {
    if (event.key === 'Tab') { // It stays in the window: behind it the chat would take the letters.
      const all = [...el.querySelectorAll<HTMLElement>('button:not([disabled])')].filter(b => b.getClientRects().length);
      const end = event.shiftKey ? all[0] : all[all.length - 1];
      if (!all.length || document.activeElement === end || event.shiftKey && document.activeElement === el) {
        event.preventDefault();
        (event.shiftKey ? all[all.length - 1] : all[0])?.focus();
      }
      event.stopPropagation();
      return;
    }
    const input = KEYS[event.key];
    if (!input || event.target instanceof HTMLButtonElement && input === 'activate') return;
    event.preventDefault();
    event.stopPropagation();
    handle(input, event.repeat);
  });

  parent.append(el);
  const stops = [...card.querySelectorAll<HTMLElement>('.gp-list')].map(list => watchFade(list));
  stops.push(onPadChange(() => { write(); drawHints(); }));
  select(selected);
  mark(marked);
  el.focus({ preventScroll: true });
  return { el, drawHints, destroy() { for (const stop of stops) stop(); el.remove(); } };
}
