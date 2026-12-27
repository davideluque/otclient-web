import { Direction } from '../player';
import { keepInView, onPadChange, showHints, watchFade, type Hint, type PadInput, type PadInputDetail } from '../ui/gamePanel';
import { markSyntheticBack } from '../syntheticBack';
import { buttonName, onFamilyChange } from './buttonNames';
import { textEntry } from './textKeyboard';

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
export function neighbour(rects: readonly DOMRect[], index: number, dir: Direction, byRow = false): number {
  if (index < 0) return 0;
  const vertical = dir === Direction.North || dir === Direction.South;
  const sign = dir === Direction.North || dir === Direction.West ? -1 : 1;
  const origin = rects[index];
  let winner = index, best = Infinity, rowDistance = Infinity;
  rects.forEach((rect, i) => {
    const dx = rect.left + rect.width/2 - origin.left - origin.width/2;
    const dy = rect.top + rect.height/2 - origin.top - origin.height/2;
    const forward = (vertical ? dy : dx) * sign;
    if (forward < 1) return;
    const cross = Math.abs(vertical ? dx : dy);
    if (byRow) {
      const row = Math.abs(rect.top - origin.top);
      if (!vertical && row > 1 || vertical && (row < 1 || row > rowDistance + 1)) return;
      if (vertical && row < rowDistance - 1) { best = Infinity; rowDistance = row; }
    }
    // Phrase buttons vary in width. Align their starting edges to preserve the first column.
    const cost = byRow && vertical ? Math.abs(rect.left-origin.left) : forward + cross * 3;
    if (cost < best) { best = cost; winner = i; }
  });
  return winner;
}

const dialogCleanups = new WeakMap<HTMLElement, (() => void)[]>();
/** Remove a pad dialog and run its onClose cleanups, whoever closes it. */
export function closeDialog(el: Element): void {
  el.remove();
  if (!(el instanceof HTMLElement)) return;
  const cleanups = dialogCleanups.get(el);
  if (cleanups) for (const cleanup of cleanups.splice(0)) cleanup();
}

export const selectAndBack: readonly Hint[] = [[['cross'],'Select'], [['circle'],'Back']];
/** A panel opened from the controller. `hints` is its line of buttons; null when the pad does nothing in it. */
export function dialog(title: string, hints: readonly Hint[] | null = selectAndBack) {
  const el = document.createElement('section');
  el.className = 'gp-panel';
  el.dataset.padDialog = '';
  el.setAttribute('role','dialog');
  el.setAttribute('aria-label', title);
  const heading = document.createElement('h2');
  heading.className = 'gp-title';
  heading.textContent = title;
  el.appendChild(heading);
  document.body.appendChild(el);
  const cleanups: (() => void)[] = [];
  dialogCleanups.set(el, cleanups);
  let setHints: (next: readonly Hint[]) => void = () => {};
  if (hints) {
    const line = document.createElement('p');
    line.className = 'gp-hints';
    el.appendChild(line);
    const draw = () => showHints(line, buttonName, hints!);
    line.addEventListener('pad-input', event => {
      const { input } = (event as CustomEvent<PadInputDetail>).detail;
      if (input === 'activate') return;
      event.preventDefault();
      if (input === 'back') back(el);
    });
    draw();
    setHints = next => { hints = next; draw(); };
    cleanups.push(onFamilyChange(draw), onPadChange(draw));
  }
  const button = (label: string, click: () => void, parent: HTMLElement = el) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'gp-button';
    b.textContent = label;
    b.addEventListener('click', click);
    parent.appendChild(b);
    return b;
  };
  const lists = new Map<HTMLElement, () => void>();
  cleanups.push(() => { for (const stop of lists.values()) stop(); });
  return { el, heading, button,
    /** Other words for the buttons, when what they do changes. */
    setHints: (next: readonly Hint[]) => setHints(next),
    /** The part that scrolls, without a scrollbar, when it is longer than the screen. */
    list(className = '') {
      // The spell editor replaces its list with every view.
      lists.forEach((stop, old) => { if (!old.isConnected) { stop(); lists.delete(old); } });
      const list = document.createElement('div');
      list.className = 'gp-list ' + className;
      el.appendChild(list);
      lists.set(list, watchFade(list));
      return list;
    },
    /** A button for a mouse or finger; a controller has its own for this. */
    touchButton(label: string, click: () => void, parent: HTMLElement = el) {
      const b = button(label, click, parent);
      b.classList.add('gp-touch');
      return b;
    },
    /** For a panel with nothing to select: keeps keys out of what is behind it. A visible Close can take the focus next. */
    focusSelf() { el.tabIndex = -1; el.focus(); },
    /** Run when the dialog closes, e.g. to stop following button-name changes. */
    onClose(cleanup: () => void) { cleanups.push(cleanup); },
    close: () => closeDialog(el) };
}
/** A switch is as large as its row: alone at the right edge it is never the nearest thing (#894). */
const rowOf = (item: HTMLElement): HTMLElement =>
  item instanceof HTMLInputElement && item.type === 'checkbox' && item.closest('label') || item;
/** Brings what was just selected into view, clear of a list's fades. */
function follow(item: HTMLElement) {
  const list = item.closest<HTMLElement>('.gp-list');
  if (list && list.scrollHeight > list.clientHeight) keepInView(list, item);
  else rowOf(item).scrollIntoView({ block: 'nearest', inline: 'nearest' });
}

// A webOS keyboard may require a trusted activation event. Provide text
// entry from real gamepad edges even on browsers that ignore scripted click.
let adjusting: HTMLInputElement | null = null;
const gridOrigin = new WeakMap<HTMLElement, HTMLElement>();
/** Opens the on-screen keyboard; the grid that is left stays selected on this field. */
function write(scope: HTMLElement, field: HTMLInputElement | HTMLTextAreaElement): void {
  gridOrigin.set(scope, field);
  // A draft waits to be sent, or to be written further: the field stays selected.
  textEntry(field, field.dataset.padSend === undefined ? undefined : () => { if (visible(field)) focusFromPad(scope, field); });
}

function isTextField(item: HTMLElement): item is HTMLInputElement | HTMLTextAreaElement {
  return item instanceof HTMLTextAreaElement || item instanceof HTMLInputElement
    && ['text','number','password','search','email','tel','url'].includes(item.type);
}

// webOS can open its system keyboard as soon as an editable field takes
// focus. Leave the real field in place for pointer/keyboard entry. Give pad
// focus to a temporary accessible button and draw the ring on the field.
const representedField = new WeakMap<HTMLElement, HTMLElement>();

export function focusFromPad(scope: HTMLElement, item: HTMLElement) {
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
  item.after(target);
  item.classList.add('pad-field-ring');
  target.addEventListener('blur', () => {
    item.classList.remove('pad-field-ring');
    target.remove();
  }, { once: true });
  target.addEventListener('click', () => write(scope, item));
  target.addEventListener('keydown', event => {
    if (event.key === 'Enter') {
      event.preventDefault();
      write(scope, item);
    } else if (event.key.length === 1 || event.isComposing || event.key === 'Dead') {
      // Native text insertion goes to the focused field after keydown.
      item.focus();
    }
  });
  target.focus({ preventScroll: true });
}

/** Offers a button to a surface with its own controls (`data-pad-input`); true when it took it. */
export function padInputTo(scope: HTMLElement, input: PadInput, repeat = false, keys = false): boolean {
  return scope.dataset.padInput !== undefined
    && !scope.dispatchEvent(new CustomEvent<PadInputDetail>('pad-input', { cancelable: true, detail: { input, repeat, keys } }));
}

/** Text without buttons in it (changelog, a book) moves by a part of what is in view. `data-pad-scroll="stick"` leaves it to the right stick. */
function scrollText(scope: HTMLElement, by: 1 | -1): boolean {
  const text = scope.querySelector<HTMLElement>('[data-pad-scroll=""]');
  if (!text) return false;
  text.scrollTop += by * text.clientHeight / 4;
  return true;
}
/** Something in the surface can be selected. */
export const hasChoices = (scope: HTMLElement): boolean => Array.from(scope.querySelectorAll<HTMLElement>(selectable)).some(visible);
/** Selects what a surface marks with `data-pad-start`, if nothing in it is selected. True when it did. */
export function focusStart(scope: HTMLElement): boolean {
  // A menu that just closed keeps the focus on its hidden button until the next frame.
  const active = document.activeElement;
  if (active instanceof HTMLElement && active !== document.body && visible(active)) return false;
  const start = scope.querySelector<HTMLElement>('[data-pad-start]');
  if (!start || !visible(start)) return false;
  focusFromPad(scope, start);
  return true;
}
/** Back from the buttons beside a panel to where the panel starts. False when nothing beside it was selected. */
export function leaveAside(scope: HTMLElement): boolean {
  const active = document.activeElement;
  if (!active?.closest('[data-pad-aside]') || !scope.contains(active)) return false;
  const inside = Array.from(scope.querySelectorAll<HTMLElement>(selectable)).filter(el => !el.closest('[data-pad-aside]') && visible(el));
  const start = inside.find(el => el.matches('[data-pad-start]')) ?? inside[0];
  if (!start) return false;
  focusFromPad(scope, start);
  follow(start);
  return true;
}
export function focusAction(scope: HTMLElement, action: 'activate' | Direction, fromPad = true, repeat = false): void {
  if (padInputTo(scope, action === 'activate' ? action : (['up','right','down','left'] as const)[action], repeat, !fromPad)) return;
  const items = Array.from(scope.querySelectorAll<HTMLElement>(selectable)).filter(visible);
  const vertical = action === Direction.North || action === Direction.South;
  if (!items.length) { if (vertical) scrollText(scope, action === Direction.South ? 1 : -1); return; }
  const origin = document.activeElement === document.body ? gridOrigin.get(scope) : document.activeElement;
  const logicalOrigin = origin instanceof HTMLElement ? representedField.get(origin) ?? origin : null;
  const index = logicalOrigin ? items.indexOf(logicalOrigin) : -1;
  // With nothing selected, a press takes what the panel starts with: Cancel in a question.
  const item = items[index] ?? (action === 'activate' ? items.find(el => el.matches('[data-pad-start]')) : undefined) ?? items[0];
  if (action === 'activate') {
    if (isTextField(item)) write(scope, item);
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
    const row = item.closest('.pad-key-row,[data-pad-row]');
    if (row && index >= 0) {
      const horizontal = action === Direction.East || action === Direction.West;
      const adjacent = action === Direction.North ? row.previousElementSibling : row.nextElementSibling;
      const candidates = horizontal ? items.filter(key => key.parentElement === row)
        : items.filter(key => key === item || key.parentElement === adjacent);
      const next = neighbour(candidates.map(key => key.getBoundingClientRect()), candidates.indexOf(item), action);
      if (fromPad) focusFromPad(scope, candidates[next]); else candidates[next].focus();
      follow(candidates[next]);
      return;
    }
    // What stands beside a panel is reached sideways: down from its last row must not leave it.
    // Up and down lead back into the panel, so nobody gets stuck there after a click.
    const aside = item?.closest('[data-pad-aside]') ?? null;
    const near = vertical ? items.filter(other => (other.closest('[data-pad-aside]') ?? null) === aside) : items;
    const at = item ? near.indexOf(item) : -1, next = neighbour(near.map(item =>
      // Side by side below a wide field, each is far from its middle: up and down see them as one (`data-pad-together`).
      (vertical && item.closest('[data-pad-together]') || rowOf(item)).getBoundingClientRect()), at, action);
    // Only what is marked as below comes after the last row, and up from there leads back to it.
    const beyond = next !== at && near.length > 1 ? undefined
      : action === Direction.South && !aside ? items.find(other => other.matches('[data-pad-below]'))
        : action === Direction.North && item?.matches('[data-pad-below]') ? items.filter(other => !other.closest('[data-pad-aside]')).pop() : undefined;
    if (beyond) {
      if (fromPad) focusFromPad(scope, beyond); else beyond.focus();
      follow(beyond);
      return;
    }
    if (aside && vertical && next === at && !item?.matches('[data-pad-below]') && leaveAside(scope)) return;
    if (vertical && (next === at || near.length === 1) && scrollText(scope, action === Direction.South ? 1 : -1)) return;
    if (fromPad) focusFromPad(scope, near[next]); else near[next].focus();
    follow(near[next]);
  }
}

export function back(scope: HTMLElement | null): void {
  if (!scope) { document.querySelector<HTMLButtonElement>('.game-menu-btn')?.click(); return; }
  if (padInputTo(scope, 'back')) return;
  if (scope instanceof HTMLDialogElement && scope.open) {
    if (scope.dispatchEvent(new Event('cancel', { cancelable: true })) && scope.open) scope.close();
    return;
  }
  const close = scope.querySelector<HTMLButtonElement>('[data-pad-back],button[aria-label^="Close" i],.action-sheet .cancel,.death-dialog .continue,.trade-actions button:not(.accept)');
  if (close) { close.click(); return; }
  if (scope.matches('.pad-keyboard')) { closeDialog(scope); return; }
  if (scope.matches('.game-menu-pane')) { document.querySelector<HTMLElement>('.game-menu-backdrop')?.click(); return; }
  document.dispatchEvent(markSyntheticBack(new KeyboardEvent('keydown', { key:'Escape', code:'Escape', bubbles:true, cancelable:true })));
}
