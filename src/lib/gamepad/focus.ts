import { Direction } from '../player';

const dialogs = [
  'dialog[open]', '[data-pad-dialog]', '[role="dialog"]',
  '.settings-pane', '.changelog-pane', '.vip-list', '.spell-customizer', '.death-dialog',
  '.action-sheet-backdrop', '.full-chat',
  '.text-window', '.shop-pane', '.trade-pane',
].join(',');
const selectable = 'button:enabled,input:enabled,textarea:enabled,select:enabled,[tabindex="0"]';
function visible(el: HTMLElement): boolean {
  return el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';
}
// A closed menu is translated off screen and still has a layout rectangle.
const surfaces = dialogs + ',.jamera-login,.game-menu-pane';
const openSurfaces = dialogs + ',.jamera-login:not([hidden]),.game-menu-pane.open';
export function observeSurfaces(changed: () => void) {
  const roots = new Set<Element>(document.querySelectorAll(surfaces));
  function discover(node: Node) {
    if (!(node instanceof Element)) return;
    if (node.matches(surfaces)) { roots.add(node); changed(); }
    if (node.childElementCount) {
      for (const surface of node.querySelectorAll(surfaces)) { roots.add(surface); changed(); }
    }
  }
  const observer = new MutationObserver(records => {
    for (const record of records) {
      if (record.type === 'attributes') {
        const target = record.target as Element;
        if (roots.has(target)) {
          if (!target.matches(surfaces)) roots.delete(target);
          changed(); continue;
        }
        if (target.matches(surfaces)) { roots.add(target); changed(); continue; }
        // A wrapper can hide or reveal a mounted dialog.
        if (target.childElementCount && [...roots].some(root => target.contains(root))) changed();
      } else {
        // These renderers replace output rows as messages, cooldowns and metrics change.
        // Their interactive parent (such as full chat) is still observed independently.
        if (record.target instanceof Element && record.target.matches(
          '.chat-glance-stack,.full-chat-messages,.quick-chat-messages,.game-metrics,.controller-hud li',
        )) continue;
        for (const node of record.addedNodes) discover(node);
        for (const node of record.removedNodes) {
          if (!(node instanceof Element)) continue;
          for (const root of roots) if (node.contains(root) && !root.isConnected) { roots.delete(root); changed(); }
        }
      }
    }
  });
  observer.observe(document.body,{childList:true,subtree:true,attributes:true,attributeFilter:['class','style','hidden','role','open','data-pad-dialog']});
  return observer;
}

export function topSurface(): HTMLElement | null {
  let best: HTMLElement | null = null;
  let height = -Infinity;
  for (const el of document.querySelectorAll<HTMLElement>(openSurfaces)) {
    if (!visible(el)) continue;
    let node: HTMLElement | null = el;
    let z = 0;
    while (node && !z) { z = Number.parseInt(getComputedStyle(node).zIndex) || 0; node = node.parentElement; }
    if (el.matches('dialog[open]')) z = Infinity; // Native modal dialogs occupy the browser's top layer.
    if (z >= height) { height = z; best = el; }
  }
  return best;
}

/** Directional search in CSS pixels. Prefer the same row/column where possible. */
export function neighbour(rects: readonly DOMRect[], index: number, dir: Direction): number {
  if (index < 0) return 0;
  const vertical = dir === Direction.North || dir === Direction.South;
  const sign = dir === Direction.North || dir === Direction.West ? -1 : 1;
  const origin = rects[index];
  let winner = index, best = Infinity;
  rects.forEach((rect, i) => {
    const dx = rect.left + rect.width/2 - origin.left - origin.width/2;
    const dy = rect.top + rect.height/2 - origin.top - origin.height/2;
    const forward = (vertical ? dy : dx) * sign;
    if (forward < 1) return;
    const cross = Math.abs(vertical ? dx : dy);
    const cost = forward + cross * 3;
    if (cost < best) { best = cost; winner = i; }
  });
  return winner;
}

export function dialog(title: string) {
  const el = document.createElement('section');
  el.dataset.padDialog = '';
  el.setAttribute('role','dialog');
  el.setAttribute('aria-label', title);
  const heading = document.createElement('h2');
  heading.textContent = title;
  el.appendChild(heading);
  document.body.appendChild(el);
  const button = (label: string, click: () => void, parent: HTMLElement = el) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = label;
    b.addEventListener('click', click);
    parent.appendChild(b);
    return b;
  };
  return { el, button, close: () => el.remove() };
}

// A webOS keyboard may require a trusted activation event. Provide text
// entry from real gamepad edges even on browsers that ignore scripted click.
let adjusting: HTMLInputElement | null = null;
const gridOrigin = new WeakMap<HTMLElement, HTMLElement>();
let nativeDefault = false;
try { nativeDefault = localStorage.getItem('jamera.tv.nativeTextEntry') === 'true'; } catch { /* Optional. */ }
export function prefersNativeKeyboard(): boolean { return nativeDefault; }
export function setNativeKeyboardDefault(on: boolean): void {
  nativeDefault = on;
  try { localStorage.setItem('jamera.tv.nativeTextEntry',String(on)); } catch { /* Session only. */ }
}

let finishNative: (() => void) | null = null;
let nativeHidden = false;
export function nativeKeyboardHidden(): boolean { return nativeHidden; }
export function nativeKeyboardOpen(): boolean { return finishNative !== null; }
export function dismissNativeKeyboard(): void { finishNative?.(); }

function nativeTextEntry(scope: HTMLElement, field: HTMLInputElement | HTMLTextAreaElement): void {
  dismissNativeKeyboard();
  gridOrigin.set(scope,field);
  function cleanup() {
    field.removeEventListener('blur',blur);
    document.removeEventListener('keyboardStateChange',visibility);
    finishNative = null;
    nativeHidden = false;
  }
  function finish() {
    cleanup();
    if (scope.isConnected && field.isConnected) focusFromPad(scope,field);
  }
  function blur(event: Event) {
    if ((event as FocusEvent).relatedTarget) cleanup(); // Preserve a deliberate pointer or keyboard focus change.
    else finish();
  }
  function visibility(event: Event) {
    // webOS temporarily hides the keyboard for voice and USB input. Keep the
    // target until blur, Back, or the next deliberate pad navigation.
    nativeHidden = (event as CustomEvent).detail?.visibility === false;
  }
  finishNative = finish;
  field.addEventListener('blur',blur);
  document.addEventListener('keyboardStateChange',visibility);
  field.focus();
}

function textEntry(scope: HTMLElement, field: HTMLInputElement | HTMLTextAreaElement): void {
  gridOrigin.set(scope,field);
  const panel = dialog(field.getAttribute('aria-label') || 'Enter text');
  const secret = field instanceof HTMLInputElement && field.type === 'password';
  const output = document.createElement('output');
  let value = field.value;
  const show = () => {
    output.textContent = secret ? '•'.repeat(value.length) : value;
    output.scrollLeft = output.scrollWidth;
  };
  show();
  panel.el.appendChild(output);
  const grid = document.createElement('div');
  grid.className = 'pad-keys';
  panel.el.appendChild(grid);
  const numeric = field instanceof HTMLInputElement && field.type === 'number';
  let shifted = false;
  let symbols = false;
  panel.el.classList.add('pad-keyboard');
  const append = (char: string) => {
    if (field.maxLength >= 0 && value.length >= field.maxLength) return;
    value += char;
    show();
  };
  const makeRow = () => {
    const row = document.createElement('div');
    row.className = 'pad-key-row';
    grid.appendChild(row);
    return row;
  };
  function draw(focusLabel?: string): void {
    grid.textContent = '';
    const rows = numeric ? ['123', '456', '789', '0'] : symbols
      ? ['!"#$%&\'()*', '+,-./:;<=>', '?@[\\]^_`', '{|}~']
      : ['1234567890', 'qwertyuiop', 'asdfghjkl', 'zxcvbnm', '.,-_@!?'];
    for (const chars of rows) {
      const row = makeRow();
      for (const char of shifted && !symbols ? chars.toUpperCase() : chars) {
        panel.button(char, () => append(char), row);
      }
    }
    const actions = makeRow();
    actions.classList.add('pad-key-actions');
    if (!numeric) {
      if (!symbols) {
        const shift = panel.button('Shift', () => { shifted = !shifted; draw('Shift'); }, actions);
        shift.setAttribute('aria-pressed', String(shifted));
      }
      const toggle = symbols ? 'Letters' : 'Symbols';
      panel.button(toggle, () => { symbols = !symbols; draw(symbols ? 'Letters' : 'Symbols'); }, actions);
      panel.button('Space', () => append(' '), actions).dataset.shortcut = 'triangle';
    }
    panel.button('Delete', () => { value = value.slice(0,-1); show(); }, actions).dataset.shortcut = 'square';
    const commit = () => {
      field.value = value;
      field.dispatchEvent(new Event('input', { bubbles: true }));
      field.dispatchEvent(new Event('change', { bubbles: true }));
      panel.close();
    };
    panel.button('Done',commit,actions).dataset.shortcut = 'options';
    if (document.documentElement.classList.contains('tv-layout')) panel.button('TV keyboard', () => {
      commit();
      nativeTextEntry(scope,field);
    },actions);
    panel.button('Cancel', () => panel.close(), actions).dataset.padBack = '';
    const keys = Array.from(grid.querySelectorAll('button'));
    (keys.find(key => key.textContent === focusLabel) ?? keys[0]).focus();
  }
  draw();
  const hint = document.createElement('p');
  hint.textContent = numeric ? '□ Delete · Options Done · ○ Cancel' : '□ Delete · △ Space · Options Done · ○ Cancel';
  panel.el.appendChild(hint);

}

function isTextField(item: HTMLElement): item is HTMLInputElement | HTMLTextAreaElement {
  return item instanceof HTMLTextAreaElement || item instanceof HTMLInputElement
    && ['text','number','password','search','email','tel','url'].includes(item.type);
}

// webOS can open its system keyboard as soon as an editable field takes
// focus. Leave the real field in place for pointer/keyboard entry. Give pad
// focus to a temporary accessible button and draw the ring on the field.
const representedField = new WeakMap<HTMLElement, HTMLElement>();

function focusFromPad(scope: HTMLElement, item: HTMLElement) {
  if (!isTextField(item)) { item.focus(); return; }
  if (document.activeElement instanceof HTMLElement && representedField.get(document.activeElement) === item) return;

  const target = document.createElement('span');
  target.tabIndex = -1;
  target.className = 'pad-field-target';
  target.setAttribute('role', 'button');
  const label = item.getAttribute('aria-label') || item.labels?.[0]?.textContent || item.placeholder || 'text';
  target.setAttribute('aria-label', 'Edit ' + label);
  target.textContent = item instanceof HTMLInputElement && item.type === 'password'
    ? '•'.repeat(item.value.length) : item.value;
  representedField.set(target, item);
  const hint = document.createElement('span');
  if (document.documentElement.classList.contains('tv-layout')) {
    hint.className = 'pad-field-hint';
    hint.textContent = nativeDefault ? '✕ TV keyboard · Hold ✕ Grid' : '✕ Grid · Hold ✕ TV keyboard';
    item.after(hint);
  }
  item.after(target);
  item.classList.add('pad-field-ring');
  target.addEventListener('blur', () => {
    item.classList.remove('pad-field-ring');
    target.remove();
    hint.remove();
  }, { once: true });
  const activate = () => document.documentElement.classList.contains('tv-layout') && nativeDefault ? nativeTextEntry(scope,item) : textEntry(scope,item);
  target.addEventListener('click', activate);
  target.addEventListener('keydown', event => {
    if (event.key === 'Enter') {
      event.preventDefault();
      activate();
    } else if (event.key.length === 1 || event.isComposing || event.key === 'Dead') {
      // Native text insertion goes to the focused field after keydown.
      item.focus();
    }
  });
  target.focus({ preventScroll: true });
}

export function focusAction(scope: HTMLElement, action: 'activate' | Direction, fromPad = true, alternate = false): void {
  const items = Array.from(scope.querySelectorAll<HTMLElement>(selectable)).filter(visible);
  if (!items.length) return;
  const origin = document.activeElement === document.body ? gridOrigin.get(scope) : document.activeElement;
  const logicalOrigin = origin instanceof HTMLElement ? representedField.get(origin) ?? origin : null;
  const index = logicalOrigin ? items.indexOf(logicalOrigin) : -1;
  const item = items[Math.max(0,index)];
  if (action === 'activate') {
    if (isTextField(item)) {
      if (document.documentElement.classList.contains('tv-layout') && nativeDefault !== alternate) nativeTextEntry(scope,item);
      else textEntry(scope,item);
    }
    else {
      item.focus();
      if (item instanceof HTMLInputElement && item.type === 'range') {
        adjusting = adjusting === item ? null : item;
      } else if (fromPad && item instanceof HTMLSelectElement && item.options.length) {
        item.selectedIndex = (item.selectedIndex + 1) % item.options.length;
        item.dispatchEvent(new Event('change', { bubbles: true }));
      } else item.click();
    }
  } else if (item === adjusting && item instanceof HTMLInputElement && [1,3].includes(action)) {
    if (action === Direction.East) item.stepUp(); else item.stepDown();
    item.dispatchEvent(new Event('input', { bubbles: true }));
  } else {
    adjusting = null;
    const row = item.closest('.pad-key-row');
    if (row && index >= 0) {
      const horizontal = action === Direction.East || action === Direction.West;
      const adjacent = action === Direction.North ? row.previousElementSibling : row.nextElementSibling;
      const candidates = horizontal ? items.filter(key => key.parentElement === row)
        : items.filter(key => key === item || key.parentElement === adjacent);
      const next = neighbour(candidates.map(key => key.getBoundingClientRect()), candidates.indexOf(item), action);
      candidates[next].focus();
      candidates[next].scrollIntoView({ block: 'nearest', inline: 'nearest' });
      return;
    }
    const next = neighbour(items.map((el) => el.getBoundingClientRect()), index, action);
    if (fromPad) focusFromPad(scope, items[next]); else items[next].focus();
    items[next].scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }
}

export function back(scope: HTMLElement | null): void {
  if (!scope) { document.querySelector<HTMLButtonElement>('.game-menu-btn')?.click(); return; }
  if (scope instanceof HTMLDialogElement && scope.open) {
    if (scope.dispatchEvent(new Event('cancel', { cancelable: true })) && scope.open) scope.close();
    return;
  }
  const close = scope.querySelector<HTMLButtonElement>('[data-pad-back],button[aria-label^="Close" i],.action-sheet .cancel,.death-dialog .continue,.trade-actions button:not(.accept)');
  if (close) { close.click(); return; }
  if (scope.matches('.pad-keyboard')) { scope.remove(); return; }
  if (scope.matches('.game-menu-pane')) { document.querySelector<HTMLElement>('.game-menu-backdrop')?.click(); return; }
  document.dispatchEvent(new KeyboardEvent('keydown', { key:'Escape', code:'Escape', bubbles:true }));
}
