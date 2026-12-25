import { padHas, type Hint } from '../ui/gamePanel';
import { dialog } from './focus';
import { quickWords, savedPhrases } from './quickWords';

type Field = HTMLInputElement | HTMLTextAreaElement;
type Buttons = ReadonlySet<string>;

const DOUBLE_TAP_MS = 400;
/** Square held this long deletes everything: long enough not to happen by accident. */
const DELETE_ALL_MS = 1000;

const LETTERS = ['1234567890', 'qwertyuiop', 'asdfghjkl', 'zxcvbnm', '.,-_@!?'];
const SYMBOLS = ['!"#$%&\'()*', '+,-./:;<=>', '?@[\\]^_`', '{|}~'];
const NUMBERS = ['123', '456', '789', '0'];

interface Open { el: HTMLElement; frame(pressed: Buttons, now: number): boolean; release(): void }
let open: Open | null = null;

/** The buttons held in this frame. True when the keyboard used a new press, so nothing else may. */
export function keyboardFrame(scope: HTMLElement | null, pressed: Buttons, now: number): boolean {
  if (!open || open.el !== scope) { releaseKeyboard(); return false; }
  return open.frame(pressed, now);
}
/** Lets go of every held button: a password shown with R2 must not stay readable. */
export function releaseKeyboard(): void { open?.release(); }

/**
 * Writes in `field` with the controller. The field can ask for more:
 * `data-pad-words` quick words above the letters,
 * `data-pad-next` a label for triangle; it then gets a `pad-next` event,
 * `data-pad-send` a label for R2; it then gets a `pad-send` event. Such a
 * field keeps the text however the keyboard closes, and `pad-leave` closes it (#901).
 */
export function textEntry(field: Field, closed?: () => void): void {
  const numeric = field instanceof HTMLInputElement && field.type === 'number';
  const secret = field instanceof HTMLInputElement && field.type === 'password';
  const next = field.dataset.padNext, sends = field.dataset.padSend;
  const hintsFor = (symbols: boolean): Hint[] => [
    [['square'], 'Delete', 'Delete all'],
    ...numeric || symbols ? [] : [[['l1'], 'Capitals']] as const,
    ...numeric ? [] : [[['l2'], symbols ? 'Letters' : 'Symbols']] as const,
    ...numeric ? [] : [[['r1'], 'Space']] as const,
    ...secret ? [[['r2'], 'Show']] as const : [],
    ...sends ? [[['r2'], sends]] as const : [],
    ...next ? [[['triangle'], next], [['options'], 'Done']] as const : [[(['triangle', 'options'] as const).filter(padHas), 'Done']] as const,
    [['circle'], 'Back'],
  ];
  const panel = dialog(field.getAttribute('aria-label') || 'Enter text', hintsFor(false));
  panel.el.classList.add('pad-keyboard');
  if (field.dataset.padWords !== undefined) panel.el.classList.add('with-words');

  let value = field.value;
  let symbols = false, locked = false, held = false; // Capitals: locked, or while L1 is held.
  let shown = false, peek = false; // The password: chosen on the grid, or while R2 is held.
  let letters: { key: HTMLButtonElement; char: string }[] = [];
  let shift: HTMLButtonElement | null = null;

  const output = document.createElement('output');
  panel.el.appendChild(output);
  const grid = document.createElement('div');
  grid.className = 'pad-keys';
  panel.el.appendChild(grid);

  const show = () => {
    output.textContent = secret && !shown && !peek ? '•'.repeat(value.length) : value;
    output.scrollLeft = output.scrollWidth;
  };
  const append = (text: string) => {
    if (field.maxLength >= 0 && value.length + text.length > field.maxLength) return;
    value += text;
    show();
  };
  const capital = (char: string) => locked || held ? char.toUpperCase() : char;
  const showCase = () => {
    for (const { key, char } of letters) key.textContent = capital(char);
    shift?.setAttribute('aria-pressed', String(locked || held));
  };
  const store = () => {
    field.value = value;
    field.dispatchEvent(new Event('input', { bubbles: true }));
  };
  const save = () => {
    store();
    field.dispatchEvent(new Event('change', { bubbles: true }));
    panel.close();
  };
  const send = () => {
    if (!value.trim()) return;
    panel.close();
    field.dispatchEvent(new Event('pad-send'));
  };
  const row = (className = '') => {
    const el = document.createElement('div');
    el.className = 'pad-key-row ' + className;
    grid.appendChild(el);
    return el;
  };

  function draw(focus?: string | { row: number; column: number }): void {
    grid.textContent = '';
    panel.setHints(hintsFor(symbols));
    letters = [];
    // Only what is said gets words: a field for a password or a name does not ask for them.
    for (const words of field.dataset.padWords === undefined ? [] : [quickWords, savedPhrases()]) {
      if (!words.length) continue;
      const line = row('pad-words');
      for (const word of words) panel.button(word, () => append(/\S$/.test(value) && word !== '?' ? ' ' + word : word), line);
    }
    const rows = (numeric ? NUMBERS : symbols ? SYMBOLS : LETTERS).map(chars => {
      const line = row('pad-chars');
      for (const char of chars) {
        const key = panel.button(char, () => append(capital(char)), line);
        key.classList.add('pad-char');
        if (/[a-z]/.test(char)) letters.push({ key, char });
      }
      return line;
    });
    const finish = row('pad-key-actions');
    // Beside the lowest characters, as on a phone: a row of their own would not fit with large text.
    const [upper, lower] = numeric ? [finish, finish] : symbols ? [rows[3], rows[3]] : [rows[3], rows[4]];
    const edit = (label: string, click: () => void, line: HTMLElement, shortcut?: string) => {
      const key = panel.button(label, click, line);
      key.classList.add('pad-edit');
      if (shortcut) key.dataset.shortcut = shortcut;
      return key;
    };
    shift = null;
    if (!numeric) {
      lower.prepend(edit(symbols ? 'Letters' : 'Symbols', () => { symbols = !symbols; draw(symbols ? 'Letters' : 'Symbols'); }, lower, 'l2'));
      if (!symbols) {
        shift = edit('Shift', () => { locked = !locked; showCase(); }, upper, 'l1');
        upper.prepend(shift);
      }
    }
    edit('Delete', () => { value = value.slice(0, -1); show(); }, upper, 'square');
    edit('Delete all', () => { value = ''; show(); }, lower);
    if (!numeric) panel.button('Space', () => append(' '), finish).dataset.shortcut = 'r1';
    if (secret) {
      const reveal = panel.button('Show', () => { shown = !shown; reveal.setAttribute('aria-pressed', String(shown)); show(); }, finish);
      reveal.setAttribute('aria-pressed', String(shown));
      reveal.dataset.shortcut = 'r2';
    }
    if (sends) panel.button(sends, send, finish).dataset.shortcut = 'r2';
    if (next) panel.button(next, () => { save(); field.dispatchEvent(new Event('pad-next')); }, finish).dataset.shortcut = 'triangle';
    panel.button('Done', save, finish).dataset.shortcut = next ? 'options' : 'triangle options';
    panel.button(sends ? 'Back' : 'Cancel', () => panel.close(), finish).dataset.padBack = '';
    showCase();
    if (typeof focus === 'object') {
      const keys = rows[Math.min(focus.row, rows.length - 1)].querySelectorAll<HTMLElement>('.pad-char');
      keys[Math.min(focus.column, keys.length - 1)].focus();
      return;
    }
    const keys = Array.from(grid.querySelectorAll('button'));
    (keys.find(key => key.textContent === focus) ?? keys[0]).focus();
  }

  /** L2 changes the page under the finger: the selection stays where it was. */
  function otherPage(): void {
    const line = document.activeElement?.matches('.pad-char') ? document.activeElement.parentElement! : null;
    const at = line && {
      row: Array.from(grid.querySelectorAll('.pad-chars')).indexOf(line),
      column: Array.from(line.querySelectorAll('.pad-char')).indexOf(document.activeElement!),
    };
    const label = document.activeElement?.textContent ?? undefined;
    symbols = !symbols;
    draw(at ?? (label === 'Symbols' ? 'Letters' : label === 'Letters' ? 'Symbols' : label));
  }

  let before: Buttons | null = null; // Null: whatever is down now was pressed before, and does not count.
  let lastCapitals = -Infinity;
  let deleting: number | null = null;
  const release = () => {
    before = null; deleting = null;
    if (held) { held = false; showCase(); }
    if (peek) { peek = false; show(); }
  };
  const press = (button: string) => panel.el.querySelector<HTMLButtonElement>('[data-shortcut~="' + button + '"]')?.click();
  function frame(pressed: Buttons, now: number): boolean {
    const last = before;
    before = new Set(pressed);
    if (!last) return false;
    const fresh = (button: string) => pressed.has(button) && !last.has(button);
    if (held && !pressed.has('l1')) { held = false; showCase(); }
    if (peek && !pressed.has('r2')) { peek = false; show(); }
    if (!pressed.has('square')) deleting = null;
    else if (deleting !== null && now - deleting >= DELETE_ALL_MS) { deleting = null; value = ''; show(); }
    if (fresh('options')) { press('options'); return true; }
    if (fresh('triangle')) { press('triangle'); return true; }
    if (fresh('square')) { deleting = now; press('square'); return true; }
    if (fresh('l1') && shift) {
      if (locked) { locked = false; lastCapitals = -Infinity; }
      else if (now - lastCapitals < DOUBLE_TAP_MS) locked = true;
      else lastCapitals = now;
      held = true;
      showCase(); // Cross in the same frame still types: this only changes how.
    }
    if (fresh('l2') && !numeric) { otherPage(); return true; }
    if (fresh('r1') && !numeric) { append(' '); return true; }
    if (fresh('r2') && secret) { peek = true; show(); }
    if (fresh('r2') && sends) { press('r2'); return true; }
    return false;
  }

  const mine: Open = { el: panel.el, frame, release };
  open = mine;
  if (sends) field.addEventListener('pad-leave', panel.close);
  panel.onClose(() => {
    if (open === mine) open = null;
    if (sends) { field.removeEventListener('pad-leave', panel.close); store(); }
    closed?.();
  });
  draw();
  show();
}
