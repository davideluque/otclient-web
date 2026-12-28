import { coveredSlots, type GestureBindings } from './gestures';
import { keyBadge } from '../ui/gamePanel';
import { attackTip, spellSetsTip } from '../controllerHints';
import { hotkeyName, symbols } from './hotkeyArt';
import { createHotkeySlots, flag, part, said, type HudState } from './hotkeySlots';
import { activeFamily, buttonName, layerButtons, layerNames, slotButtons, slotCombo, slotNames } from './buttonNames';
import { lootCloseButton, lootDropButton, lootUseButton, type LootPad } from './mapping';

const SLOTS = slotButtons.length;
/** The names of what one spell set holds. */
export function setLabels(bindings: readonly string[], layer: number): string[] {
  return bindings.slice(layer * SLOTS, (layer + 1) * SLOTS).filter(words => words)
    .map(hotkeyName);
}

/** Which one-time tip shows: the spell sets (#695) or the first fight. */
type Tip = boolean | 'attack';

export function createControllerHUD(parent: HTMLElement = document.body, controls?: () => string | undefined, nextTarget?: () => string | undefined, gestures?: GestureBindings) {
  const el = document.createElement('aside');
  el.className = 'controller-hud';
  el.dataset.layer = '0';
  let family = activeFamily();
  const slots = createHotkeySlots(el, ({ held, key }, layer, index) => {
    const name = slotNames()[index], combo = slotCombo(layer, index);
    held.textContent = combo.slice(0, combo.length - name.length);
    const symbol = family === 'playstation' ? symbols[slotButtons[index]] : undefined;
    if (symbol) { key.innerHTML = symbol; said(key).textContent = name; } else key.textContent = name;
  });
  // The set in use; tests read it as the first <strong>.
  const layerName = el.appendChild(document.createElement('strong'));
  const tags = [2, 1].map(set => {
    const tag = part(el, 'controller-hud-set');
    tag.dataset.set = String(set);
    return {tag, set};
  });
  const notes = part(el, 'controller-hud-notes', 'div');
  const tip = part(notes, 'controller-hud-tip', 'p');
  tip.setAttribute('role', 'status');
  const prompt = part(notes, 'controller-world-action', 'div');
  // Always in the same corner, away from the chat: what R3 does here, and after it the held buttons without a picture (#950).
  const corner = part(el, 'controller-corner', 'div'), r3 = part(corner, 'controller-r3', 'p');
  tip.hidden = prompt.hidden = r3.hidden = true;
  parent.appendChild(el);

  let drawnLayer = -1;
  let drawnSets = '';
  let tipShown: Tip = false;
  let promptText = '';
  let lootShown = '';
  let r3Text = '';

  const onButton = (button: typeof coveredSlots[number]) => gestures?.[button].press || gestures?.[button].hold || '';
  function drawSets(bindings: readonly string[]) {
    const shown = [...bindings];
    if (gestures) for (const button of coveredSlots) shown[slotButtons.indexOf(button)] = onButton(button);
    slots.draw(shown);
    const names = layerNames();
    for (const {tag, set} of tags) {
      tag.textContent = names[set];
      tag.setAttribute('aria-label', names[set] + ': ' + (setLabels(bindings, set).join(', ') || 'empty'));
    }
  }

  function drawLayer(layer: number) {
    el.dataset.layer = String(layer);
    slots.show(layer);
    for (const {tag, set} of tags) flag(tag, 'held', (layer & set) !== 0);
    layerName.replaceChildren();
    // "L1 + L2", with the plus only spoken: the names stand on two lines.
    const held = layerButtons[layer];
    if (!held.length) layerName.textContent = layerNames()[0];
    held.forEach((button, i) => {
      if (i) said(layerName).textContent = ' + ';
      layerName.appendChild(document.createElement('span')).textContent = buttonName(button);
    });
  }

  function showTip(show: Tip) {
    if (show === tipShown && (!show || tip.dataset.family === family)) return;
    tipShown = show;
    const text = show === 'attack' ? attackTip(nextTarget?.()) : show ? spellSetsTip(buttonName, controls?.()) : null;
    tip.hidden = !text;
    tip.dataset.family = family;
    tip.textContent = text ?? '';
  }

  /** The button before the dot becomes a badge, the action after it stays text; the dot stays for screen readers. */
  function drawR3(text: string) {
    r3.replaceChildren();
    for (const line of text ? text.split('\n') : []) {
      const action = part(r3, 'action'), dot = line.indexOf(' · ');
      if (dot > 0) {
        const badge = action.appendChild(keyBadge(line.slice(0, dot)));
        badge.dataset.hold = line.slice(0, dot).replace(/^Hold /, '');
        said(action).textContent = ' · ';
      }
      action.append(dot > 0 ? line.slice(dot + 3) : line);
    }
  }

  return { el,
  /** A short message beside the spells. */
  prompt(text: string) {
    if (text === promptText) return;
    promptText = text;
    prompt.textContent = text;
    prompt.hidden = !text;
  },
  /** What a press of R3 does here and, on the second line of `text`, a long one. */
  r3(text: string) {
    if (text === r3Text) return;
    r3Text = text;
    drawR3(text);
    r3.hidden = !text;
  },
  /** The hotkeys that loot right now say so instead of showing their spell (#766); null for none. */
  loot(pad: Pick<LootPad, 'button' | 'press' | 'use'> | null) {
    const press = pad?.press ?? 'none', shown = press === 'none' ? '' : pad!.button + press + pad!.use;
    if (shown === lootShown) return;
    lootShown = shown;
    const does = new Map<string, string>();
    if (press === 'loot') does.set(pad!.button, 'Loot');
    if (press === 'take') does.set(pad!.button, 'Take').set(lootCloseButton(pad!.button), 'Close');
    if (press === 'take' && pad!.use !== undefined) does.set(lootUseButton(pad!.button), pad!.use ?? 'Use').set(lootDropButton(pad!.button), 'Drop');
    slots.sets[0].slots.forEach((slot, i) => {
      const text = does.get(slotButtons[i]) ?? '';
      flag(slot.el, 'loots', !!text);
      flag(slot.el, 'useless', press === 'take' && pad!.use === null && slotButtons[i] === lootUseButton(pad!.button));
      slot.el.querySelector('.pad-does')!.textContent = text;
    });
  },
  /** Says what a hold on its way will do, for a button without a hint on screen: after the line of R3, which stays where it is. */
  holdHint({ name, label }: { name: string; label: string }) {
    const note = part(corner, 'controller-hud-hold', 'div'), badge = note.appendChild(keyBadge(name));
    badge.dataset.hold = name;
    part(note, 'action').textContent = label;
    return { badge, remove: () => note.remove() };
  },
  /** The one-time tips: true for the spell sets (#695), 'attack' for the first fight; false hides them. */
  tip: showTip,
  /** Called every frame; touches the page only where something changed. */
  update(layer: number, bindings: readonly string[], cooldown: (s: string) => number, now: number, state?: HudState) {
    const renamed = family !== activeFamily();
    family = activeFamily();
    // The editor changes bindings in place: compare their content, not the array.
    const setKey = family + '|' + coveredSlots.map(onButton).join('|') + '|' + bindings.join('|');
    if (setKey !== drawnSets) { drawnSets = setKey; drawSets(bindings); }
    if (layer !== drawnLayer || renamed) { drawnLayer = layer; drawLayer(layer); }
    slots.update(layer, cooldown, now, state);
    if (tipShown && tip.dataset.family !== family) showTip(tipShown);
  }, destroy: () => el.remove() };
}
