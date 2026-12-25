import { oncePerPress, parseHotkey } from '../hotkey';
import { namedAction, bindingLabel } from './actions';
import { turnBindings, gestureLabel, gestureNames, type Gesture, type GestureBindings, type GestureBinding } from './gestures';
import { buttonName, hasTouchpad, layerButtons, layerNames, onFamilyChange, slotButtons, slotCombo, slotNames } from './buttonNames';
import { keyBadge } from '../ui/gamePanel';
import { dialog, selectAndBack } from './focus';
import { drawHotkeyPicker } from './hotkeyPicker';
import { loadVocation, whyNot, type HotkeyOwner } from './hotkeyOwner';
import { lootButtons, type LootButton } from './mapping';

/** Prefer a tap or press, then a hotkey, then a hold. */
export function buttonFor(binding: string, words: readonly string[], gestures: GestureBindings): string | undefined {
  const available = (name: Gesture) => name !== 'touchpad' || hasTouchpad();
  const gesture = gestureNames.find(name => gestures[name].press === binding && available(name));
  if (gesture) return gestureLabel(gesture);
  const slot = words.indexOf(binding);
  if (slot >= 0) return slotCombo(Math.floor(slot / slotButtons.length), slot % slotButtons.length);
  const hold = gestureNames.find(name => gestures[name].hold === binding && available(name));
  return hold ? 'Hold ' + gestureLabel(hold) : undefined;
}

/** All controls are ordinary focusable buttons so the same editor works with a mouse. */
export function openBindings(words: string[], change: () => void, readOnly = false, repeatSlots?: boolean[], gestures?: GestureBindings, returnTo?: HTMLElement, owner: HotkeyOwner | null = null,
  loot?: { get(): LootButton; set(button: LootButton): void }) {
  const name = readOnly ? 'Controller layout' : 'Hotkeys';
  const panel = dialog(name);
  panel.el.classList.add('pad-editor');
  let leavePicker: (() => void) | null = null;
  const clear = () => {
    if (leavePicker) { leavePicker(); leavePicker = null; panel.setHints(selectAndBack); }
    panel.el.querySelectorAll('div,button').forEach(el => el.remove());
  };
  const problem = (binding: string) => whyNot(binding, loadVocation(owner), owner?.level() ?? null);
  /** Can repeat while the button is held. */
  const repeatable = (binding: string) => !namedAction(binding) && !oncePerPress(parseHotkey(binding));
  let selected = 0;
  let view: () => void = () => {};
  let selectedGesture: {name: Gesture; edge: keyof GestureBinding} | null = null;
  function gestureGrid() {
    if (!gestures) return;
    view = gestureGrid;
    clear();
    panel.heading.textContent = 'Taps, sticks and touchpad';
    if (!hasTouchpad()) panel.heading.textContent = 'Taps and sticks';
    panel.touchButton('Back to slots', grid).dataset.padBack = '';
    const rows = panel.list('pad-gestures');
    // A pad without a touchpad (Xbox, Nintendo) hides that row.
    for (const name of gestureNames.filter(name => name !== 'touchpad' || hasTouchpad())) {
      const tap = name === 'l1' || name === 'l2';
      rows.appendChild(document.createElement('strong')).textContent = gestureLabel(name);
      for (const edge of tap ? ['press'] as const : ['press','hold'] as const) {
        const binding = gestures[name][edge];
        const value = turnBindings.find(turn => turn.id === binding)?.label ?? bindingLabel(binding);
        const text = (tap ? 'Short tap' : edge === 'press' ? 'Press' : 'Hold') + ' · ' + (value || 'Empty');
        const button = panel.button(text, () => {
          if (readOnly) return;
          selectedGesture = {name,edge};
          picker();
        }, rows);
        button.setAttribute('aria-label',gestureLabel(name) + ' ' + text);
        if (readOnly) button.setAttribute('aria-disabled', 'true');
        if (!readOnly && selectedGesture?.name === name && selectedGesture.edge === edge) button.focus();
      }
    }
    if (readOnly || !selectedGesture) rows.querySelector('button')?.focus();
  }
  function grid() {
    view = grid;
    clear();
    panel.heading.textContent = name;
    selectedGesture = null;
    const rows = panel.list('pad-slots');
    const glyphs = slotNames();
    rows.appendChild(document.createElement('span'));
    for (const glyph of glyphs) rows.appendChild(document.createElement('span')).appendChild(keyBadge(glyph));
    layerNames().forEach((layer, l) => {
      const held = rows.appendChild(document.createElement('strong'));
      if (l) held.append(...layerButtons[l].map(button => keyBadge(buttonName(button)))); else held.textContent = layer;
      glyphs.forEach((glyph, i) => {
        const index = l*6+i;
        const label = bindingLabel(words[index]);
        const repeats = repeatSlots?.[index] && repeatable(words[index]);
        const wrong = problem(words[index]);
        const b = panel.button((label || '—') + (repeats ? ' ↻' : ''), () => { selected = index; picker(); }, rows);
        b.setAttribute('aria-label', layer + ' ' + glyph + ': ' + (label || 'Empty') + (repeats ? ' · repeats' : '') + (wrong ? ' · ' + wrong : ''));
        if (wrong) { b.classList.add('low'); b.appendChild(document.createElement('small')).textContent = wrong; }
        b.disabled = readOnly;
        if (selected === index && !readOnly) b.focus();
      });
    });
    if (gestures) panel.button(hasTouchpad() ? 'Taps, sticks and touchpad' : 'Taps and sticks', gestureGrid);
    if (loot && !readOnly) panel.button('Loot button: ' + buttonName(loot.get()), lootGrid);
    const close = panel.touchButton('Close', () => {
      panel.close();
      if (returnTo?.isConnected) returnTo.focus();
    });
    close.dataset.padBack = '';
    if (readOnly) { panel.focusSelf(); close.focus(); }
  }
  /** Which button opens the bodies around the player and takes from them (#766). */
  function lootGrid() {
    if (!loot) return;
    view = lootGrid;
    clear();
    panel.heading.textContent = 'Loot button';
    panel.touchButton('Back to slots', grid).dataset.padBack = '';
    const note = panel.el.appendChild(document.createElement('div'));
    note.textContent = 'Opens your kills around you and takes the selected item. In a fight, and with nothing to loot, it is your usual hotkey.';
    const choices = panel.el.appendChild(document.createElement('div'));
    choices.className = 'pad-actions';
    for (const button of lootButtons) {
      const choice = panel.button(buttonName(button), () => { loot.set(button); grid(); }, choices);
      choice.setAttribute('aria-pressed', String(button === loot.get()));
      if (button === loot.get()) choice.focus();
    }
  }
  function picker() {
    clear();
    const target = selectedGesture;
    const title = () => {
      panel.heading.textContent = target ? gestureLabel(target.name) + ' · ' + (target.name === 'l1' || target.name === 'l2' ? 'short tap' : target.edge)
        : 'Hotkey for ' + slotCombo(Math.floor(selected / slotButtons.length), selected % slotButtons.length);
    };
    view = title;
    title();
    panel.touchButton(target ? 'Back to taps and sticks' : 'Back to slots', target ? gestureGrid : grid).dataset.padBack = '';
    const actions = panel.el.appendChild(document.createElement('div'));
    actions.className = 'pad-actions';
    const current = target ? gestures![target.name][target.edge] : words[selected];
    if (!target && repeatSlots && repeatable(current)) {
      const repeat = panel.button('Repeat while held', () => {
        repeatSlots[selected] = !repeatSlots[selected];
        repeat.setAttribute('aria-pressed',String(repeatSlots[selected]));
        change();
      }, actions);
      repeat.setAttribute('aria-pressed',String(repeatSlots[selected]));
    }
    const assign = (word: string) => {
      if (target && gestures) {
        gestures[target.name][target.edge] = word;
        change();
        gestureGrid();
      } else {
        words[selected] = word;
        if (repeatSlots && !repeatable(word)) repeatSlots[selected] = false;
        change();
        grid();
      }
    };
    if (current) panel.button('Clear slot', () => assign(''), actions);
    leavePicker = drawHotkeyPicker(panel, { owner, current, turns: !!target, assign });
  }
  grid();
  // Another pad family redraws the slot or stick view with its names at once.
  const stop = onFamilyChange(() => {
    if (!panel.el.isConnected) { stop(); return; }
    view();
  });
  panel.onClose(stop);
  return panel;
}
