/**
 * Action sheet — a one-shot bottom sheet of tap actions (mobile
 * context-menu replacement): one button per action plus Cancel.
 * Selecting anything, Cancel, or tapping the backdrop removes it.
 * Self-contained component (joystick.ts pattern): factory, injected
 * styles, explicit handle.
 */

import { watchFade } from './ui/gamePanel';
import { STRIP_EVENT } from './ui/chatStrip';
import type { Deed } from './ui/mouseRules';
import { zIndex } from './ui/tokens';

export interface ActionSheetAction {
  label: string;
  onSelect(): void;
  /** It takes holding the entry this long, while it fills. A short press does nothing but show `text`. */
  hold?: { ms: number; text(): string };
  /** What it does, where a key and a click of the mouse can do the same: a menu for the mouse names the key (ui/mouseRules.ts). */
  deed?: Deed;
}

export interface ActionSheetOptions {
  title?: string;
  /** A sentence below the title, in normal type. */
  note?: string;
  /** A number to choose first, from 1 to `max`; `changed` hears every change. */
  amount?: { value: number; max: number; changed(value: number): void };
  actions: ActionSheetAction[];
  parent?: HTMLElement;
  /** Runs once when the sheet goes away, however it closed (before a selected action runs). */
  onClose?(): void;
  /** The finger that opened it: the sheet stays clear of it, and lifting it chooses nothing. `pointer` while it is still down. */
  finger?: { x: number; y: number; pointer?: number };
  /** The mouse asked for it here: a small menu beside it, and the game stays bright. A TV keeps its box in the middle. */
  mouse?: { x: number; y: number };
}

export interface ActionSheetHandle {
  readonly el: HTMLElement;
  /** Remove the sheet without selecting (same as Cancel). */
  close(): void;
}

const STYLE_ID = 'action-sheet-style';
/** Room between the sheet and the finger that opened it. */
const FINGER_PX = 28;

function ensureStyles(): void {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = `
    .action-sheet-backdrop {
      position: fixed; top: 0; right: 0; bottom: 0; left: 0; z-index: ${zIndex.modal};
      background: rgba(0,0,0,0.45);
    }
    /* The look is ui/gamePanel.css: a sheet at the bottom of a phone, a box in the middle of a TV. */
    .action-sheet.gp-panel {
      overflow-wrap: break-word; overflow-wrap: anywhere;
      left: 0; right: 0; bottom: 0; max-height: 90vh; border-width: 2px 0 0; border-radius: calc(4*var(--px)) calc(4*var(--px)) 0 0;
      padding: calc(10*var(--px)) calc(10*var(--px) + var(--game-inset-right, env(safe-area-inset-right, 0px))) calc(10*var(--px) + var(--game-inset-bottom, env(safe-area-inset-bottom, 0px))) calc(10*var(--px) + var(--game-inset-left, env(safe-area-inset-left, 0px)));
    }
    .tv-layout .action-sheet.gp-panel {
      right: auto; bottom: auto; left: 50%; top: 47%; transform: translate(-50%,-50%); width: min(94vw, calc(560*var(--gp-u))); max-height: 76vh;
      border-width: 2px; border-radius: calc(4*var(--px)); padding: calc(12*var(--gp-u)) calc(20*var(--gp-u));
    }
    .action-sheet-backdrop.at-mouse { background: none; }
    .action-sheet-backdrop.at-mouse .action-sheet.gp-panel {
      right: auto; bottom: auto; transform: none; box-sizing: border-box; width: max-content; min-width: calc(150*var(--px)); max-width: calc(300*var(--px)); max-height: 96vh;
      border-width: 2px; border-radius: calc(3*var(--px)); padding: calc(6*var(--px));
    }
    .action-sheet .gp-title { flex: none; margin-bottom: calc(8*var(--px)); white-space: normal; }
    .action-sheet .note { flex: none; margin: 0 0 calc(12*var(--px)); line-height: 1.35; }
    .action-sheet .amount { display: flex; flex: none; align-items: center; margin-bottom: calc(12*var(--px)); }
    .action-sheet .amount button { flex: none; width: calc(48*var(--px)); margin: 0; padding: 0; }
    .action-sheet .amount input { flex: 1; min-width: 0; height: calc(44*var(--px)); margin: 0 calc(10*var(--px)); }
    .action-sheet .amount output { flex: none; min-width: 3em; margin-right: calc(10*var(--px)); text-align: right; font-weight: bold; }
    .action-sheet button { display: block; box-sizing: border-box; width: 100%; margin: 0 0 calc(6*var(--px)); }
    .action-sheet button.hold { position: relative; overflow: hidden; touch-action: none; -webkit-user-select: none; user-select: none; }
    .action-sheet button.hold i { position: absolute; top: 0; right: 0; bottom: 0; left: 0; background: rgba(255,59,48,0.45); transform: scaleX(0); transform-origin: left; pointer-events: none; }
    .action-sheet button.holding i { animation: action-hold linear both; }
    @keyframes action-hold { from { transform: scaleX(0) } to { transform: scaleX(1) } }
    .action-sheet .cancel { margin: 0; color: var(--gp-soft); }
    .at-mouse .action-sheet .gp-title { margin: 0 calc(6*var(--px)) calc(4*var(--px)); font-size: 1em; }
    .at-mouse .action-sheet button { min-height: calc(28*var(--px)); margin: 0; padding: 0 calc(8*var(--px)); border-color: transparent; background: none; text-align: left; }
    .at-mouse .action-sheet button:hover { border-color: var(--gp-selected); background: var(--gp-selected-fill); }
    .at-mouse .action-sheet .amount { margin: calc(4*var(--px)) calc(8*var(--px)) calc(8*var(--px)); }
    .at-mouse .action-sheet .amount button { width: calc(32*var(--px)); padding: 0; border-color: var(--gp-frame); text-align: center; }
    .at-mouse .action-sheet .cancel { display: none; }
  `;
  document.head.appendChild(style);
}

/**
 * A sheet at the bottom that would lie under the finger goes beside it on a wide screen, else above or below it.
 * Returns what to call when the sheet closes.
 */
function keepClear(sheet: HTMLElement, { x, y }: { x: number; y: number }): () => void {
  const box = sheet.getBoundingClientRect(), width = window.innerWidth, height = window.innerHeight;
  if (x < box.left - FINGER_PX || x > box.right + FINGER_PX || y < box.top - FINGER_PX || y > box.bottom + FINGER_PX) return () => {};
  const at = { top: 'auto', right: '0', bottom: '0', left: '0', width: 'auto', transform: 'none', maxHeight: '' };
  if (width > height) {
    if (x > width / 2) at.right = `${width - x + FINGER_PX}px`; else at.left = `${x + FINGER_PX}px`;
  } else if (y > height / 2) {
    at.bottom = `${height - y + FINGER_PX}px`;
    at.maxHeight = `${y - FINGER_PX}px`;
  } else at.maxHeight = `${height - y - FINGER_PX}px`;
  Object.assign(sheet.style, at);
  // Turned, the screen has other sides: back to the bottom.
  const turned = (): void => { for (const side of Object.keys(at)) sheet.style[side as keyof typeof at] = ''; };
  window.addEventListener('resize', turned, { once: true });
  return () => window.removeEventListener('resize', turned);
}

/** Its corner at the mouse, or as near as the window allows. */
function besideMouse(sheet: HTMLElement, { x, y }: { x: number; y: number }): void {
  const { width, height } = sheet.getBoundingClientRect(), edge = 4;
  sheet.style.left = `${Math.max(edge, Math.min(x, window.innerWidth - width - edge))}px`;
  const bottom = sheet.parentElement?.getBoundingClientRect().bottom || window.innerHeight;
  sheet.style.top = `${Math.max(edge, Math.min(y, bottom - height - edge))}px`;
}

/**
 * A finger, the mouse or a key has to stay down on the button for `ms`. Only the one that started it counts.
 * `guarded`: the finger that opened the sheet is still down, so no finger on it is meant yet.
 */
function holdToSelect(button: HTMLButtonElement, { ms, text }: { ms: number; text(): string }, select: () => void, guarded: () => boolean): void {
  const label = document.createElement('span'), fill = document.createElement('i');
  label.textContent = button.textContent;
  fill.style.animationDuration = `${ms}ms`;
  button.classList.add('hold');
  button.replaceChildren(fill, label);
  let timer: ReturnType<typeof setTimeout> | undefined, by: number | string | undefined;
  /** `who`: the number of a pointer, or the name of a key. */
  const start = (who: number | string): void => {
    if (timer !== undefined) return;
    by = who;
    button.classList.add('holding');
    timer = setTimeout(() => {
      timer = undefined;
      if (button.isConnected) select();
    }, ms);
  };
  const stop = (): void => {
    if (timer === undefined) return;
    clearTimeout(timer);
    timer = undefined;
    button.classList.remove('holding');
    label.textContent = text();
  };
  button.addEventListener('pointerdown', e => { if (e.button === 0 && !guarded()) start(e.pointerId); });
  for (const type of ['pointerup', 'pointercancel', 'pointerleave'] as const) button.addEventListener(type, e => { if (e.pointerId === by) stop(); });
  button.addEventListener('blur', stop);
  button.addEventListener('keydown', e => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    e.preventDefault(); // No click for each repeat.
    if (!e.repeat) start(e.key);
  });
  button.addEventListener('keyup', e => { if (e.key === by) stop(); });
  button.addEventListener('contextmenu', e => e.preventDefault()); // A long touch asks for one.
  // A press that never was a hold, such as a remote's OK.
  button.addEventListener('click', () => { if (timer === undefined) label.textContent = text(); });
}

/** − ▬▬●▬▬ + and the number: the slider is quick, the buttons are exact. */
function amountRow({ value, max, changed }: NonNullable<ActionSheetOptions['amount']>): HTMLElement {
  const row = document.createElement('div'), output = document.createElement('output');
  row.className = 'amount';
  row.append(output, ...amountControls({ value, max, changed: n => { output.textContent = String(n); changed(n); } }));
  return row;
}

export function amountControls({ value, max, changed }: NonNullable<ActionSheetOptions['amount']>): HTMLElement[] {
  const slider = document.createElement('input');
  slider.type = 'range';
  slider.style.setProperty('accent-color', 'var(--gp-gold)');
  slider.min = '1';
  slider.max = String(max);
  slider.value = String(value);
  slider.setAttribute('aria-label', 'How many');
  const show = (): void => changed(Number(slider.value));
  const step = (by: number, sign: string, name: string): HTMLButtonElement => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'gp-button';
    button.textContent = sign;
    button.setAttribute('aria-label', name);
    button.addEventListener('click', () => { slider.value = String(Number(slider.value) + by); show(); });
    return button;
  };
  slider.addEventListener('input', show);
  show();
  return [step(-1, '−', 'One less'), slider, step(1, '+', 'One more')];
}

export function showActionSheet(opts: ActionSheetOptions): ActionSheetHandle {
  ensureStyles();

  const backdrop = document.createElement('div');
  const { classList: page } = document.documentElement;
  const mouse = page.contains('tv-layout') && !page.contains('computer') ? undefined : opts.mouse;
  backdrop.className = 'action-sheet-backdrop' + (mouse ? ' at-mouse' : '');
  const sheet = document.createElement('div');
  sheet.className = 'action-sheet gp-panel';
  backdrop.appendChild(sheet);
  // Lifting the finger can count as a click on what is there now. Everything after a new press is meant.
  // A button pressed with a key or a controller has no detail.
  const lift = (e: MouseEvent): void => {
    if (!e.detail) return;
    e.preventDefault();
    e.stopImmediatePropagation();
  };
  const pointerEvents = ['pointerdown', 'pointerup', 'pointercancel'] as const;
  let down = opts.finger?.pointer, guarded = !!opts.finger;
  const onPointer = (e: PointerEvent): void => {
    if (e.type !== 'pointerdown') { if (e.pointerId === down) down = undefined; return; }
    // Another finger, while the one that opened the sheet is still down, changes nothing. A first finger means that all were up.
    if (down === undefined || e.pointerType === 'touch' && e.isPrimary) stopGuard();
  };
  const stopGuard = (): void => {
    guarded = false;
    backdrop.removeEventListener('click', lift, true);
    for (const type of pointerEvents) window.removeEventListener(type, onPointer, true);
  };
  if (opts.finger) {
    backdrop.addEventListener('click', lift, true);
    for (const type of pointerEvents) window.addEventListener(type, onPointer, true);
  }

  // Escape closes too — matching the other overlays. The sheet is
  // one-shot, so the listener only lives while it is on screen.
  const onKeyDown = (e: KeyboardEvent): void => {
    if (e.key !== 'Escape') return;
    e.preventDefault(); // consumed: the Escape-to-stop shortcut must not also fire
    close();
  };
  let open = true;
  let stopClear = (): void => {};
  const close = (): void => {
    document.removeEventListener('keydown', onKeyDown);
    window.removeEventListener('resize', close);
    window.removeEventListener(STRIP_EVENT, close);
    stopGuard();
    stopClear();
    backdrop.remove();
    if (!open) return;
    open = false;
    stopFade();
    opts.onClose?.();
  };
  document.addEventListener('keydown', onKeyDown);

  if (opts.title) {
    const title = document.createElement('div');
    title.className = 'title gp-title';
    title.textContent = opts.title;
    sheet.appendChild(title);
  }
  if (opts.note) {
    const note = document.createElement('p');
    note.className = 'note';
    note.textContent = opts.note;
    sheet.appendChild(note);
  }
  if (opts.amount) sheet.appendChild(amountRow(opts.amount));
  const list = document.createElement('div');
  list.className = 'gp-list';
  sheet.appendChild(list);
  const stopFade = watchFade(list);
  for (const action of opts.actions) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'gp-button';
    button.textContent = action.label;
    const select = (): void => {
      if (!open) return;
      close();
      action.onSelect();
    };
    if (action.hold) holdToSelect(button, action.hold, select, () => guarded); else button.addEventListener('click', select);
    list.appendChild(button);
  }
  const cancel = document.createElement('button');
  cancel.type = 'button';
  cancel.className = 'cancel gp-button';
  cancel.textContent = 'Cancel';
  cancel.addEventListener('click', close);
  sheet.appendChild(cancel);

  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) close();
  });

  // The right button closes it too. Windows sends the menu event of the press that opened it only now, so that one closes nothing.
  backdrop.addEventListener('contextmenu', e => e.preventDefault());
  backdrop.addEventListener('pointerdown', e => { if (e.button === 2 && e.target === backdrop) close(); });

  (opts.parent ?? document.body).appendChild(backdrop);
  if (mouse) {
    besideMouse(sheet, mouse);
    window.addEventListener('resize', close); // Its place is gone.
    window.addEventListener(STRIP_EVENT, close);
  }
  if (opts.finger) stopClear = keepClear(sheet, opts.finger);
  return { el: backdrop, close };
}
