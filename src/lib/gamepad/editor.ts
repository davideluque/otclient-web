import { CLOSE_SIGN } from '../ui/closeSign';
import { parseHotkey } from '../hotkey';
import { hotkeyItemName, hotkeyItemUse, itemAssigned } from '../items/hotkeyItems';
import { repeatable, type KeyMap } from '../keyMap';
import { gestureLabel, gestureNames, slotGesture, type Gesture, type GestureBindings } from './gestures';
import { touchPlace } from './touchNames';
import { buttonName, familyChoiceLabels, familyChoices, hasTouchpad, onFamilyChange, slotButtons, slotCombo, type FamilyChoice } from './buttonNames';
import { dialog, selectAndBack } from './focus';
import { hotkeyName } from './hotkeyArt';
import { drawHotkeyPicker } from './hotkeyPicker';
import type { HotkeyOwner } from './hotkeyOwner';
import { drawHotkeysPage, stickDirections, type Edge, type PageChoice } from './hotkeysPage';
import { drawKeyboardPage } from './keyboardPage';
import { lootButtons, type LootButton } from './mapping';
import { MAX_PRESET_NAME, MAX_PRESETS, type Presets } from './presets';

/** Prefer a tap or press, then a hotkey, then a hold. */
export function buttonFor(binding: string, words: readonly string[], gestures: GestureBindings): string | undefined {
  const available = (name: Gesture) => name !== 'touchpad' && name !== 'l1Touchpad' || hasTouchpad();
  const gesture = gestureNames.find(name => gestures[name].press === binding && available(name));
  if (gesture) return gestureLabel(gesture);
  const slot = words.findIndex((word, i) => word === binding && !(i < slotButtons.length && slotGesture(slotButtons[i], 0)));
  if (slot >= 0) return slotCombo(Math.floor(slot / slotButtons.length), slot % slotButtons.length);
  const hold = gestureNames.find(name => gestures[name].hold === binding && available(name));
  return hold ? 'Hold ' + gestureLabel(hold) : undefined;
}

export interface BindingsOptions {
  /** From an item's menu. Choose the button, then the use if there are several. */
  itemChoices?: string[];
  repeatSlots?: boolean[];
  gestures?: GestureBindings;
  /** Gets the focus when the page closes. */
  returnTo?: HTMLElement;
  owner?: HotkeyOwner | null;
  loot?: { get(): LootButton; set(button: LootButton): void };
  presets?: Presets;
  controller?: ControllerSettings;
  /** Opened with a finger or the mouse: the round buttons on the screen instead of a controller. `index`: starts at the choice for this one. */
  touch?: { keys?: KeyMap; index?: number; place?: string; set?: number; tips?(): void };
}
/** What belongs to the controller itself (#966). */
export interface ControllerSettings {
  holdMs(): number;
  setHoldMs(ms: number): void;
  /** Shows the tips for new players once more. */
  tips(): void;
  test(returnTo: HTMLElement, holdChanged: () => void): void;
  names(): FamilyChoice;
  setNames(choice: FamilyChoice): void;
  calibrate(returnTo: HTMLElement): void;
  standard(): void;
  forget(): void;
}

/** The Hotkeys page, and behind it the choice of what a button does. */
export function openBindings(words: string[], change: () => void, { repeatSlots, gestures, returnTo, owner = null, loot, presets, controller, touch, itemChoices }: BindingsOptions = {}) {
  const panel = dialog('Hotkeys', touch ? null : undefined);
  panel.el.classList.add('pad-editor');
  const keys = document.documentElement.matches('.computer:not(.pad-input)') && touch?.keys;
  const last = 'otclient.hotkeysPage';
  let keyboard = !!keys;
  try { if (keys && !touch?.place && !itemChoices && localStorage.getItem(last) === 'ring') keyboard = false; } catch { /* Start on the keyboard. */ }
  let leave: (() => void) | null = null;
  panel.onClose(() => leave?.());
  const clear = () => {
    leave?.();
    leave = null;
    panel.el.classList.remove('pad-hotkeys', 'key-editor', 'no-pad');
    panel.el.prepend(panel.heading);
    panel.setHints(selectAndBack);
    panel.el.querySelectorAll('div,button,p:not(.gp-hints)').forEach(el => el.remove());
  };
  const at = touch?.index ?? 0;
  const chosen: PageChoice = { set: Math.floor(at / slotButtons.length), slot: at % slotButtons.length, gesture: null };
  let view: () => void = () => {};
  let selectedGesture: {name: Gesture; edge: Edge} | null = null;
  function gestureGrid() {
    if (!gestures) return;
    view = gestureGrid;
    clear();
    panel.heading.textContent = 'Right stick';
    panel.touchButton('Back', grid).dataset.padBack = '';
    const rows = panel.list('pad-gestures');
    for (const name of stickDirections) {
      rows.appendChild(document.createElement('strong')).textContent = gestureLabel(name);
      for (const edge of ['press','hold'] as const) {
        const text = (edge === 'press' ? 'Press' : 'Hold') + ' · ' + (hotkeyName(gestures[name][edge]) || 'Empty');
        const button = panel.button(text, () => {
          selectedGesture = {name,edge};
          picker();
        }, rows);
        button.setAttribute('aria-label',gestureLabel(name) + ' ' + text);
        if (selectedGesture?.name === name && selectedGesture.edge === edge) button.focus();
      }
    }
    if (!rows.contains(document.activeElement)) rows.querySelector('button')?.focus();
  }
  function grid() {
    view = grid;
    clear();
    panel.heading.textContent = 'Hotkeys';
    const closePage = () => {
      panel.close();
      if (returnTo?.isConnected) returnTo.focus();
    };
    if (keys) {
      const head = panel.el.appendChild(document.createElement('div'));
      head.className = 'key-head';
      const tabs = document.createElement('div');
      tabs.className = 'gp-tabs';
      tabs.setAttribute('role', 'tablist');
      head.append(panel.heading, tabs);
      for (const name of ['Ring', 'Keyboard']) {
        const tab = tabs.appendChild(document.createElement('button'));
        tab.type = 'button';
        tab.textContent = name;
        tab.setAttribute('role', 'tab');
        tab.setAttribute('aria-selected', String(keyboard === (name === 'Keyboard')));
        tab.onclick = () => {
          if (keyboard === (name === 'Keyboard')) return;
          keyboard = !keyboard;
          try { localStorage.setItem(last, keyboard ? 'keyboard' : 'ring'); } catch { /* Session only. */ }
          grid();
        };
      }
      if (keyboard) {
        const close = panel.button(CLOSE_SIGN, closePage, head);
        close.className = 'gp-close';
        close.setAttribute('aria-label', 'Close');
        close.dataset.padBack = '';
        leave = drawKeyboardPage(panel, { keys, owner, change, presets, edit: presetView, itemChoices, place: touch?.place, set: touch?.set });
        return;
      }
    }
    panel.el.classList.add('pad-hotkeys');
    panel.el.classList.toggle('no-pad', !!touch);
    selectedGesture = null;
    leave = drawHotkeysPage(panel, {
      words, repeatSlots, gestures, owner, chosen, change, touch: !!touch, tips: touch?.tips, directions: gestureGrid,
      itemName: itemChoices && hotkeyItemName(parseHotkey(itemChoices[0]).item!),
      pick(edge) {
        if (edge && chosen.gesture && chosen.gesture !== 'stick') selectedGesture = {name:chosen.gesture, edge};
        picker();
      },
      loot: loot && { name: () => buttonName(loot.get()), open: lootGrid },
      presets: presets && { ...presetTabs(presets), edit: presetView },
      controller: controller && { ...controller, trouble: troubleView },
    });
    // With a controller its own button closes; without one the same cross as everywhere.
    const close = panel.touchButton(touch ? CLOSE_SIGN : 'Close', closePage);
    if (touch) { close.classList.add('gp-close'); close.setAttribute('aria-label', 'Close'); }
    close.dataset.padBack = '';
  }
  const presetTabs = (all: Presets) => ({ names: all.names, active: () => all.active, use: (index: number) => all.use(index), next: () => all.next(), add: () => all.add() });
  /** The name of the preset in use, and taking it away. */
  function presetView() {
    if (!presets) return;
    view = presetView;
    clear();
    panel.heading.textContent = 'Preset: ' + presets.names()[presets.active];
    panel.touchButton('Back', grid).dataset.padBack = '';
    const form = panel.el.appendChild(document.createElement('div'));
    form.className = 'pad-actions';
    if (keyboard) {
      if (presets.names().length > 1) panel.button('Next preset', () => { presets.next(); grid(); }, form);
      if (presets.names().length < MAX_PRESETS) panel.button('New preset', () => { presets.add(); presetView(); }, form);
    }
    const field = form.appendChild(document.createElement('input'));
    field.type = 'text';
    field.className = 'gp-field';
    field.maxLength = MAX_PRESET_NAME;
    field.value = presets.names()[presets.active];
    field.setAttribute('aria-label', 'Name');
    field.dataset.padNext = 'Use this name';
    const note = document.createElement('p');
    const rename = () => {
      if (presets.rename(field.value)) grid();
      else note.textContent = field.value.trim() ? 'Another preset has this name.' : 'A preset needs a name.';
    };
    field.addEventListener('pad-next', rename);
    field.addEventListener('keydown', event => { if (event.key === 'Enter') { event.preventDefault(); rename(); } });
    const use = panel.button('Use this name', rename, form);
    if (presets.names().length > 1) {
      let sure = false;
      const remove = panel.button('Delete this preset', () => {
        if (sure) { presets.remove(); grid(); return; }
        sure = true;
        remove.textContent = 'Delete it for good';
        note.textContent = 'Its 24 hotkeys go with it.';
      }, form);
    }
    note.setAttribute('role', 'status');
    form.after(note);
    use.focus();
  }
  /** For a controller whose names or buttons are wrong. */
  function troubleView() {
    if (!controller) return;
    view = troubleView;
    clear();
    panel.heading.textContent = 'Controller';
    panel.touchButton('Back', grid).dataset.padBack = '';
    const note = (text: string) => { panel.el.appendChild(document.createElement('p')).textContent = text; };
    const row = () => { const el = panel.el.appendChild(document.createElement('div')); el.className = 'pad-actions'; return el; };
    note('Button names. Automatic uses those of your controller.');
    const names = row();
    for (const id of familyChoices) {
      const choice = panel.button(familyChoiceLabels[id], () => { controller.setNames(id); troubleView(); }, names);
      choice.setAttribute('aria-pressed', String(id === controller.names()));
      if (id === controller.names()) choice.focus();
    }
    note('For a button or stick that does the wrong thing:');
    const repair = row();
    const calibrate = panel.button('Calibrate controller', () => { controller.calibrate(calibrate); }, repair);
    panel.button('Restore standard controls', () => { controller.standard(); troubleView(); }, repair);
    panel.button('Forget this controller', () => { panel.close(); controller.forget(); }, repair);
  }
  /** Which button opens the bodies around the player and takes from them (#766). */
  function lootGrid() {
    if (!loot) return;
    view = lootGrid;
    clear();
    panel.heading.textContent = 'Loot button';
    panel.touchButton('Back', grid).dataset.padBack = '';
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
    const target = selectedGesture, slot = chosen.set * slotButtons.length + chosen.slot;
    const title = () => {
      panel.heading.textContent = target ? gestureLabel(target.name) + ' · ' + target.edge : touch ? touchPlace(chosen.set * slotButtons.length + chosen.slot) : 'Hotkey for ' + slotCombo(chosen.set, chosen.slot);
    };
    view = title;
    title();
    const back = target && stickDirections.some(name => name === target.name) ? gestureGrid : grid;
    panel.touchButton('Back', back).dataset.padBack = '';
    const current = target ? gestures![target.name][target.edge] : words[slot];
    const assign = (word: string) => {
      if (target) gestures![target.name][target.edge] = word;
      else {
        words[slot] = word;
        if (repeatSlots && !repeatable(word)) repeatSlots[slot] = false;
      }
      change();
      if (parseHotkey(word).item) itemAssigned();
      if (itemChoices) panel.close(); else back();
    };
    if (itemChoices) {
      if (itemChoices.length === 1) { assign(itemChoices[0]); return; }
      const list = panel.list();
      for (const word of itemChoices) panel.button(hotkeyItemUse(parseHotkey(word).item!), () => assign(word), list);
      list.querySelector('button')?.focus();
      return;
    }
    if (current) panel.button('Clear', () => assign(''));
    leave = drawHotkeyPicker(panel, { owner, current, turns: !!target, assign }).destroy;
  }
  if (touch?.index === undefined) grid(); else picker();
  // Another pad family redraws the slot or stick view with its names at once.
  const stop = onFamilyChange(() => {
    if (!panel.el.isConnected) { stop(); return; }
    view();
  });
  panel.onClose(stop);
  return panel;
}
