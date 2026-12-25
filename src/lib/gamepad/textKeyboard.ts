import { keyBadge, onPadChange, padHas, padInput, type PanelButton } from '../ui/gamePanel';
import { buttonName, onFamilyChange } from './buttonNames';
import { dialog } from './focus';
import { quickWords, savedPhrases } from './quickWords';

type Field = HTMLInputElement | HTMLTextAreaElement;
type Buttons = ReadonlySet<string>;

/** Square, or cross on Delete, held this long deletes everything: long enough not to happen by accident. */
const DELETE_ALL_MS = 1000;

/**
 * The rows of a real keyboard (#902), 14 keys wide. `before`: how far a row is
 * moved to the right, in keys. No key lies exactly between two others, so Up
 * and Down lead back to the same key.
 */
const LETTERS = [
  { chars: '1234567890-=', before: 0 },
  { chars: 'qwertyuiop[]\\', before: .45 },
  { chars: "asdfghjkl;'", before: .75 },
  { chars: 'zxcvbnm,./', before: 0 }, // Shift stands before them.
];
/** What a key writes with Symbols, as with Shift on a real keyboard; ` and ~ have no key of their own here. */
const PLAIN = "1234567890-=qw[]\\;',./", WITH_SYMBOLS = '!@#$%^&*()_+`~{}|:"<>?';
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
  const panel = dialog(field.getAttribute('aria-label') || 'Enter text', null); // The keys name their buttons.
  panel.el.classList.add('pad-keyboard');
  if (field.dataset.padWords !== undefined) panel.el.classList.add('with-words');

  let value = field.value;
  /** Kept on with cross on the key itself, or on while L1 or L2 is held. */
  const kept = { shift: false, symbols: false }, held = { shift: false, symbols: false };
  let shown = false, peek = false; // The password: chosen on its key, or while R2 is held.
  const chars: { key: HTMLButtonElement; char: string }[] = [];
  const named: { key: HTMLButtonElement; label: string; buttons: PanelButton[] }[] = [];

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

  const on = (page: 'shift' | 'symbols') => kept[page] || held[page];
  const written = (char: string) => {
    const symbol = on('symbols') ? PLAIN.indexOf(char) : -1;
    return symbol >= 0 ? WITH_SYMBOLS[symbol] : on('shift') ? char.toUpperCase() : char;
  };
  /** The keys stay and only their characters change, so the selection stays where it is. */
  const showChars = () => {
    for (const { key, char } of chars) key.textContent = written(char);
    shift?.setAttribute('aria-pressed', String(on('shift')));
    symbols?.setAttribute('aria-pressed', String(on('symbols')));
  };
  const showNames = () => {
    for (const { key, label, buttons } of named) {
      const button = padInput() ? buttons.find(padHas) : undefined;
      key.replaceChildren(label, ...button ? [keyBadge(buttonName(button))] : []);
    }
  };

  const row = (className = '') => {
    const el = document.createElement('div');
    el.className = 'pad-key-row ' + className;
    grid.appendChild(el);
    return el;
  };
  const charKeys = (text: string, line: HTMLElement) => {
    for (const char of text) {
      const key = panel.button(char, () => append(written(char)), line);
      key.classList.add('pad-char');
      chars.push({ key, char });
    }
  };
  /** A key with a name on it, and the buttons that press it: the first one there is stands beside the name. */
  const namedKey = (label: string, buttons: PanelButton[], click: () => void, line: HTMLElement) => {
    const key = panel.button(label, click, line);
    key.classList.add('pad-named');
    key.setAttribute('aria-label', label);
    key.dataset.shortcut = buttons.join(' ');
    named.push({ key, label, buttons });
    return key;
  };
  const remove = (line: HTMLElement) => eraser = namedKey('Delete', ['square'], () => { value = value.slice(0, -1); show(); }, line);
  const finish = (line: HTMLElement) => next
    ? namedKey(next, ['triangle'], () => { save(); field.dispatchEvent(new Event('pad-next')); }, line)
    : namedKey('Done', ['triangle', 'options'], save, line);
  const keep = (label: string, page: 'shift' | 'symbols', button: PanelButton, line: HTMLElement) =>
    namedKey(label, [button], () => { kept[page] = !kept[page]; showChars(); }, line);

  // Only what is said gets words: a field for a password or a name does not ask for them.
  for (const words of field.dataset.padWords === undefined ? [] : [quickWords, savedPhrases()]) {
    if (!words.length) continue;
    const line = row('pad-words');
    for (const word of words) panel.button(word, () => append(/\S$/.test(value) && word !== '?' ? ' ' + word : word), line);
  }
  let eraser: HTMLButtonElement | null = null, shift: HTMLButtonElement | null = null, symbols: HTMLButtonElement | null = null;
  let last: HTMLElement;
  if (numeric) {
    for (const digits of NUMBERS) charKeys(digits, row('pad-numbers'));
    last = row('pad-key-actions');
    remove(last);
    finish(last);
  } else {
    LETTERS.forEach(({ chars, before }, i) => {
      const line = row();
      line.style.setProperty('--before', String(before));
      if (i === 3) shift = keep('Shift', 'shift', 'l1', line);
      charKeys(chars, line);
      if (i === 1) line.lastElementChild!.classList.add('pad-edge');
      if (i === 0) remove(line);
      if (i === 2) finish(line);
    });
    last = row('pad-key-actions');
    symbols = keep('Symbols', 'symbols', 'l2', last);
    namedKey('Space', ['r1'], () => append(' '), last).classList.add('pad-space');
  }
  if (secret) {
    const reveal = namedKey('Show', ['r2'], () => { shown = !shown; reveal.setAttribute('aria-pressed', String(shown)); show(); }, last);
    reveal.setAttribute('aria-pressed', 'false');
  }
  if (sends) namedKey(sends, ['r2'], send, last);
  if (next) namedKey('Done', ['options'], save, last);
  namedKey('Back', ['circle'], () => panel.close(), last).dataset.padBack = '';
  const stopNames = [onFamilyChange(showNames), onPadChange(showNames)];
  showNames();
  showChars();

  let before: Buttons | null = null; // Null: whatever is down now was pressed before, and does not count.
  let deleting: number | null = null;
  /** True where the button is held and went down while the keyboard was in front. */
  const hold = (page: 'shift' | 'symbols', down: boolean) => { if (held[page] !== down) { held[page] = down; showChars(); } };
  const release = () => {
    before = null; deleting = null;
    hold('shift', false); hold('symbols', false);
    if (peek) { peek = false; show(); }
  };
  const press = (button: PanelButton) => panel.el.querySelector<HTMLButtonElement>('[data-shortcut~="' + button + '"]')?.click();
  function frame(pressed: Buttons, now: number): boolean {
    const old = before;
    before = new Set(pressed);
    if (!old) return false;
    const fresh = (button: PanelButton) => pressed.has(button) && !old.has(button);
    if (peek && !pressed.has('r2')) { peek = false; show(); }
    const onDelete = document.activeElement === eraser;
    if (!pressed.has('square') && !(pressed.has('cross') && onDelete)) deleting = null;
    else if (deleting !== null && now - deleting >= DELETE_ALL_MS) { deleting = null; value = ''; show(); }
    if (!numeric) {
      // Cross in the same frame still types: this only changes what.
      hold('shift', pressed.has('l1') && (held.shift || fresh('l1')));
      hold('symbols', pressed.has('l2') && (held.symbols || fresh('l2')));
    }
    if (fresh('square') || fresh('cross') && onDelete) deleting = now;
    const once = (['options', 'triangle', 'square', 'r1'] as const).find(fresh) ?? (sends && fresh('r2') ? 'r2' : undefined);
    if (once) { press(once); return true; }
    if (fresh('r2') && secret) { peek = true; show(); }
    return false;
  }

  const mine: Open = { el: panel.el, frame, release };
  open = mine;
  if (sends) field.addEventListener('pad-leave', panel.close);
  panel.onClose(() => {
    if (open === mine) open = null;
    for (const stop of stopNames) stop();
    if (sends) { field.removeEventListener('pad-leave', panel.close); store(); }
    closed?.();
  });
  show();
  grid.querySelector('button')!.focus();
}
