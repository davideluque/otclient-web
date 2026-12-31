import { characterHotkeys } from '../gamepad/characterHotkeys';
import { namedAction, type NamedAction } from '../gamepad/actions';
import { loadVocation, whyNot } from '../gamepad/hotkeyOwner';
import { parseHotkey, withName } from '../hotkey';
import { useHotkeyItem } from '../items/hotkeyItems';
import { createActionBar } from '../actionBar';
import { LAYOUT_EVENT } from '../screenLayout';
import { fingerInUse } from '../ui/fingerInUse';
import { createTouchHotkeys, type TouchHotkeysOptions } from '../touchHotkeys';
import { showsJoystick } from '../playStyle';
import { takesKeys } from '../typing';
import { showPopup } from '../ui/popup';
import type { CombatBindingHandle } from './combatBinding';
import type { CombatModesBindingHandle } from './combatModesBinding';
import { nextFightingStyle, toggleCombatMode } from '../combatButtons';

/** How often the buttons follow cooldown, mana and target, and how soon a held one can repeat. */
const UPDATE_MS = 100;
const places = ['', 'Shift+'].flatMap(prefix => [...'123456'].map(n => prefix + 'Digit' + n));
export const loadHotkeyPages = () => import('../gamepad/pages');

export interface TouchHotkeysHost {
  combat(): CombatBindingHandle | null;
  modes?: CombatModesBindingHandle;
  mana(): number | null;
  say(text: string): void;
  tips?(): void;
  /** What the actions do that are not about fighting. */
  actions: Partial<Record<NamedAction, () => void>>;
}

/** The ring and the action bar in the game. The controller uses the same hotkeys. */
export function bindTouchHotkeys(host: TouchHotkeysHost, parent: HTMLElement = document.body) {
  const { words, repeat, presets, keys } = characterHotkeys;
  let page: { close(): void; el: HTMLElement } | null = null, gone = false;
  let closeDialog: ((el: Element) => void) | null = null;
  const pages = () => loadHotkeyPages().then(loaded => { closeDialog = loaded.closeDialog; return loaded; });
  async function edit(chosen?: number | string, itemChoices?: string[]): Promise<void> {
    const index = typeof chosen === 'number' ? chosen : undefined;
    const place = typeof chosen === 'string' ? chosen : undefined;
    const set = place ? buttons.set : 0;
    const { openBindings } = await pages();
    if (gone || page?.el.isConnected) return;
    page = openBindings(words, () => { presets.save(); buttons.update(); bar?.update(); }, {
      repeatSlots: repeat, owner: characterHotkeys.owner, presets, itemChoices, touch: { keys, index, place, set, tips: host.tips },
    });
  }
  function nextSet(): void {
    const set = buttons.nextSet();
    bar?.update();
    if (set) showPopup('Hotkeys: set ' + set, { ms: 1500 });
  }
  const actions: Partial<Record<NamedAction, () => void>> = {
    next: () => host.combat()?.attackNextMonster(),
    previous: () => host.combat()?.attackNextMonster(-1),
    stop: () => host.combat()?.stopAll(),
    chase: () => { if (host.modes) toggleCombatMode(host.modes, 'chase', true); },
    secure: () => { if (host.modes) toggleCombatMode(host.modes, 'secure', true); },
    'fighting-style': () => { if (host.modes) nextFightingStyle(host.modes); },
    'loot-nearby': () => host.modes?.lootNearby(),
    sheet: () => void edit(),
    'next-set': nextSet,
    'next-preset': () => {
      presets.next();
      showPopup(presets.names().length > 1 ? 'Hotkeys: ' + presets.names()[presets.active] : 'You have one preset. Make more in Hotkeys.');
    },
    ...host.actions,
  };
  function press(binding: string, held: boolean): void {
    const action = namedAction(binding)?.action;
    if (action) {
      if (held) return;
      const run = actions[action];
      if (run) run(); else showPopup('This hotkey needs a controller. Without one, tap or click the thing itself.');
      return;
    }
    const { text, ask, spell, item } = parseHotkey(binding);
    if (item) { if (!held) useHotkeyItem(item); return; }
    if (text !== undefined && !spell) { if (!held) host.say(text); return; }
    if (ask && spell) {
      if (!held) void pages().then(({ openNamePicker }) => {
        if (!gone) openNamePicker(spell, { people: characterHotkeys.owner?.people() ?? null, choose: name => host.combat()?.cast(withName(spell.words, name)) });
      });
      return;
    }
    host.combat()?.cast(text ?? binding);
  }
  const root = document.documentElement;
  const shared: Pick<TouchHotkeysOptions, 'press' | 'cooldown' | 'state'> = {
    press,
    cooldown: binding => host.combat()?.cooldownUntil(binding) ?? 0,
    state: {
      get mana() { return host.mana(); },
      manaCost: binding => host.combat()?.manaCost(binding) ?? 0,
      usable: binding => whyNot(binding, loadVocation(characterHotkeys.owner), characterHotkeys.owner?.level() ?? null) === null
        && (!namedAction(binding) || !!actions[namedAction(binding)!.action]),
    },
  };
  const buttons = createTouchHotkeys({
    ...shared, words, choose: edit, repeats: index => repeat[index],
    attack: () => host.combat()?.attackNextMonster(),
    fighting: () => !!host.combat()?.targetId,
    touch: () => root.classList.contains('computer') ? root.classList.contains('touch-input') : showsJoystick(),
  }, parent);
  const stopFinger = fingerInUse(buttons.release);
  let bar: ReturnType<typeof createActionBar> | undefined;
  function layout() {
    if (root.classList.contains('computer')) {
      bar ??= createActionBar({ ...shared, places, keys, set: () => buttons.set, edit }, parent);
    } else {
      bar?.destroy();
      bar = undefined;
    }
  }
  layout();
  window.addEventListener(LAYOUT_EVENT, layout);
  const timer = setInterval(() => {
    buttons.update();
    if (!root.classList.contains('pad-input')) bar?.update(true);
    // While somebody types, a number is only a number: the buttons show no keys then.
    buttons.el.classList.toggle('typing', takesKeys(document.activeElement));
  }, UPDATE_MS);
  const otherTab = (event: StorageEvent) => presets.savedElsewhere(event.key);
  window.addEventListener('storage', otherTab);
  return {
    el: buttons.el, edit,
    key(number: number) {
      buttons.key(number);
      bar?.key(places[number]);
    },
    release() { buttons.release(); bar?.release(); },
    firstSet() { buttons.firstSet(); bar?.release(); },
    nextSet, press, get set() { return buttons.set; },
    destroy(): void {
      gone = true;
      clearInterval(timer);
      window.removeEventListener('storage', otherTab);
      page?.close();
      // A question for a name that is still open would answer for the next character.
      if (closeDialog) document.querySelectorAll('[data-pad-dialog]').forEach(closeDialog);
      window.removeEventListener(LAYOUT_EVENT, layout);
      stopFinger();
      bar?.destroy();
      buttons.destroy();
    },
  };
}
export type TouchHotkeysBinding = ReturnType<typeof bindTouchHotkeys>;
