import './touchHotkeys.css';
import { slotButtons } from './gamepad/buttonNames';
import { LAYER_COUNT } from './gamepad/bindings';
import { hotkeyName } from './gamepad/hotkeyArt';
import { createHotkeySlots, part, showEmptyHotkeyHint, type HudState } from './gamepad/hotkeySlots';
import { ringIndex } from './keyMap';
import { touchName, touchNumber } from './gamepad/touchNames';
import type { Button } from './gamepad/mapping';
import { pointerKey, watchRelease } from './pressHold';
import { paneOpen } from './openPanes';
import { longEnough } from './ui/holdPress';
import { topSurface } from './ui/openWindows';
import { isBigScreen, isFinger } from './screenLayout';
import { padUsed } from './ui/gamePanel';
import { createIcon } from './ui/icon';
import { pressTap } from './ui/pressBounce';

const SLOTS = slotButtons.length;
const SWORDS = [
  { d: 'M4.5 4.5L16.5 16.5M19.5 4.5L7.5 16.5', line: 2.6 },
  { d: 'M13.5 19.5l6-6M10.5 19.5l-6-6M18 18l2.5 2.5M6 18l-2.5 2.5', line: 2.2 },
];

export interface TouchHotkeysOptions {
  words: readonly string[];
  /** A hotkey was pressed. `held`: the finger is still on it, and the game repeats this one. */
  press(binding: string, held: boolean): void;
  /** A button was tapped while editing. */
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
  let set = 0, drawn = '';
  const held = new Map<number, { item: HTMLElement; index?: number; binding: string; tap?: () => void }>();
  // Everybody starts with looting nearby and the zoom on the second set. For those alone there is no button to turn with: looting has its own, the wheel zooms, and a finger opens the large map.
  const filled = () => Array.from({ length: LAYER_COUNT }, (_, i) => i).filter(i => i === 0 || words.slice(i * SLOTS, (i + 1) * SLOTS).some(word => word && !/^action:(minimap-|loot-nearby)/.test(word)));

  const root = document.documentElement;
  /** Outside the ring like Set, and round like it. */
  const pencil = part(el, 'touch-pencil', 'button');
  pencil.setAttribute('type', 'button');
  pencil.setAttribute('aria-label', 'Edit hotkeys');
  pencil.append(
    createIcon([{ d: 'M3 21l1.2-5.8L15 4.4l4.6 4.6L8.8 19.8zM16.2 3.2l1.3-1.3q1-1 2 0l2.6 2.6q1 1 0 2l-1.3 1.3zM4.6 19.4l.7-3.1 2.4 2.4z', evenOdd: true }]),
    createIcon([{ d: 'M4 12.5l5 5L20 6.5', line: 3.1 }]));
  part(el, 'touch-guide').textContent = 'Tap a hotkey to change it';
  // Below the controls, above the map canvas. The tap belongs here through its click.
  const shield = part(parent, 'touch-edit-world');
  let editing = false, start: PointerEvent | undefined;
  function edit(on: boolean): void {
    start = undefined;
    editing = on;
    pencil.setAttribute('aria-pressed', String(on));
    el.classList.toggle('editing', on);
    root.classList.toggle('editing-hotkeys', on);
    attack.setAttribute('aria-disabled', String(on));
    shield.hidden = !on;
    held.clear();
  }
  shield.addEventListener('click', () => edit(false));
  const cancel = () => { start = undefined; };
  // Only the first finger can begin a tap. Any other finger arriving cancels it.
  window.addEventListener('pointerdown', cancel, true);
  pencil.addEventListener('pointermove', cancel);
  pencil.addEventListener('mousedown', e => e.preventDefault());
  pencil.addEventListener('pointerdown', e => {
    e.preventDefault();
    e.stopPropagation();
    if (!e.isPrimary || e.pointerType !== 'touch' || held.size || pencil.hidden) return;
    const { left, right, top, bottom } = pencil.getBoundingClientRect();
    if (e.clientX >= left && e.clientX <= right && e.clientY >= top && e.clientY <= bottom) start = e;
  });
  const portrait = () => window.innerHeight > window.innerWidth;
  let upright = portrait();
  function turnedPhone(): void {
    if (editing || start) edit(false);
  }
  window.addEventListener('orientationchange', turnedPhone);
  function release(): void {
    edit(false);
    update();
  }
  const stopReleases = watchRelease((pointer, event) => {
    if (start?.pointerId === pointer) {
      if (event?.type === 'pointerup' && !longEnough(start, event)
        && start.clientX === event.clientX && start.clientY === event.clientY) edit(!editing);
      cancel();
      return;
    }
    const press = held.get(pointer);
    if (!press) return;
    held.delete(pointer);
    if (press.tap && event?.type === 'pointerup' && inside(press.item, event)) press.tap();
    update();
  }, release);

  function button(item: HTMLElement, tap: () => void, index?: number): void {
    item.addEventListener('pointerdown', event => {
      if (event.button) return;
      const finger = event.pointerType === 'touch' && !isBigScreen();
      // A phone can give a gap to the nearest button.
      if (finger && !inside(item, event)) return;
      const binding = index === undefined ? '' : words[index];
      if (!finger && !binding) return;
      // A heal cannot wait for the finger to lift.
      const immediate = !editing && binding && !binding.startsWith('action:');
      held.set(pointerKey(event), { item, index, binding, tap: finger && !immediate ? tap : undefined });
      if (immediate) options.press(binding, false);
      update();
    });
    item.addEventListener('click', event => {
      const click = event as PointerEvent & { sourceCapabilities?: { firesTouchEvents: boolean } };
      if (event.detail && !isBigScreen() && (click.pointerType === 'touch' || click.sourceCapabilities?.firesTouchEvents)) return;
      tap();
    });
  }
  slots.sets.forEach(({ list, slots: items }, layer) => {
    list.setAttribute('role', 'group');
    items.forEach(({ el: item }, slot) => {
      const index = layer * SLOTS + slot;
      button(item, () => {
        const binding = words[index];
        if (editing) options.choose(index); else if (!binding) showEmptyHotkeyHint(); else if (binding.startsWith('action:')) options.press(binding, false);
      }, index);
    });
  });
  el.addEventListener('contextmenu', event => event.preventDefault());
  // Suppress the compatibility click, including Safari's double-tap fallback.
  el.addEventListener('touchend', event => {
    if (event.cancelable && !isBigScreen()) event.preventDefault();
  }, { passive: false });
  el.addEventListener('pointermove', event => {
    if (event.pointerType !== 'touch' || isBigScreen()) return;
    const press = held.get(event.pointerId);
    if (press && !press.tap && !inside(press.item, event)) {
      held.delete(event.pointerId);
      update();
    }
  });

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
    update(); // Another finger on attack stays there.
    return set + 1;
  }
  button(turn, nextSet);
  const attack = el.appendChild(document.createElement('button'));
  attack.type = 'button';
  attack.className = 'touch-attack';
  attack.setAttribute('aria-label', 'Attack the next monster');
  attack.append(createIcon(SWORDS));
  button(attack, () => { if (!editing) options.attack(); update(); });
  edit(false);
  parent.appendChild(el);

  function update(): void {
    attack.hidden = !options.touch();
    const hide = attack.hidden || !isFinger() || padUsed() || paneOpen()
      || root.matches('.tv-layout,.pad-input,.pad-playing,.phone-chat,.sorting,.chat-full');
    if (pencil.hidden !== hide) pencil.hidden = hide;
    if (editing || start) {
      const view = topSurface();
      if (hide || upright !== portrait() || view && !view.matches('.pad-editor')) edit(false);
    }
    upright = portrait();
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
    pressed.clear();
    for (const [pointer, { index, binding }] of held) {
      if (index === undefined) continue;
      if (words[index] !== binding || Math.floor(index / SLOTS) !== set) { held.delete(pointer); continue; }
      if (editing || !binding) continue;
      pressed.add(slotButtons[index % SLOTS]);
      if (!binding.startsWith('action:') && options.repeats(index) && options.cooldown(binding) <= now) options.press(binding, true);
    }
    slots.update(set, options.cooldown, now, state);
    el.classList.toggle('for-finger', !attack.hidden);
    attack.dataset.fighting = String(options.fighting());
  }
  update();
  return {
    el, update, nextSet, get set() { return set; },
    /** The controller begins with the first set and holds a button for the others: whoever changes to it or back finds the same hotkeys. */
    firstSet(): void {
      set = 0;
      release();
    },
    /** Lets go of a held button: from here on only a new press counts. */
    release,
    /** The keys 1 to 6: the buttons of the set on screen. From 6 on, with Shift: those of the second set. */
    key(number: number): void {
      const index = ringIndex(number, set), binding = words[index];
      if (!binding) return showEmptyHotkeyHint();
      options.press(binding, false);
      update();
      pressTap(slots.sets[Math.floor(index / SLOTS)].slots[index % SLOTS].el);
    },
    destroy(): void {
      window.removeEventListener('orientationchange', turnedPhone);
      window.removeEventListener('pointerdown', cancel, true);
      shield.remove();
      root.classList.remove('editing-hotkeys');
      stopReleases();
      if (parent === document.body) document.documentElement.classList.remove('has-touch-set');
      el.remove();
    },
  };
}
export type TouchHotkeys = ReturnType<typeof createTouchHotkeys>;
