import './hud.css';
import { createIcon } from '../ui/icon';
import { parseHotkey } from '../hotkey';
import { drawHotkey, hotkeyName } from './hotkeyArt';
import { itemsKnown, whenItemsKnown } from '../items/hotkeyItems';
import { namedAction } from './actions';
import { slotButtons } from './buttonNames';
import { LAYER_COUNT } from './bindings';
import type { Button } from './mapping';

const SLOTS = slotButtons.length;
/** A spell seen becoming ready glows once; one that got ready while its set was hidden does not. */
const FRESH_MS = 300;

const DROP = [{ d: 'M12 2.5c4 5 6.500 8.300 6.500 12a6.500 6.500 0 0 1-13 0c0-3.700 2.500-7 6.500-12z' }];

/** What decides whether a slot can be used now. The caller may reuse one object. */
export interface HudState {
  /** Mana the player has; null before the server says. */
  mana: number | null;
  manaCost(words: string): number;
  /** The character can use this spell at all; false dims it. */
  usable?(words: string): boolean;
  /** Buttons down now. */
  pressed: ReadonlySet<Button>;
  /** Buttons that something else has now: their hotkeys are dim. */
  taken?: ReadonlySet<Button>;
}

export interface Slot {
  el: HTMLElement; art: HTMLElement; held: HTMLElement; key: HTMLElement; label: HTMLElement; seconds: HTMLElement;
  sweep: HTMLElement; words: string | null; spell: boolean; until: number;
}

export function part(parent: HTMLElement, className: string, tag = 'span'): HTMLElement {
  const el = parent.appendChild(document.createElement(tag));
  el.className = className;
  return el;
}
/** Text for screen readers; the picture says it to everyone else. */
export const said = (parent: HTMLElement) => part(parent, 'said');
/** Writes only what changed: this runs every frame. */
export function flag(el: HTMLElement, name: string, on: boolean) {
  const value = String(on);
  if (el.dataset[name] !== value) el.dataset[name] = value;
}

/**
 * The hotkeys as round buttons, placed like the ones of a controller: four sets of six, one of them on top.
 * The controller's display (hud.ts) and the buttons for a finger or the mouse (touchHotkeys.ts) are both made of this.
 * `drawKey`: which button it is.
 */
export function createHotkeySlots(el: HTMLElement, drawKey: (slot: Slot, layer: number, index: number) => void) {
  el.classList.add('hotkey-slots');
  const sets = Array.from({length: LAYER_COUNT}, (_, layer) => {
    const list = el.appendChild(document.createElement('ul'));
    list.dataset.set = String(layer);
    const slots = slotButtons.map((button): Slot => {
      const item = list.appendChild(document.createElement('li'));
      item.dataset.key = button;
      part(item, 'pad-ring', 'i');
      const art = part(item, 'pad-art'), sweep = part(item, 'pad-sweep');
      part(item, 'pad-shade', 'i');
      sweep.append(...['span', 'span', 'b'].map(tag => document.createElement(tag)));
      const seconds = part(item, 'pad-seconds');
      part(item, 'pad-drop').append(createIcon(DROP));
      part(item, 'pad-glow', 'i');
      part(item, 'pad-does');
      const held = said(item), key = part(item, 'pad-key'), label = said(item);
      return {el: item, art, held, key, label, seconds, sweep, words: null, spell: false, until: 0};
    });
    return {list, slots};
  });
  let drawnLayer = -1, drawn: readonly string[] = [];

  function drawSlot(slot: Slot, layer: number, index: number, words: string) {
    const command = namedAction(words);
    const hotkey = command ? undefined : parseHotkey(words);
    const spell = hotkey?.spell;
    slot.words = words;
    slot.spell = !!spell;
    slot.until = 0;
    slot.el.dataset.words = words;
    flag(slot.el, 'empty', !words);
    flag(slot.el, 'cooling', false);
    flag(slot.el, 'fresh', false);
    drawKey(slot, layer, index);
    slot.label.textContent = ' ' + (hotkey?.item ? hotkeyName(words) : command?.label || hotkey?.label || '—');
    drawHotkey(slot.art, words);
    flag(slot.el, 'tagged', !!hotkey?.tag);
  }

  /** `watched`: the slot was already on screen the last time. */
  function cool(slot: Slot, until: number, now: number, watched: boolean) {
    const cooling = until > now;
    const full = cooling ? parseHotkey(slot.words!).spell?.cooldownMs ?? until - now : 0;
    // A cast made this frame is stamped a little later than the frame itself.
    const left = Math.min(until - now, full);
    if (cooling && until !== slot.until) {
      // The compositor turns the sweep; it only needs to know how far the wait is.
      for (const part of slot.sweep.children) {
        // A new element starts its animation from the beginning, also on a recast mid-sweep.
        const moving = document.createElement('i');
        moving.style.animationDuration = full + 'ms';
        moving.style.animationDelay = left - full + 'ms';
        part.replaceChildren(moving);
      }
      slot.until = until;
    }
    if (cooling) {
      const seconds = String(Math.ceil(left / 1000));
      if (slot.seconds.dataset.seconds !== seconds) slot.seconds.dataset.seconds = seconds;
      flag(slot.el, 'fresh', false);
    } else if (slot.el.dataset.cooling === 'true') flag(slot.el, 'fresh', watched && now - until < FRESH_MS);
    flag(slot.el, 'cooling', cooling);
  }

  const drawAll = (): void => sets.forEach(({slots}, layer) => slots.forEach((slot, i) => drawSlot(slot, layer, i, drawn[layer * SLOTS + i] || '')));
  // Then the items get their names too.
  if (!itemsKnown()) whenItemsKnown(() => { if (el.isConnected) drawAll(); });
  return {
    sets,
    draw(bindings: readonly string[]) {
      drawn = [...bindings];
      drawAll();
    },
    show(layer: number) {
      sets.forEach(({list}, i) => {
        list.classList.toggle('on', i === layer);
        // The others are only transparent, for the change between the sets.
        list.setAttribute('aria-hidden', String(i !== layer));
      });
    },
    /** Called every frame; touches the page only where something changed. */
    update(layer: number, cooldown: (words: string) => number, now: number, state?: HudState): void {
      const watched = layer === drawnLayer;
      drawnLayer = layer;
      sets[layer].slots.forEach((slot, i) => {
        cool(slot, slot.spell ? cooldown(slot.words!) : 0, now, watched);
        flag(slot.el, 'nomana', !!state && slot.spell && state.mana !== null && state.manaCost(slot.words!) > state.mana);
        flag(slot.el, 'unusable', !!slot.words && state?.usable?.(slot.words) === false);
        flag(slot.el, 'taken', !!state?.taken?.has(slotButtons[i]));
        flag(slot.el, 'pressed', !!state && !!slot.words && state.pressed.has(slotButtons[i]));
      });
    },
  };
}
