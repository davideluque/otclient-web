import './touchHotkeys.css';
import { slotButtons } from './gamepad/buttonNames';
import { LAYER_COUNT } from './gamepad/bindings';
import { hotkeyName } from './gamepad/hotkeyArt';
import { createHotkeySlots, type HudState } from './gamepad/hotkeySlots';
import { touchName, touchNumber, touchSlots } from './gamepad/touchNames';
import type { Button } from './gamepad/mapping';
import { isBigScreen } from './screenLayout';
import { createIcon } from './ui/icon';

const SLOTS = slotButtons.length;
const SWORDS = [
  { d: 'M4.5 4.5L16.5 16.5M19.5 4.5L7.5 16.5', line: 2.6 },
  { d: 'M13.5 19.5l6-6M10.5 19.5l-6-6M18 18l2.5 2.5M6 18l-2.5 2.5', line: 2.2 },
];

export interface TouchHotkeysOptions {
  words: readonly string[];
  /** A hotkey was pressed. `held`: the finger is still on it, and the game repeats this one. */
  press(binding: string, held: boolean): void;
  /** A button without a hotkey was pressed. */
  choose(index: number): void;
  repeats(index: number): boolean;
  /** The red button selects the next monster, like the space bar. */
  attack(): void;
  fighting(): boolean;
  /** Whether the red button is there: with mouse and keyboard the space bar does the same (#1127). */
  touch(): boolean;
  cooldown(binding: string): number;
  state: Omit<HudState, 'pressed'>;
}

/** Is the finger on this round button? */
function inside(button: Element, { clientX, clientY }: PointerEvent): boolean {
  const { left, top, width } = button.getBoundingClientRect(), r = width / 2;
  return Math.hypot(clientX - left - r, clientY - top - r) <= r;
}

/** The hotkeys for a finger and the mouse (#969): the same round buttons, sets and pictures the controller shows. */
export function createTouchHotkeys(options: TouchHotkeysOptions, parent: HTMLElement = document.body) {
  const { words } = options;
  const el = document.createElement('aside');
  el.className = 'touch-hotkeys';
  el.setAttribute('aria-label', 'Hotkeys');
  const pressed = new Set<Button>();
  const state: HudState = { ...options.state, get mana() { return options.state.mana; }, pressed };
  const slots = createHotkeySlots(el, ({ key, el: item }, layer, index) => {
    key.textContent = String(touchNumber(index));
    const binding = words[layer * SLOTS + index];
    item.setAttribute('role', 'button');
    item.setAttribute('aria-label', touchName(index) + ': ' + (binding ? hotkeyName(binding) : 'Empty'));
  });
  let set = 0, drawn = '', held: { index: number; pointer: number; binding: string; item: HTMLElement } | null = null;
  // Everybody starts with looting nearby and the zoom on the second set. For those alone there is no button to turn with: looting has its own, the wheel zooms, and a finger opens the large map.
  const filled = () => Array.from({ length: LAYER_COUNT }, (_, i) => i).filter(i => i === 0 || words.slice(i * SLOTS, (i + 1) * SLOTS).some(word => word && !/^action:(minimap-|loot-nearby)/.test(word)));

  function release(pointer?: number): void {
    if (!held || pointer !== undefined && pointer !== held.pointer) return;
    pressed.delete(slotButtons[held.index % SLOTS]);
    held = null;
    update();
  }
  slots.sets.forEach(({ list, slots: items }, layer) => {
    list.setAttribute('role', 'group');
    items.forEach(({ el: item }, slot) => {
      const index = layer * SLOTS + slot;
      // At once, not when the finger leaves: a heal cannot wait. What opens something waits for the click,
      // which would otherwise land on what has just opened.
      item.addEventListener('pointerdown', event => {
        const binding = words[index];
        if (event.button || !binding) return;
        held = { index, pointer: event.pointerId, binding, item };
        pressed.add(slotButtons[slot]);
        if (!binding.startsWith('action:')) options.press(binding, false);
        update();
      });
      item.addEventListener('click', () => {
        const binding = words[index];
        if (!binding) options.choose(index); else if (binding.startsWith('action:')) options.press(binding, false);
      });
      // A drag or a long touch may have no click.
      item.addEventListener('touchend', event => {
        if (words[index] || isBigScreen()) return;
        event.preventDefault();
        options.choose(index);
      });
      item.addEventListener('contextmenu', event => event.preventDefault());
    });
  });
  // A browser gives a finger's tap in a gap to the nearest button. The place of the first touch is the true one.
  let missed = false;
  el.addEventListener('pointerdown', event => {
    const button = (event.target as HTMLElement).closest('li, button');
    missed = event.pointerType === 'touch' && !isBigScreen() && !(button && inside(button, event));
    if (missed) event.stopPropagation();
  }, true);
  for (const type of ['touchend', 'click']) el.addEventListener(type, event => {
    if (!missed) return;
    event.preventDefault();
    event.stopPropagation();
  }, true);
  el.addEventListener('pointermove', event => {
    // Touch capture keeps sending moves to the original button.
    if (!held || event.pointerId !== held.pointer || event.pointerType !== 'touch' || isBigScreen()) return;
    if (!inside(held.item, event)) release();
  });
  const up = (event: PointerEvent) => release(event.pointerId);
  const stop = () => release();
  window.addEventListener('pointerup', up);
  window.addEventListener('pointercancel', up);
  window.addEventListener('blur', stop);

  const turn = el.appendChild(document.createElement('button'));
  turn.type = 'button';
  turn.className = 'touch-set';
  const turned = document.createElement('b');
  turn.append('Set', turned);
  /** Turns to the next set that has something. Returns its number, or null when there is only one. */
  function nextSet(): number | null {
    const all = filled();
    if (all.length < 2) return null;
    set = all[(all.indexOf(set) + 1) % all.length];
    release();
    update();
    return set + 1;
  }
  turn.addEventListener('click', nextSet);
  const attack = el.appendChild(document.createElement('button'));
  attack.type = 'button';
  attack.className = 'touch-attack';
  attack.setAttribute('aria-label', 'Attack the next monster');
  attack.append(createIcon(SWORDS));
  attack.addEventListener('click', () => { options.attack(); update(); });
  parent.appendChild(el);

  function update(): void {
    const now = performance.now();
    const all = filled();
    if (!all.includes(set)) set = 0;
    const key = set + '|' + words.join('|');
    if (key !== drawn) {
      if (drawn.slice(2) !== key.slice(2)) slots.draw(words);
      drawn = key;
      slots.show(set);
      turned.textContent = set + 1 + '/' + LAYER_COUNT;
      turn.setAttribute('aria-label', 'Set ' + (set + 1) + ' of ' + LAYER_COUNT + ': show the next one');
      turn.hidden = all.length < 2;
      if (parent === document.body) document.documentElement.classList.toggle('has-touch-set', !turn.hidden);
    }
    // Another preset, or an edited hotkey: what is there now was never pressed.
    if (held && words[held.index] !== held.binding) { release(); return; }
    if (held && options.repeats(held.index) && options.cooldown(words[held.index]) <= now) options.press(words[held.index], true);
    slots.update(set, options.cooldown, now, state);
    attack.hidden = !options.touch();
    attack.dataset.fighting = String(options.fighting());
  }
  update();
  return {
    el, update, nextSet,
    /** The controller begins with the first set and holds a button for the others: whoever changes to it or back finds the same hotkeys. */
    firstSet(): void {
      if (!set) return;
      set = 0;
      release();
      update();
    },
    /** Lets go of a held button: from here on only a new press counts. */
    release: () => release(),
    /** The keys 1 to 6: the buttons of the set on screen. From 6 on, with Shift: those of the second set. */
    key(number: number): void {
      const index = (number < SLOTS ? set : 1) * SLOTS + touchSlots[number % SLOTS], binding = words[index];
      if (binding) options.press(binding, false); else options.choose(index);
      update();
    },
    destroy(): void {
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      window.removeEventListener('blur', stop);
      if (parent === document.body) document.documentElement.classList.remove('has-touch-set');
      el.remove();
    },
  };
}
export type TouchHotkeys = ReturnType<typeof createTouchHotkeys>;
