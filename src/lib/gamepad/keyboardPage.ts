import './keyboardPage.css';
import { parseHotkey } from '../hotkey';
import { hotkeyItemName, hotkeyItemUse, itemAssigned } from '../items/hotkeyItems';
import { keyboardLayout } from '../jamera/gameKeys';
import { fixedKey, gameActions, keyLabel, keyRows, modifiers, placeOf, repeatable, ringNumber, type KeyMap, type Layout, type Modifier } from '../keyMap';
import { showPopup } from '../ui/popup';
import { focusAction, type dialog } from './focus';
import { drawHotkey, hotkeyName } from './hotkeyArt';
import type { HotkeyOwner } from './hotkeyOwner';
import { drawHotkeyPicker } from './hotkeyPicker';
import type { Presets } from './presets';

const widths: Record<string, number> = {
  Backspace:1.8, Tab:1.5, Backslash:1.3, CapsLock:1.8, Enter:2.1, ShiftLeft:2.4, ShiftRight:2.5,
  ControlLeft:1.4, MetaLeft:1.4, AltLeft:1.4, Space:6,
};
const fixedWords: Record<string, string> = { walk:'walk', turn:'turn', stop:'stop', help:'help', chat:'chat', stay:'keep chatting' };
const reasons: Record<string, string> = {
  walk:'walks', turn:'turns', stop:'stops', help:'shows help', chat:'opens chat', stay:'keeps chat open',
  reserved:"can't be chosen", browser:'belongs to the browser',
};
interface KeyboardPage {
  keys: KeyMap;
  owner: HotkeyOwner | null;
  change(): void;
  presets?: Presets;
  edit(): void;
  itemChoices?: string[];
  place?: string;
  set?: number;
}

/** A key and its choices stay on screen together. Only the choices scroll. */
export function drawKeyboardPage(panel: ReturnType<typeof dialog>, { keys, owner, change, presets, edit, itemChoices, place: start = 'KeyF', set = 0 }: KeyboardPage) {
  const { el } = panel;
  el.classList.add('key-editor');
  function make<K extends keyof HTMLElementTagNameMap>(tag: K, parent: HTMLElement, name = '', text = '') {
    const part = parent.appendChild(document.createElement(tag));
    part.className = name;
    part.textContent = text;
    return part;
  }
  const item = itemChoices && hotkeyItemName(parseHotkey(itemChoices[0]).item!);
  const prompt = item ? 'Click a key, or press it, for ' + item + '.' : 'Click a key, or press it. Then choose below what it does.';
  let modifier: Modifier = modifiers.find(prefix => prefix && start.startsWith(prefix)) ?? '';
  let code = start.slice(modifier.length), layout: Layout | undefined;
  const place = () => modifier + code;
  const line = make('div', el, 'key-line'), tabs = make('div', line, 'gp-tabs');
  tabs.setAttribute('role', 'tablist');
  const groups = modifiers.map(prefix => {
    const tab = make('button', tabs, '', prefix ? prefix.slice(0, -1) + ' + key' : 'Key alone');
    tab.type = 'button';
    tab.setAttribute('role', 'tab');
    tab.onclick = () => {
      if (uses) uses.hidden = true;
      modifier = prefix;
      if (fixedKey(place(), keys.mac)) code = 'KeyG';
      show();
    };
    return tab;
  });
  const status = make('span', line);
  status.setAttribute('role', 'status');
  const board = make('div', el, 'key-board');
  const buttons = new Map<string, HTMLButtonElement>();
  for (const row of keyRows) {
    const strip = make('div', board);
    strip.dataset.padRow = '';
    for (const key of row) {
      const button = make('button', strip);
      button.type = 'button';
      button.style.flexGrow = String(widths[key] ?? 1);
      button.onclick = () => choose(key, modifier);
      button.onfocus = () => {
        for (const other of buttons.values()) other.tabIndex = other === button ? 0 : -1;
      };
      buttons.set(key, button);
    }
  }
  const note = make('div', el, 'key-note');
  const bar = make('div', el, 'key-bar'), badge = make('span', bar, 'gp-key');
  const detail = make('div', bar), name = make('b', detail), about = make('small', detail);
  const tick = make('button', bar, 'settings-switch', 'Repeat while held');
  tick.type = 'button';
  tick.setAttribute('role', 'checkbox');
  tick.onclick = () => assign(keys.binding(place(), set), !keys.repeats(place(), set));
  const remove = panel.button('Take off', () => assign(''), bar);
  const picker = itemChoices ? null : drawHotkeyPicker(panel, { owner, current: keys.binding(place(), set), turns: false, keyboard: true, assign });
  const uses = itemChoices && panel.list('key-uses');
  if (uses) uses.hidden = true;
  if (uses && itemChoices) for (const word of itemChoices) {
    panel.button(hotkeyItemUse(parseHotkey(word).item!), () => assign(word), uses);
  }
  const foot = make('div', el, 'key-foot');
  if (presets) {
    make('span', foot, '', 'Preset: ' + presets.names()[presets.active]);
    panel.button('Change', edit, foot);
  }
  const original = 'Keys as at the start';
  const reset = panel.button(original, () => {
    if (reset.textContent === original) { reset.textContent = 'Reset keys for good'; return; }
    keys.reset();
    show();
  }, foot);
  reset.onblur = () => { reset.textContent = original; };

  function assign(value: string, again?: boolean) {
    const where = place(), before = keys.binding(where, set);
    if (fixedKey(where, keys.mac)) return;
    if (!keys.assign(where, value, again, set)) { status.textContent = 'There is no room for this hotkey.'; return; }
    if (ringNumber(where) !== null) change();
    if (parseHotkey(value).item) itemAssigned();
    const lost = gameActions.has(before) && !keys.find(before, set) ? hotkeyName(before) + ' has no key now. You find it under Actions.' : '';
    if (itemChoices) {
      panel.close();
      if (lost) showPopup(lost);
    } else show(lost);
  }

  function choose(key: string, prefix: Modifier) {
    const where = prefix + key, fixed = fixedKey(where, keys.mac);
    if (fixed) {
      status.textContent = keyLabel(where, layout) + ' ' + reasons[fixed] + '. Choose another key.';
      return;
    }
    code = key;
    modifier = prefix;
    show();
    buttons.get(code)?.focus();
    if (itemChoices?.length === 1) assign(itemChoices[0]);
    else if (uses) { uses.hidden = false; uses.querySelector('button')?.focus(); }
  }

  function show(message = '') {
    reset.textContent = original;
    status.textContent = message || prompt;
    groups.forEach((tab, i) => tab.setAttribute('aria-selected', String(modifiers[i] === modifier)));
    note.textContent = modifier === 'Ctrl+' || modifier === 'Alt+' ? keys.mac
      ? "Not tried on a Mac yet, so these keys can't be chosen." : 'Faint keys belong to the browser or the system.' : '';
    const where = place(), chosen = !fixedKey(where, keys.mac);
    for (const [key, button] of buttons) {
      const at = modifier + key, fixed = fixedKey(at, keys.mac), binding = keys.binding(at, set);
      const selected = chosen && key === code;
      button.tabIndex = selected ? 0 : -1;
      button.disabled = fixed === 'browser' || fixed === 'reserved';
      button.setAttribute('aria-disabled', String(!!fixed));
      button.setAttribute('aria-pressed', String(selected));
      const label = key === 'MetaLeft' && !keys.mac ? 'Win' : keyLabel(key, layout);
      const what = fixed ? reasons[fixed] : (hotkeyName(binding) || 'Empty') + (keys.repeats(at, set) ? ', repeats' : '');
      button.setAttribute('aria-label', keyLabel(at, layout) + ': ' + what);
      const word = fixedWords[fixed] || (gameActions.has(binding) ? hotkeyName(binding).toLowerCase() : '');
      button.classList.toggle('game-key', !!word);
      button.classList.toggle('modifier', label + '+' === modifier);
      button.replaceChildren();
      if (binding && !word) drawHotkey(make('span', button, 'key-art'), binding);
      make('b', button, '', label);
      if (word) make('small', button, '', word === 'loot nearby' ? 'loot' : word);
    }
    const value = keys.binding(where, set), hotkey = parseHotkey(value);
    badge.textContent = chosen ? keyLabel(where, layout) : '–';
    name.textContent = chosen ? hotkeyName(value) || 'Empty' : 'Choose another tab';
    about.textContent = hotkey.item ? hotkeyItemUse(hotkey.item) : hotkey.text ?? hotkey.spell?.words ?? '';
    tick.disabled = !repeatable(value) || !!item;
    tick.setAttribute('aria-checked', String(keys.repeats(where, set)));
    remove.disabled = !value || !!item;
    el.classList.toggle('no-choice', !chosen);
    picker?.update(value);
  }

  function keydown(event: KeyboardEvent) {
    const pages = document.querySelectorAll('[data-pad-dialog]');
    if (pages[pages.length - 1] !== el || event.isComposing || document.querySelector('dialog[open]')) return;
    const active = document.activeElement;
    if (event.code === 'Tab') {
      const stops = [...el.querySelectorAll<HTMLElement>('button:enabled:not([tabindex="-1"]),input:enabled')].filter(one => one.getClientRects().length);
      const first = stops[0], last = stops[stops.length - 1];
      if (!el.contains(active) || active === (event.shiftKey ? first : last)) {
        event.preventDefault();
        (event.shiftKey ? last : first)?.focus();
      }
      return;
    }
    if (active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement || event.code === 'Enter' || event.code === 'Escape') return;
    const direction = ['ArrowUp', 'ArrowRight', 'ArrowDown', 'ArrowLeft'].indexOf(event.code);
    if (direction >= 0) {
      event.preventDefault();
      focusAction(el, direction as 0|1|2|3, false, event.repeat);
      return;
    }
    const at = placeOf(event), prefix = modifiers.find(one => one + event.code === at);
    if (!buttons.has(event.code) || prefix === undefined || /^(Shift|Control|Alt|Meta)/.test(event.code)) return;
    // Putting an item here can close the page during this press. It must not also use the item.
    if (!['browser', 'reserved'].includes(fixedKey(at, keys.mac))) event.preventDefault();
    event.stopImmediatePropagation();
    if (!event.repeat) choose(event.code, prefix);
  }
  show();
  buttons.get(code)?.focus();
  void keyboardLayout().then(found => {
    if (!found || !board.isConnected) return;
    layout = found;
    show(status.textContent ?? '');
  });
  window.addEventListener('keydown', keydown, true);
  return () => {
    window.removeEventListener('keydown', keydown, true);
    picker?.destroy();
  };
}
