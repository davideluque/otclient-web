import { namedActions, namedAction, bindingLabel } from './actions';
import { turnBindings, gestureLabel, gestureNames, type Gesture, type GestureBindings, type GestureBinding } from './gestures';
import { SPELLS } from '../spells';
import { buttonName, hasTouchpad, layerButtons, layerNames, onFamilyChange, slotButtons, slotCombo, slotNames } from './buttonNames';
import { keyBadge } from '../ui/gamePanel';
import { dialog } from './focus';

/** The first button that does an action: a tap or stick press before the hotkey sets. */
export function buttonFor(binding: string, words: readonly string[], gestures: GestureBindings): string | undefined {
  const gesture = gestureNames.find(name => gestures[name].press === binding && (name !== 'touchpad' || hasTouchpad()));
  if (gesture) return gestureLabel(gesture);
  const slot = words.indexOf(binding);
  return slot < 0 ? undefined : slotCombo(Math.floor(slot / slotButtons.length), slot % slotButtons.length);
}

/** All controls are ordinary focusable buttons so the same editor works with a mouse. */
export function openBindings(words: string[], change: () => void, readOnly = false, repeatSlots?: boolean[], gestures?: GestureBindings, returnTo?: HTMLElement) {
  const name = readOnly ? 'Controller layout' : 'Controller spells';
  const panel = dialog(name);
  panel.el.classList.add('pad-editor');
  const clear = () => panel.el.querySelectorAll('div,button').forEach(el => el.remove());
  let selected = 0;
  let view: () => void = () => {};
  let selectedGesture: {name: Gesture; edge: keyof GestureBinding} | null = null;
  function gestureGrid() {
    if (!gestures) return;
    view = gestureGrid;
    clear();
    panel.heading.textContent = 'Stick and touchpad bindings';
    if (!hasTouchpad()) panel.heading.textContent = 'Stick bindings';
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
        const repeats = repeatSlots?.[index] && !namedAction(words[index]);
        const b = panel.button((label || '—') + (repeats ? ' ↻' : ''), () => { selected = index; picker(); }, rows);
        b.setAttribute('aria-label', layer + ' ' + glyph + ': ' + (label || 'Empty') + (repeats ? ' · repeats' : ''));
        b.disabled = readOnly;
        if (selected === index && !readOnly) b.focus();
      });
    });
    if (gestures) panel.button(hasTouchpad() ? 'Stick and touchpad bindings' : 'Stick bindings', gestureGrid);
    const close = panel.touchButton('Close', () => {
      panel.close();
      if (returnTo?.isConnected) returnTo.focus();
    });
    close.dataset.padBack = '';
    if (readOnly) { panel.focusSelf(); close.focus(); }
  }
  function picker() {
    clear();
    const target = selectedGesture;
    const title = () => {
      panel.heading.textContent = target ? gestureLabel(target.name) + ' · ' + (target.name === 'l1' || target.name === 'l2' ? 'short tap' : target.edge)
        : 'Spell for ' + slotCombo(Math.floor(selected / slotButtons.length), selected % slotButtons.length);
    };
    view = title;
    title();
    panel.touchButton(target ? 'Back to stick bindings' : 'Back to slots', target ? gestureGrid : grid).dataset.padBack = '';
    if (!target && repeatSlots && !namedAction(words[selected])) {
      const repeat = panel.button('Repeat while held', () => {
        repeatSlots[selected] = !repeatSlots[selected];
        repeat.setAttribute('aria-pressed',String(repeatSlots[selected]));
        change();
      });
      repeat.setAttribute('aria-pressed',String(repeatSlots[selected]));
    }
    const list = panel.list('pad-choices');
    const assign = (word: string) => {
      if (target && gestures) {
        gestures[target.name][target.edge] = word;
        change();
        gestureGrid();
      } else {
        words[selected] = word;
        change();
        grid();
      }
    };
    panel.button('Clear slot', () => assign(''), list).focus();
    if (target) {
      for (const turn of turnBindings) panel.button(turn.label, () => assign(turn.id), list);
    }
    for (const entry of namedActions) panel.button(entry.label, () => assign(entry.id), list);
    for (const spell of SPELLS) {
      const reason = spell.parameter ? ' · requires ' + spell.parameter : '';
      const choice = panel.button(spell.name + ' · ' + spell.words + reason, () => assign(spell.words), list);
      choice.disabled = !!spell.parameter;
    }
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
