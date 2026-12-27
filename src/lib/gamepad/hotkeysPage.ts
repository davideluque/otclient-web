import { oncePerPress, parseHotkey } from '../hotkey';
import { keyBadge, watchFade, type Hint, type PadInputDetail } from '../ui/gamePanel';
import { namedAction } from './actions';
import { buttonName, hasTouchpad, layerButtons, layerNames, slotButtons, slotCombo } from './buttonNames';
import type { dialog } from './focus';
import { HOLD_CHOICES } from '../holdTime';
import { touchPlace, touchSlots } from './touchNames';
import { coveredSlots, defaultGestures, gestureLabel, slotGesture, turnBindings, type Gesture, type GestureBinding, type GestureBindings } from './gestures';
import { drawHotkey, hotkeyName } from './hotkeyArt';
import { MAX_PRESETS } from './presets';
import { loadVocation, whyNot, type HotkeyOwner } from './hotkeyOwner';
import { lineTo, padPicture, PICTURE, placeOf } from './padPicture';
import type { Button } from './mapping';

export type Edge = keyof GestureBinding;
/** What the page shows: which set, and in it a slot or a gesture. The editor keeps it while a hotkey is chosen. */
export interface PageChoice { set: number; slot: number; gesture: Gesture | 'stick' | null }
export interface PageOptions {
  words: string[]; repeatSlots?: boolean[]; gestures?: GestureBindings; owner: HotkeyOwner | null; chosen: PageChoice;
  /** A slot, or a press or hold of a gesture, gets another hotkey. */
  pick(edge?: Edge): void;
  directions(): void;
  loot?: { name(): string; open(): void };
  presets?: { names(): string[]; active(): number; use(index: number): void; next(): void; add(): boolean; edit(): void; without(): readonly string[]; putFirst(slot: number): void; dropFirst(): void };
  controller?: { holdMs(): number; setHoldMs(ms: number): void; tips(): void; test(returnTo: HTMLElement, holdChanged: () => void): void; trouble(): void };
  change(): void;
  /** The round buttons on the screen are meant, not a controller. */
  touch?: boolean;
}

const SLOTS = slotButtons.length;
export const stickDirections = ['stickNorth', 'stickEast', 'stickSouth', 'stickWest'] as const;
/** With L1 or L2 held these do something of their own. The sticks do the same in every set. */
const ofSet = (set: number): { button: Button; gesture: Gesture }[] => set === 0
  ? [...coveredSlots.map(button => ({ button, gesture: button })), { button: 'create', gesture: 'create' }, ...hasTouchpad() ? [{ button: 'touchpad' as const, gesture: 'touchpad' as const }] : [], { button: 'l3', gesture: 'l3' }, { button: 'r3', gesture: 'r3' }]
  : set === 1 ? [{ button: 'create', gesture: 'l1Create' }, ...hasTouchpad() ? [{ button: 'touchpad' as const, gesture: 'l1Touchpad' as const }] : []]
  : set === 2 ? [{ button: 'create', gesture: 'l2Create' }] : [];

/** Can repeat while the button is held. */
export const repeatable = (binding: string) => !!binding && !namedAction(binding) && !oncePerPress(parseHotkey(binding));

/**
 * The Hotkeys page (#966): the controller with a line from each button to what it does, and beside it the chosen one.
 * Holding L1, L2 or both shows that set. All of it are ordinary buttons, so a mouse, a finger and the arrow keys work too.
 * Draws into the panel; the result takes the page's own keys away again.
 */
export function drawHotkeysPage(panel: ReturnType<typeof dialog>, options: PageOptions): () => void {
  const { el } = panel, { words, repeatSlots, gestures, owner, chosen, change, touch } = options;
  const make = <K extends keyof HTMLElementTagNameMap>(tag: K, className: string, parent: HTMLElement, text = ''): HTMLElementTagNameMap[K] => {
    const part = parent.appendChild(document.createElement(tag));
    part.className = className;
    if (text) part.textContent = text;
    return part;
  };
  const button = (className: string, parent: HTMLElement, click: () => void) => {
    const part = make('button', className, parent);
    part.type = 'button';
    part.addEventListener('click', click);
    return part;
  };
  const { presets } = options, tabs = presets && make('div', 'gp-tabs pad-presets', el);
  // Without a controller the page is a list. In a low window it scrolls, and the title, the tabs and Close stay.
  const listed = el.classList.contains('no-pad'), page = make('div', listed ? 'pad-page gp-list' : 'pad-page', el), map = make('div', 'pad-map', page), column = make('div', 'pad-column', page), side = make('div', 'pad-side', column);
  const picture = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  picture.setAttribute('viewBox', `0 0 ${PICTURE.width} ${PICTURE.height}`);
  picture.setAttribute('aria-hidden', 'true');
  let spots: { el: HTMLElement; line: string; lit: string; button: string; chosen(): boolean }[] = [];

  const nameOf = (slot: number) => touch ? touchPlace(chosen.set * SLOTS + slot) : slotCombo(chosen.set, slot);
  const index = () => chosen.set * SLOTS + chosen.slot;
  const problem = (binding: string) => whyNot(binding, loadVocation(owner), owner?.level() ?? null);

  function spot(place: ReturnType<typeof placeOf>, id: string, mine: string, isChosen: () => boolean, choose: () => void, open: () => void) {
    // A mouse or finger first chooses a button; the one already chosen, also with the controller, opens.
    let before = true;
    const label = button('pad-spot ' + place.side, map, () => {
      if (!isChosen()) { choose(); show(); } // Safari gives a clicked button no focus.
      if (before) open();
      before = true;
    });
    label.dataset.spot = mine;
    label.style.left = `calc(${place.x}*var(--hk))`;
    label.style.top = `calc(${place.y}*var(--hk))`;
    label.style.width = `calc(${place.width}*var(--hk))`;
    label.addEventListener('pointerdown', () => { before = isChosen(); });
    label.addEventListener('focus', () => { if (isChosen()) hint(); else { choose(); show(); } });
    spots.push({ el: label, line: lineTo(place, false), lit: lineTo(place, true), button: id, chosen: isChosen });
    return label;
  }
  function name(label: HTMLElement, binding: string, title: string, detail: string) {
    drawHotkey(make('span', 'pad-art', make('span', 'pad-spot-art', label)), binding);
    const text = make('span', 'pad-spot-text', label);
    make('b', '', text, title);
    if (detail) make('small', '', text, detail);
  }

  /** Below the chosen button: what goes for the whole controller. */
  function drawController() {
    const { loot, controller } = options, rows = make('div', 'pad-more', column);
    const row = (title: string, value: string | HTMLElement, click: (row: HTMLButtonElement) => void) => {
      const part = panel.button(title, () => click(part), rows);
      if (value) make('span', 'pad-value', part).append(value);
      return part;
    };
    if (loot) row('Loot button beside a body', keyBadge(loot.name()), loot.open);
    if (!controller) return;
    const seconds = () => controller.holdMs() / 1000 + ' s';
    const hold = row('Hold duration', seconds(), () => {
      const now = HOLD_CHOICES.findIndex(ms => ms === controller.holdMs());
      controller.setHoldMs(HOLD_CHOICES[(now + 1) % HOLD_CHOICES.length]);
      showHold();
    });
    const showHold = () => { hold.querySelector('.pad-value')!.textContent = seconds(); };
    row('Show the tips again', '', part => { controller.tips(); part.textContent = 'You see the tips while you play'; });
    row('Test the buttons', '', part => controller.test(part, showHold)); // It can change the duration too.
    row('Fix a wrong button', '', controller.trouble);
  }
  function drawTabs() {
    if (!presets || !tabs) return;
    const names = presets.names(), active = presets.active();
    tabs.replaceChildren();
    names.forEach((name, i) => {
      const tab = button('', tabs, () => {
        if (i === presets.active()) presets.edit();
        else turnPreset(() => presets.use(i), true);
      });
      tab.textContent = name;
      tab.setAttribute('aria-pressed', String(i === active));
      if (i !== active) return;
      make('small', '', tab, 'Edit');
      tab.setAttribute('aria-label', name + ' · edit');
    });
    if (names.length < MAX_PRESETS) {
      const add = button('', tabs, () => turnPreset(() => { presets.add(); }, true));
      add.textContent = '+ New';
      add.setAttribute('aria-label', 'New preset, a copy of this one');
    }
    for (const tab of tabs.children) tab.addEventListener('focus', hint);
  }
  function turnPreset(turn: () => void, inTabs = false) {
    turn();
    drawTabs();
    draw(!inTabs);
    if (inTabs) tabs?.querySelector<HTMLElement>('[aria-pressed=true]')?.focus();
  }
  function draw(focus: boolean) {
    // Another controller may have no touchpad, and another set has other gestures.
    if (chosen.gesture && !(gestures && (chosen.gesture === 'stick' ? chosen.set === 0 : ofSet(chosen.set).some(({ gesture }) => gesture === chosen.gesture)))) chosen.gesture = null;
    map.replaceChildren(...touch ? [] : [picture]);
    spots = [];
    const sets = make('div', 'pad-sets', map);
    make('span', '', sets, 'Set:');
    layerNames().forEach((layer, set) => {
      const chip = button('pad-set', sets, () => turnTo(set));
      if (touch) chip.textContent = String(set + 1); else if (set) chip.append(...layerButtons[set].map(held => keyBadge(buttonName(held)))); else chip.textContent = 'Alone';
      chip.setAttribute('aria-label', touch ? 'Set ' + (set + 1) : set ? layer : 'Alone');
      chip.setAttribute('aria-pressed', String(set === chosen.set));
      chip.addEventListener('focus', hint);
    });
    for (const slot of touch ? touchSlots : slotButtons.keys()) {
      const key = slotButtons[slot];
      const covered = gestures && slotGesture(key, chosen.set);
      if (covered) {
        if (!chosen.gesture && chosen.slot === slot) chosen.gesture = covered;
        continue;
      }
      const at = chosen.set * SLOTS + slot, binding = words[at], wrong = problem(binding);
      const repeats = repeatSlots?.[at] && repeatable(binding);
      const label = spot(placeOf(key), key, String(at), () => !chosen.gesture && chosen.slot === slot,
        () => { chosen.slot = slot; chosen.gesture = null; }, () => options.pick());
      const { spell, text } = parseHotkey(binding);
      name(label, binding, hotkeyName(binding) || 'Empty', wrong ?? ((spell ? spell.words : text !== undefined ? 'Your words' : '') + (repeats ? ' ↻' : '')));
      label.classList.toggle('empty', !binding);
      label.classList.toggle('low', !!wrong);
      label.setAttribute('aria-label', nameOf(slot) + ': ' + (hotkeyName(binding) || 'Empty') + (repeats ? ' · repeats' : '') + (wrong ? ' · ' + wrong : ''));
    }
    if (gestures) {
      for (const { button: key, gesture } of ofSet(chosen.set)) {
        const { press, hold } = gestures[gesture];
        const slot = slotButtons.findIndex(button => button === key);
        const label = spot(placeOf(key), key, gesture, () => chosen.gesture === gesture,
          () => { chosen.gesture = gesture; if (slot >= 0) chosen.slot = slot; },
          () => side.querySelector<HTMLElement>('[data-edge]')?.focus());
        name(label, press || hold, press ? hotkeyName(press) : hold ? 'Hold: ' + hotkeyName(hold) : 'Empty', press && hold ? 'Hold: ' + hotkeyName(hold) : '');
        label.classList.toggle('empty', !press && !hold);
        label.setAttribute('aria-label', gestureLabel(gesture) + ': ' + (hotkeyName(press) || 'Empty') + (hold ? ' · hold: ' + hotkeyName(hold) : ''));
      }
      if (chosen.set === 0) {
        const turns = turnBindings.every((turn, i) => {
          const { press, hold } = gestures[stickDirections[i]];
          return press === turn.id && !hold;
        });
        const label = spot(placeOf('stick'), 'stick', 'stick', () => chosen.gesture === 'stick', () => { chosen.gesture = 'stick'; }, options.directions);
        const text = make('span', 'pad-spot-text', label);
        make('b', '', text, 'Right stick');
        make('small', '', text, turns ? 'Look around' : 'Your own hotkeys');
        label.setAttribute('aria-label', 'Right stick: ' + (turns ? 'Look around' : 'Your own hotkeys'));
      }
    }
    if (!touch && (chosen.set === 0 || !gestures)) fixed('walk', 'Walk', 'D-pad or left stick');
    if (!touch && chosen.set === 0) fixed('options', 'Menu', 'Always');
    if (!touch && chosen.set === 2) fixed('stick', 'Right stick', 'Walk diagonally');
    show();
    if (focus) spots.find(one => one.chosen())?.el.focus();
  }
  /** What always does the same: shown, but nothing to choose. */
  function fixed(key: 'walk' | 'options' | 'stick', title: string, detail: string) {
    const place = placeOf(key), label = make('div', 'pad-spot pad-fixed ' + place.side, map);
    label.style.left = `calc(${place.x}*var(--hk))`;
    label.style.top = `calc(${place.y}*var(--hk))`;
    label.style.width = `calc(${place.width}*var(--hk))`;
    const text = make('span', 'pad-spot-text', label);
    make('b', '', text, title);
    make('small', '', text, detail);
    spots.push({ el: label, line: lineTo(place, false), lit: '', button: '', chosen: () => false });
  }
  function turnTo(set: number) {
    if (set === chosen.set) return;
    chosen.set = set;
    draw(page.contains(document.activeElement));
  }

  /** Marks the chosen button and shows it at the side. */
  function show() {
    const mine = spots.find(one => one.chosen());
    for (const one of spots) {
      one.el.classList.toggle('sel', one === mine);
      if (one === mine) one.el.dataset.padStart = ''; else delete one.el.dataset.padStart;
    }
    if (!touch) picture.innerHTML = padPicture(layerButtons[chosen.set], mine?.button ?? '')
      + spots.filter(one => one !== mine).map(one => one.line).join('') + (mine?.lit ?? '');
    card();
  }
  function card() {
    side.replaceChildren();
    const box = make('div', 'pad-card', side), who = make('div', 'pad-who', box);
    const gesture = chosen.gesture, binding = gesture ? gesture === 'stick' ? '' : gestures![gesture].press || gestures![gesture].hold : words[index()];
    if (gesture !== 'stick') drawHotkey(make('span', 'pad-art', make('span', 'pad-spot-art', who)), binding);
    const text = make('div', '', who);
    make('h3', '', text, gesture ? gesture === 'stick' ? 'Right stick' : gestureLabel(gesture) : hotkeyName(binding) || 'Empty');
    const act = (title: string, click: () => void, key?: 'square' | 'triangle') => {
      const part = panel.button('', click, box);
      if (key) part.append(keyBadge(buttonName(key)));
      part.append(title);
      part.setAttribute('aria-label', title);
      return part;
    };
    if (gesture === 'stick') {
      make('p', '', box, 'Turns your character while you stand still. Each direction can do something else.');
      act('Change the directions…', options.directions);
    } else if (gesture) {
      make('p', '', box, 'A press and a hold can do different things.');
      for (const edge of ['press', 'hold'] as const) {
        const title = (edge === 'press' ? 'Press: ' : 'Hold: ') + (hotkeyName(gestures![gesture][edge]) || 'Empty');
        const part = act(title, () => options.pick(edge));
        part.dataset.edge = edge;
        part.addEventListener('focus', hint);
      }
      act('Reset', () => {
        gestures![gesture] = defaultGestures(false)[gesture];
        change();
        draw(true);
      });
    } else {
      const line = make('span', 'pad-keys', text);
      if (touch) line.textContent = nameOf(chosen.slot); else line.append(...[...layerButtons[chosen.set], slotButtons[chosen.slot]].map(key => keyBadge(buttonName(key))));
      make('p', '', box, about(binding));
      act(binding ? 'Change…' : 'Choose…', () => options.pick());
      if (binding) act('Clear', clear, 'square');
      if (repeatSlots && repeatable(binding)) {
        act('Repeat while held', repeat, 'triangle').setAttribute('aria-pressed', String(repeatSlots[index()]));
      }
    }
    map.querySelector('.pad-without')?.remove();
    const without = presets?.without() ?? [];
    if (!gesture && without.length) {
      const waits = button('pad-without', map, () => { presets!.putFirst(index()); draw(true); });
      make('small', '', waits, 'Without a button' + (without.length > 1 ? ' (' + without.length + ')' : ''));
      make('b', '', waits, hotkeyName(without[0]) || without[0]);
      waits.addEventListener('focus', hint);
    }
    hint();
  }
  /** The mark is on something else on the page: Square and Triangle must not change the chosen button from there. */
  const elsewhere = () => {
    const at = document.activeElement;
    return !!at && el.contains(at) && !at.closest('.pad-card, .pad-spot');
  };
  const waiting = () => !!document.activeElement?.classList.contains('pad-without');
  const edgeInFocus = () => (document.activeElement as HTMLElement | null)?.dataset.edge as Edge | undefined;
  const onSet = () => !!document.activeElement?.classList.contains('pad-set');
  /** Only what a press does now: a gesture is cleared at its press or its hold. */
  function hint() {
    if (waiting()) { panel.setHints([[['circle'], 'Back'], [['cross'], 'Put it on ' + nameOf(chosen.slot)], [['square'], 'Delete it']]); return; }
    if (onSet()) { panel.setHints([[['circle'], 'Back'], [['cross'], 'Show this set']]); return; }
    if (tabs?.contains(document.activeElement)) {
      const at = [...tabs.children].indexOf(document.activeElement!);
      panel.setHints([[['circle'], 'Back'], [['cross'], at === presets!.active() ? presets!.names().length > 1 ? 'Rename or delete' : 'Rename' : at < presets!.names().length ? 'Use' : 'Copy this preset']]);
      return;
    }
    if (elsewhere()) { panel.setHints([[['circle'], 'Back'], [['cross'], 'Choose']]); return; }
    const { gesture } = chosen, edge = edgeInFocus();
    const binding = !gesture ? words[index()] : gesture !== 'stick' && edge ? gestures![gesture][edge] : '';
    const hints: Hint[] = [[['l1', 'l2'], 'Hold: other sets'], [['circle'], 'Back'], [['cross'], gesture || binding ? 'Change' : 'Choose']];
    // For a slot, Square and Triangle stand on the buttons of the card.
    if (gesture && binding) hints.push([['square'], 'Clear']);
    if (presets && presets.names().length > 1) hints.push([['r1'], 'Next preset']);
    panel.setHints(hints);
  }
  function about(binding: string): string {
    if (!binding) return 'Nothing on this button yet.';
    const { spell, text, tag } = parseHotkey(binding), wrong = problem(binding);
    const tooLow = !!spell?.level && wrong === 'Level ' + spell.level;
    const facts = spell ? [spell.words + (tag ? ' "' + tag + '"' : ''), spell.level ? (tooLow ? 'needs level ' : 'level ') + spell.level : '', spell.mana ? spell.mana + ' mana' : '']
      : [text !== undefined ? 'You say: ' + text : ''];
    return [...facts, wrong && !tooLow ? wrong + '.' : ''].filter(Boolean).join(' · ');
  }

  function clear() {
    const edge = edgeInFocus(), { gesture } = chosen;
    if (gesture) {
      if (gesture === 'stick' || !edge || !gestures![gesture][edge]) return;
      gestures![gesture][edge] = '';
    } else {
      if (!words[index()]) return;
      words[index()] = '';
      if (repeatSlots) repeatSlots[index()] = false;
    }
    change();
    draw(true);
    if (edge) side.querySelector<HTMLElement>(`[data-edge=${edge}]`)?.focus();
  }
  function repeat() {
    if (chosen.gesture || !repeatSlots || !repeatable(words[index()])) return;
    repeatSlots[index()] = !repeatSlots[index()];
    change();
    const inside = side.contains(document.activeElement);
    draw(!inside);
    if (inside) side.querySelector<HTMLElement>('[aria-pressed]')?.focus();
  }
  function input(event: Event) {
    const { input } = (event as CustomEvent<PadInputDetail>).detail;
    const inTabs = !!tabs?.contains(document.activeElement);
    if (input === 'r1' && presets) { if (presets.names().length > 1) turnPreset(() => presets.next(), inTabs); }
    else if (waiting() && input === 'square') { presets!.dropFirst(); draw(true); }
    else if (input === 'square' || input === 'triangle') { if (!elsewhere()) (input === 'square' ? clear : repeat)(); }
    // Only a pointer on the line of hints gets here with these: the shoulders are held, not pressed (runtime.ts).
    else if (input === 'back') el.querySelector<HTMLElement>('[data-pad-back]')?.click();
    else if (input === 'l1' || input === 'l2') turnTo(chosen.set ^ (input === 'l1' ? 1 : 2));
    else return;
    event.preventDefault();
  }
  const layer = (event: Event) => turnTo((event as CustomEvent<number>).detail);
  el.dataset.padInput = '';
  el.dataset.padLayer = '0'; // What is held now comes with the next frame. With nothing held, the set in view stays.
  el.addEventListener('pad-input', input);
  el.addEventListener('pad-layer', layer);
  el.addEventListener('focusin', hint);
  drawTabs();
  drawController();
  draw(true);
  const stopFade = listed ? watchFade(page) : null;
  return () => {
    stopFade?.();
    delete el.dataset.padInput;
    delete el.dataset.padLayer;
    el.removeEventListener('pad-input', input);
    el.removeEventListener('pad-layer', layer);
    el.removeEventListener('focusin', hint);
    page.remove();
    tabs?.remove();
  };
}
