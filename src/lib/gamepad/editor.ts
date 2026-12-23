import { namedActions, namedAction, bindingLabel } from './actions';
import { turnBindings, gestureLabel, gestureNames, type Gesture, type GestureBindings, type GestureBinding } from './gestures';
import { SPELLS } from '../spells';
import { hasTouchpad, layerNames, onFamilyChange, slotNames } from './buttonNames';
import { dialog } from './focus';

/** All controls are ordinary focusable buttons so the same editor works with a mouse. */
export function openBindings(words: string[], change: () => void, readOnly = false, repeatSlots?: boolean[], gestures?: GestureBindings, returnTo?: HTMLElement) {
  const panel = dialog(readOnly ? 'Controller layout' : 'Controller spells');
  let selected = 0;
  let view: () => void = () => {};
  let selectedGesture: {name: Gesture; edge: keyof GestureBinding} | null = null;
  function gestureGrid() {
    if (!gestures) return;
    view = gestureGrid;
    panel.el.querySelectorAll('div,button').forEach(el => el.remove());
    panel.button('Back to slots', grid).dataset.padBack = '';
    const rows = document.createElement('div');
    rows.style.cssText = 'display:grid;grid-template-columns:1fr 1fr 1fr;align-items:center';
    panel.el.appendChild(rows);
    // A pad without a touchpad (Xbox, Nintendo) hides that row.
    for (const name of gestureNames.filter(name => name !== 'touchpad' || hasTouchpad())) {
      rows.appendChild(document.createElement('strong')).textContent = gestureLabel(name);
      for (const edge of ['press','hold'] as const) {
        const binding = gestures[name][edge];
        const value = turnBindings.find(turn => turn.id === binding)?.label ?? bindingLabel(binding);
        const text = (edge === 'press' ? 'Press' : 'Hold') + ' · ' + (value || 'Empty');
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
    if (readOnly || !selectedGesture) panel.el.querySelector('button')?.focus();
  }
  function grid() {
    view = grid;
    panel.el.querySelectorAll('div,button').forEach((el) => el.remove());
    selectedGesture = null;
    const rows = document.createElement('div');
    rows.style.cssText = 'display:grid;grid-template-columns:5em repeat(6,1fr);align-items:center';
    panel.el.appendChild(rows);
    const glyphs = slotNames();
    layerNames().forEach((layer, l) => {
      rows.appendChild(document.createElement('strong')).textContent = layer;
      glyphs.forEach((glyph, i) => {
        const index = l*6+i;
        const label = bindingLabel(words[index]);
        const repeats = repeatSlots?.[index] && !namedAction(words[index]);
        const b = panel.button(glyph + ' ' + (label || '—') + (repeats ? ' ↻' : ''), () => { selected = index; picker(); }, rows);
        b.setAttribute('aria-label', layer + ' ' + glyph + ': ' + (label || 'Empty') + (repeats ? ' · repeats' : ''));
        b.disabled = readOnly;
        if (selected === index && !readOnly) b.focus();
      });
    });
    if (gestures) panel.button(hasTouchpad() ? 'Stick and touchpad bindings' : 'Stick bindings', gestureGrid);
    const close = panel.button('Close', () => {
      panel.close();
      if (returnTo?.isConnected) returnTo.focus();
    });
    close.dataset.padBack = '';
    if (readOnly) close.focus();
  }
  function picker() {
    view = () => {}; // The spell list names no buttons.
    panel.el.querySelectorAll('div,button').forEach((el) => el.remove());
    const target = selectedGesture;
    panel.button(target ? 'Back to stick bindings' : 'Back to slots', target ? gestureGrid : grid).dataset.padBack = '';
    if (!target && repeatSlots && !namedAction(words[selected])) {
      const repeat = panel.button('Repeat while held', () => {
        repeatSlots[selected] = !repeatSlots[selected];
        repeat.setAttribute('aria-pressed',String(repeatSlots[selected]));
        change();
      });
      repeat.setAttribute('aria-pressed',String(repeatSlots[selected]));
    }
    const list = document.createElement('div');
    list.style.cssText = 'display:grid;grid-template-columns:repeat(3,1fr)';
    panel.el.appendChild(list);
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
