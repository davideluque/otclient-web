import './hud.css';
import { keyBadge } from '../ui/gamePanel';
import { createIcon } from '../ui/icon';
import { parseHotkey } from '../hotkey';
import { spellIconUrl, spellSymbol } from '../spells';
import { attackTip, emptySetHint, spellSetsTip } from '../controllerHints';
import { actionIconUrl } from './actionIcons';
import { namedAction } from './actions';
import { activeFamily, buttonName, layerButtons, layerNames, slotButtons, slotCombo, slotNames } from './buttonNames';
import { LAYER_COUNT } from './bindings';
import { lootCloseButton, type Button, type LootPad } from './mapping';

const SLOTS = slotButtons.length;
/** A spell seen becoming ready glows once; one that got ready while its set was hidden does not. */
const FRESH_MS = 300;

const stroke = 'fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"';
const svg = (body: string) => '<svg viewBox="0 0 24 24" aria-hidden="true">' + body + '</svg>';
const DROP = [{ d: 'M12 2.5c4 5 6.500 8.300 6.500 12a6.500 6.500 0 0 1-13 0c0-3.700 2.500-7 6.500-12z' }];
/** PlayStation's symbols, drawn: the font's own differ in size and weight. */
const symbols: Partial<Record<Button, string>> = {
  cross: svg(`<path ${stroke} d="M6 6l12 12M18 6L6 18"/>`),
  circle: svg(`<circle ${stroke} cx="12" cy="12" r="7"/>`),
  square: svg(`<path ${stroke} d="M5.8 5.8h12.4v12.4H5.8z"/>`),
  triangle: svg(`<path ${stroke} d="M12 4.6L20 18H4z"/>`),
};

/** "Heal Friend · Bob", or the words of a spell this server does not have. */
function hotkeyName(words: string): string {
  const { spell, tag, label } = parseHotkey(words);
  return spell ? spell.name + (tag ? ' · ' + tag : '') : label;
}
/** The names of what one spell set holds. */
export function setLabels(bindings: readonly string[], layer: number): string[] {
  return bindings.slice(layer * SLOTS, (layer + 1) * SLOTS).filter(words => words)
    .map(words => namedAction(words)?.label ?? hotkeyName(words));
}

/** What decides whether a slot can be used now. The caller may reuse one object. */
export interface HudState {
  /** Mana the player has; null before the server says. */
  mana: number | null;
  manaCost(words: string): number;
  /** The character can use this spell at all; false dims it. */
  usable?(words: string): boolean;
  /** Buttons down now. */
  pressed: ReadonlySet<Button>;
}

interface Slot {
  el: HTMLElement; art: HTMLElement; held: HTMLElement; key: HTMLElement; label: HTMLElement; seconds: HTMLElement;
  sweep: HTMLElement; words: string | null; spell: boolean; until: number;
}

function part(parent: HTMLElement, className: string, tag = 'span'): HTMLElement {
  const el = parent.appendChild(document.createElement(tag));
  el.className = className;
  return el;
}
/** Text for screen readers; the picture says it to everyone else. */
const said = (parent: HTMLElement) => part(parent, 'said');
/** Writes only what changed: this runs every frame. */
function flag(el: HTMLElement, name: string, on: boolean) {
  const value = String(on);
  if (el.dataset[name] !== value) el.dataset[name] = value;
}

/** Which one-time tip shows: the spell sets (#695) or the first fight. */
type Tip = boolean | 'attack';

export function createControllerHUD(parent: HTMLElement = document.body, controls?: () => string | undefined, nextTarget?: () => string | undefined) {
  const el = document.createElement('aside');
  el.className = 'controller-hud';
  el.dataset.layer = '0';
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
  // The set in use; tests read it as the first <strong>.
  const layerName = el.appendChild(document.createElement('strong'));
  const tags = [2, 1].map(set => {
    const tag = part(el, 'controller-hud-set');
    tag.dataset.set = String(set);
    return {tag, set};
  });
  const notes = part(el, 'controller-hud-notes', 'div');
  const empty = part(notes, 'controller-hud-empty', 'p');
  const tip = part(notes, 'controller-hud-tip', 'p');
  tip.setAttribute('role', 'status');
  const prompt = part(notes, 'controller-world-action', 'div');
  // Always in the same corner, away from the chat: what R3 does here, and after it the held buttons without a picture (#950).
  const corner = part(el, 'controller-corner', 'div'), r3 = part(corner, 'controller-r3', 'p');
  empty.hidden = tip.hidden = prompt.hidden = r3.hidden = true;
  parent.appendChild(el);

  let family = activeFamily();
  let drawnLayer = -1;
  let drawnSets = '';
  let tipShown: Tip = false;
  let promptText = '';
  let lootShown = '';
  let r3Text = '';

  function drawSlot(slot: Slot, layer: number, index: number, words: string) {
    const command = namedAction(words);
    const hotkey = command ? undefined : parseHotkey(words);
    const spell = hotkey?.spell;
    const name = slotNames()[index], combo = slotCombo(layer, index);
    slot.words = words;
    slot.spell = !!spell;
    slot.until = 0;
    slot.el.dataset.words = words;
    flag(slot.el, 'empty', !words);
    flag(slot.el, 'cooling', false);
    flag(slot.el, 'fresh', false);
    slot.held.textContent = combo.slice(0, combo.length - name.length);
    const symbol = family === 'playstation' ? symbols[slotButtons[index]] : undefined;
    if (symbol) { slot.key.innerHTML = symbol; said(slot.key).textContent = name; } else slot.key.textContent = name;
    slot.label.textContent = ' ' + (command?.label || hotkey?.label || '—');
    slot.art.replaceChildren();
    const src = command ? actionIconUrl(command.id) : spell && spellIconUrl(spell);
    if (src) {
      const image = slot.art.appendChild(document.createElement('img'));
      image.src = src;
      image.alt = command?.label ?? hotkeyName(words);
    } else if (words) {
      const glyph = part(slot.art, 'glyph');
      glyph.setAttribute('aria-hidden', 'true');
      glyph.dataset.glyph = spell ? spellSymbol(spell) : hotkey?.text !== undefined ? '💬' : '•';
    }
    // Who a spell is for, or the short name of the player's own words.
    flag(slot.el, 'tagged', !!hotkey?.tag);
    if (hotkey?.tag) part(slot.art, 'pad-tag').textContent = hotkey.tag;
  }

  function drawSets(bindings: readonly string[]) {
    sets.forEach(({slots}, layer) => slots.forEach((slot, i) => drawSlot(slot, layer, i, bindings[layer * SLOTS + i] || '')));
    const names = layerNames();
    for (const {tag, set} of tags) {
      tag.textContent = names[set];
      tag.setAttribute('aria-label', names[set] + ': ' + (setLabels(bindings, set).join(', ') || 'empty'));
    }
    empty.textContent = emptySetHint(buttonName);
  }

  function drawLayer(layer: number) {
    el.dataset.layer = String(layer);
    sets.forEach(({list}, i) => {
      list.classList.toggle('on', i === layer);
      // The others are only transparent, for the change between the sets.
      list.setAttribute('aria-hidden', String(i !== layer));
    });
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

  /** With a note beside the hotkeys the corner has less room (hud.css). */
  const noted = () => flag(el, 'noting', !(empty.hidden && tip.hidden && prompt.hidden));

  function showTip(show: Tip) {
    if (show === tipShown && (!show || tip.dataset.family === family)) return;
    tipShown = show;
    const text = show === 'attack' ? attackTip(nextTarget?.()) : show ? spellSetsTip(buttonName, controls?.()) : null;
    tip.hidden = !text;
    tip.dataset.family = family;
    tip.textContent = text ?? '';
    noted();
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
    noted();
  },
  /** What a press of R3 does here and, on the second line of `text`, a long one. */
  r3(text: string) {
    if (text === r3Text) return;
    r3Text = text;
    drawR3(text);
    r3.hidden = !text;
  },
  /** The hotkeys that loot right now say so instead of showing their spell (#766); null for none. */
  loot(pad: Pick<LootPad, 'button' | 'press'> | null) {
    const press = pad?.press ?? 'none', shown = press === 'none' ? '' : pad!.button + press;
    if (shown === lootShown) return;
    lootShown = shown;
    const does = new Map<string, string>();
    if (press === 'loot') does.set(pad!.button, 'Loot');
    if (press === 'take') does.set(pad!.button, 'Take').set(lootCloseButton(pad!.button), 'Close');
    sets[0].slots.forEach((slot, i) => {
      const text = does.get(slotButtons[i]) ?? '';
      flag(slot.el, 'loots', !!text);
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
    const setKey = family + '|' + bindings.join('|');
    const redrawn = setKey !== drawnSets;
    if (redrawn) { drawnSets = setKey; drawSets(bindings); }
    const watched = layer === drawnLayer;
    if (layer !== drawnLayer || renamed) { drawnLayer = layer; drawLayer(layer); }
    let filled = false;
    sets[layer].slots.forEach((slot, i) => {
      if (slot.words) filled = true;
      cool(slot, slot.spell ? cooldown(slot.words!) : 0, now, watched);
      flag(slot.el, 'nomana', !!state && slot.spell && state.mana !== null && state.manaCost(slot.words!) > state.mana);
      flag(slot.el, 'unusable', !!slot.words && state?.usable?.(slot.words) === false);
      flag(slot.el, 'pressed', !!state && !!slot.words && state.pressed.has(slotButtons[i]));
    });
    // A set with nothing in it says where to fill it.
    if (empty.hidden !== filled) { empty.hidden = filled; noted(); }
    if (tipShown && tip.dataset.family !== family) showTip(tipShown);
  }, destroy: () => el.remove() };
}
