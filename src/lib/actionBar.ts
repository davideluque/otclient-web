import './actionBar.css';
import { hotkeyName } from './gamepad/hotkeyArt';
import { createHotkeySlot, drawHotkeySlot, updateHotkeySlot, type HudState } from './gamepad/hotkeySlots';
import { itemsKnown, whenItemsKnown } from './items/hotkeyItems';
import { keyLabel, type KeyMap } from './keyMap';
import { pointerKey, watchRelease } from './pressHold';
import { pressTap } from './ui/pressBounce';

interface ActionBarOptions {
  places: readonly string[];
  keys: Pick<KeyMap, 'binding' | 'repeats'>;
  set(): number;
  press(binding: string, held: boolean): void;
  edit(place: string): void;
  cooldown(binding: string): number;
  state: Omit<HudState, 'pressed'>;
}

export function createActionBar({ places, keys, set, press, edit, cooldown, state }: ActionBarOptions, parent: HTMLElement = document.body) {
  const el = parent.appendChild(document.createElement('aside'));
  el.className = 'action-bar';
  el.setAttribute('aria-label', 'Action bar');
  el.addEventListener('mousedown', event => event.preventDefault());
  const held = new Map<number, string>();
  let lastModifier = '';
  const slots = places.map(place => {
    const button = el.appendChild(document.createElement('button'));
    button.type = 'button';
    button.dataset.key = place;
    const modifier = place.slice(0, place.indexOf('+') + 1);
    if (modifier !== lastModifier) button.className = 'new-group';
    lastModifier = modifier;
    const slot = createHotkeySlot(button);
    slot.key.textContent = keyLabel(place).replace('Shift + ', '⇧').replace(' + ', '+');
    button.addEventListener('contextmenu', event => {
      event.preventDefault();
      edit(place);
    });
    button.addEventListener('pointerdown', event => {
      if (event.button) return;
      const words = keys.binding(place, set());
      held.set(pointerKey(event), place);
      // A heal cannot wait for the click. Actions and editing wait for release.
      if (words && !words.startsWith('action:')) press(words, false);
      update();
    });
    button.addEventListener('click', event => {
      const words = keys.binding(place, set());
      if (!words) edit(place);
      else if (!event.detail || words.startsWith('action:')) press(words, false);
    });
    return { slot, place, button };
  });

  // Follow, secure mode and looting stand at its end; without a bar they float (combatButtons.ts).
  const fighting = document.querySelector('body > .combat-buttons');
  if (fighting) el.append(fighting);

  function update(repeat = false): void {
    const now = performance.now(), layer = set(), down = [...held.values()];
    for (const { slot, place, button } of slots) {
      const words = keys.binding(place, layer);
      const watched = words === slot.words;
      if (!watched) {
        for (const [pointer, key] of held) if (place === key) held.delete(pointer);
        drawHotkeySlot(slot, words);
        button.title = keyLabel(place) + ': ' + (words ? hotkeyName(words) : 'Empty');
        button.setAttribute('aria-label', button.title);
      }
      const pressed = watched && down.includes(place);
      if (repeat && pressed && keys.repeats(place, layer) && cooldown(words) <= now) press(words, true);
      updateHotkeySlot(slot, cooldown, now, watched, pressed, state);
    }
  }
  function release(): void {
    held.clear();
    update();
  }
  const stop = watchRelease(pointer => { if (held.delete(pointer)) update(); }, release);
  if (!itemsKnown()) whenItemsKnown(() => {
    if (!el.isConnected) return;
    for (const { slot } of slots) slot.words = null;
    update();
  });
  update();
  return {
    el, update, release,
    key(place: string) {
      update();
      const match = slots.find(one => one.place === place);
      if (match) pressTap(match.button);
    },
    destroy() {
      stop();
      const fighting = el.querySelector('.combat-buttons');
      if (fighting) document.body.append(fighting);
      el.remove();
    },
  };
}
