/**
 * The outfit window (#818): one part of the look on each tab, chosen by name
 * or from the colour grid, with a large picture that follows at once.
 *
 * Rendering only: the outfit binding opens it and sends the chosen look.
 */

import type { OutfitWindow, PlayerOutfit } from './net/common/types';
import { COLOUR_PARTS, moveColour, randomOutfit, stepIn, type ColourPart } from './outfitChoice';
import { HSI_H_STEPS, outfitIndexToRgb, PALETTE_SIZE } from './outfitColors';
import { Direction } from './player';
import {
  keepInView, keyBadge, onPadChange, padHas, padInput, showHints, updateFade, watchFade,
  type Hint, type PadInput, type PadInputDetail, type PanelButtonName,
} from './ui/gamePanel';
import './outfit.css';

type Part = 'outfit' | 'addons' | ColourPart;
const LABELS: Record<Part, string> = { outfit: 'Outfit', addons: 'Addons', head: 'Head', body: 'Body', legs: 'Legs', feet: 'Feet' };
const ADDONS = ['First addon', 'Second addon'];
/** Pixels of the figure's picture that fill the frame. Most outfits fit, so they all keep one scale; a larger one shrinks. */
const ROOM = 56;
const KEYS: Readonly<Record<string, PadInput>> = {
  ArrowUp: 'up', ArrowRight: 'right', ArrowDown: 'down', ArrowLeft: 'left', Enter: 'activate', ' ': 'activate',
};

export interface OutfitPaneOptions {
  /** Draws the look; false when it has no picture. */
  paint: (canvas: HTMLCanvasElement, look: PlayerOutfit, direction: Direction) => boolean;
  onWear: (look: PlayerOutfit) => void;
  onClose: () => void;
  /** Names the buttons of the pad in use, or null without one. */
  buttonName?: () => PanelButtonName | null;
}

/** Opens the window; the returned function takes it away. */
export function openOutfitPane({ current, choices, canApply }: OutfitWindow, opts: OutfitPaneOptions): () => void {
  let look: PlayerOutfit = choices.some(choice => choice.lookType === current.lookType) || !choices.length
    ? current : { ...current, lookType: choices[0].lookType };
  /** Kept while looking through outfits that do not have them. */
  let addons = current.addons ?? 0;
  let direction = Direction.South;
  let addonAt = 0;
  const parts: Part[] = !canApply ? []
    : ['outfit', ...choices.some(choice => choice.addons) ? ['addons'] as const : [], ...COLOUR_PARTS];
  let part = parts[0];

  const ownAddons = (): number => choices.find(choice => choice.lookType === look.lookType)?.addons ?? 0;
  const worn = (): PlayerOutfit => current.addons === undefined ? look : { ...look, addons: addons & ownAddons() };

  const el = document.createElement('dialog');
  el.className = 'outfit-dialog gp-panel';
  el.dataset.padInput = '';
  el.tabIndex = -1; // A click beside the controls keeps the keys here.
  el.setAttribute('aria-label', 'Change outfit');
  const make = (tag: string, className: string, parent: HTMLElement): HTMLElement => {
    const created = document.createElement(tag);
    created.className = className;
    parent.appendChild(created);
    return created;
  };
  const makeButton = (className: string, label: string, click: () => void, parent: HTMLElement): HTMLButtonElement => {
    const button = make('button', className, parent) as HTMLButtonElement;
    button.type = 'button';
    button.textContent = label;
    button.addEventListener('click', click);
    return button;
  };

  const head = make('div', 'gp-head', el);
  make('h2', 'gp-title', head).textContent = 'Change outfit';
  makeButton('gp-close', '✕', opts.onClose, head).setAttribute('aria-label', 'Close outfit');
  const tabs = make('div', 'gp-tabs', el);
  tabs.hidden = !canApply;
  const tabButtons = parts.map(tab => makeButton('', LABELS[tab], () => { setPart(tab); list.focus(); }, tabs));
  const body = make('div', 'outfit-body', el);
  const left = make('div', 'outfit-look', body);
  const picture = make('div', 'outfit-picture', left);
  const canvas = make('canvas', '', picture) as HTMLCanvasElement;
  const turner = make('div', 'gp-stepper', left);
  const turnButtons = ([1, -1] as const).map(by => {
    const button = makeButton('', '', () => turn(by), turner);
    button.setAttribute('aria-label', by > 0 ? 'Turn left' : 'Turn right');
    return button;
  });
  const turnLabel = document.createElement('span');
  turnLabel.textContent = 'Turn';
  turnButtons[0].after(turnLabel);
  const list = make('div', 'gp-list', body);
  list.tabIndex = 0;
  if (canApply) {
    list.dataset.gpList = '';
    list.setAttribute('role', 'listbox');
  } else make('p', 'gp-empty', list).textContent = 'This server does not let you change this outfit.';
  if (canApply) {
    const actions = make('div', 'outfit-actions gp-touch', el);
    makeButton('gp-button', 'Random', shuffle, actions);
    makeButton('gp-button', 'Wear it', wear, actions);
  }
  const hints = make('p', 'gp-hints', el);

  function turn(by: 1 | -1): void {
    direction = (direction + by + 4) % 4;
    paint();
  }
  function shuffle(): void {
    look = randomOutfit(look, choices);
    addons = look.addons ?? 0;
    draw();
    reveal();
  }
  function wear(): void { opts.onWear(worn()); }
  function toggleAddon(): void {
    addons ^= ownAddons() & 1 << addonAt; // What other outfits wear stays.
    draw();
  }

  /** The place in the open tab's list. */
  function selectedIndex(): number {
    if (part === 'outfit') return choices.findIndex(choice => choice.lookType === look.lookType);
    return part === 'addons' ? addonAt : look[part];
  }
  function select(index: number): void {
    if (index === selectedIndex()) return;
    if (part === 'outfit') look = { ...look, lookType: choices[index].lookType };
    else if (part === 'addons') addonAt = index;
    else look = { ...look, [part]: index };
    draw();
    reveal();
  }
  function reveal(): void {
    const row = list.children[selectedIndex()] as HTMLElement | undefined;
    if (row && part !== undefined && !isColour(part)) keepInView(list, row); else updateFade(list);
  }
  const isColour = (of: Part): of is ColourPart => of !== 'outfit' && of !== 'addons';

  function setPart(next: Part): void {
    part = next;
    fill();
  }
  function stepPart(by: 1 | -1): void {
    setPart(parts[stepIn(parts.length, parts.indexOf(part), by, false)]);
  }
  /** What the select button goes on to, or null on the last part. An outfit without addons skips them. */
  function following(): Part | null {
    const next = parts[parts.indexOf(part) + 1];
    return next === 'addons' && !ownAddons() ? COLOUR_PARTS[0] : next ?? null;
  }
  function activate(): void {
    if (part === 'addons') { toggleAddon(); return; }
    const next = following();
    if (next) setPart(next); else wear();
  }

  /** Does what a button or key asks for; false when it means nothing here. */
  function navigate(input: PadInput, repeat: boolean, keys: boolean): boolean {
    if (input === 'back') { opts.onClose(); return true; }
    if (input === 'l2' || input === 'r2') { if (!repeat) turn(input === 'l2' ? 1 : -1); return true; }
    if (!canApply) return true;
    const onTab = tabs.contains(document.activeElement);
    switch (input) {
      case 'l1': case 'r1': stepPart(input === 'l1' ? -1 : 1); break;
      case 'square': shuffle(); break;
      case 'triangle': wear(); break;
      case 'activate': if (onTab) list.focus(); else if (!repeat) activate(); break;
      case 'up': case 'down': case 'left': case 'right': {
        const sideways = input === 'left' || input === 'right';
        const by = input === 'up' || input === 'left' ? -1 : 1;
        if (onTab) {
          if (sideways) { stepPart(by); tabButtons[parts.indexOf(part)].focus(); }
          else if (by > 0) list.focus();
          break;
        }
        // Without shoulder buttons (arrow keys, a partly calibrated pad) going up from the first row reaches the tabs.
        const top = selectedIndex() < (isColour(part) ? HSI_H_STEPS : 1);
        if (input === 'up' && top && (keys || !padHas('l1') && !padHas('r1'))) {
          if (!repeat) tabButtons[parts.indexOf(part)].focus();
        } else if (isColour(part)) select(moveColour(look[part], input, repeat));
        else if (!sideways) select(stepIn(list.children.length, selectedIndex(), by, repeat));
        else if (part === 'addons' && !repeat && Boolean(addons & ownAddons() & 1 << addonAt) !== by > 0) toggleAddon();
        break;
      }
      default: return false;
    }
    return true;
  }
  el.addEventListener('pad-input', event => {
    const { input, repeat, keys } = (event as CustomEvent<PadInputDetail>).detail;
    if (navigate(input, repeat, keys === true)) event.preventDefault();
  });
  el.addEventListener('keydown', event => {
    event.stopPropagation(); // Held game keys stay out of the world behind.
    const input = KEYS[event.key];
    // Enter and Space on a button are that button's own, and arrows there must not change the look.
    const onButton = event.target instanceof HTMLButtonElement;
    if (!input || onButton && (input === 'activate' || !tabs.contains(event.target as Node))) return;
    event.preventDefault();
    navigate(input, event.repeat, true);
  });
  el.addEventListener('cancel', event => { event.preventDefault(); opts.onClose(); });

  // A finger or mouse can slide over the colours.
  const pick = (event: PointerEvent): void => {
    if (!isColour(part) || !(event.buttons & 1)) return;
    // From the first cell to the last, so that padding does not count. A slide past the edge keeps to it.
    const first = list.children[0].getBoundingClientRect(), last = list.children[PALETTE_SIZE - 1].getBoundingClientRect();
    const place = (at: number, from: number, to: number, count: number): number =>
      Math.max(0, Math.min(count - 1, Math.floor((at - from) / (to - from) * count)));
    const rows = PALETTE_SIZE / HSI_H_STEPS;
    select(place(event.clientY, first.top, last.bottom, rows) * HSI_H_STEPS + place(event.clientX, first.left, last.right, HSI_H_STEPS));
  };
  list.addEventListener('pointerdown', pick);
  list.addEventListener('pointermove', pick);

  function paint(): void {
    canvas.style.visibility = opts.paint(canvas, worn(), direction) ? '' : 'hidden';
  }
  /** Draws what depends on the selection and the pad; the rows stay. */
  function draw(): void {
    paint();
    const name = padInput() ? opts.buttonName?.() ?? null : null;
    turnButtons.forEach((button, i) => button.replaceChildren(name ? keyBadge(name(i ? 'r2' : 'l2')) : i ? '›' : '‹'));
    for (const badge of tabs.querySelectorAll('.gp-key')) badge.remove();
    if (name) {
      tabs.prepend(keyBadge(name('l1')));
      tabs.append(keyBadge(name('r1')));
    }
    tabButtons.forEach((tab, i) => tab.setAttribute('aria-pressed', String(parts[i] === part)));
    if (canApply) Array.from(list.children).forEach((row, i) => row.setAttribute('aria-selected', String(i === selectedIndex())));
    const on = (bit: number): boolean => Boolean(addons & ownAddons() & 1 << bit);
    if (part === 'addons') {
      list.querySelectorAll('.gp-soft').forEach((state, i) => {
        state.textContent = !(ownAddons() & 1 << i) ? 'Not yours yet' : on(i) ? 'On' : 'Off';
      });
    }
    const next = canApply ? following() : null;
    const choose: Hint[] = part === 'addons'
      ? ownAddons() & 1 << addonAt ? [[['cross'], on(addonAt) ? 'Take off' : 'Put on']] : []
      : next ? [[['cross'], 'Next: ' + LABELS[next]]] : [];
    showHints(hints, name, [
      ...canApply ? [...choose, [['square'], 'Random'], [['triangle'], 'Wear it']] as const : [],
      [['circle'], 'Back'],
    ]);
  }

  function row(label: string, index: number): HTMLElement {
    const created = make('div', 'gp-row', list);
    make('span', 'gp-label', created).textContent = label;
    created.addEventListener('click', () => {
      select(index);
      if (part === 'addons') toggleAddon();
    });
    return created;
  }
  /** Fills the list of the open tab. */
  function fill(): void {
    list.replaceChildren();
    list.classList.toggle('colours', isColour(part));
    list.setAttribute('aria-label', LABELS[part]);
    if (part === 'outfit') choices.forEach((choice, i) => row(choice.name, i));
    else if (part === 'addons') ADDONS.forEach((label, i) => make('span', 'gp-soft', row(label, i)));
    else for (let i = 0; i < PALETTE_SIZE; i++) {
      const { r, g, b } = outfitIndexToRgb(i);
      const cell = make('span', '', list);
      cell.style.background = `rgb(${r},${g},${b})`;
      cell.setAttribute('aria-label', 'Colour ' + (i + 1));
    }
    for (const option of list.children) option.setAttribute('role', 'option');
    draw();
    reveal();
  }

  document.body.appendChild(el);
  el.showModal();
  if (canApply) fill(); else draw();
  list.focus();
  const stopFade = watchFade(list);
  const stopPad = onPadChange(draw);
  // As large as the room for it; a text size or a turned phone changes that. A figure that is cut anew has another size.
  const size = typeof ResizeObserver === 'function' ? new ResizeObserver(() => {
    const scale = Math.min(picture.clientWidth / Math.max(ROOM, canvas.width + 4), picture.clientHeight / Math.max(ROOM, canvas.height + 4));
    canvas.style.transform = `translate(-50%,-50%) scale(${scale})`;
  }) : null;
  size?.observe(picture);
  size?.observe(canvas);
  return () => { stopFade(); stopPad(); size?.disconnect(); el.remove(); };
}
