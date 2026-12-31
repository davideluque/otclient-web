import { characterHotkeys } from '../gamepad/characterHotkeys';
import { namedAction, type NamedAction } from '../gamepad/actions';
import { loadVocation, whyNot } from '../gamepad/hotkeyOwner';
import { parseHotkey, withName } from '../hotkey';
import { useHotkeyItem } from '../items/hotkeyItems';
import { createTouchHotkeys } from '../touchHotkeys';
import { showsJoystick } from '../playStyle';
import { takesKeys } from '../typing';
import { showPopup } from '../ui/popup';
import type { CombatBindingHandle } from './combatBinding';
import type { CombatModesBindingHandle } from './combatModesBinding';
import { nextFightingStyle, toggleCombatMode } from '../combatButtons';

/** How often the buttons follow cooldown, mana and target, and how soon a held one can repeat. */
const UPDATE_MS = 100;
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

/** The round hotkey buttons in the game, for a finger, the mouse and the keys 1 to 6. The controller uses the same hotkeys. */
export function bindTouchHotkeys(host: TouchHotkeysHost, parent: HTMLElement = document.body) {
  const { words, repeat, presets } = characterHotkeys;
  let page: { close(): void; el: HTMLElement } | null = null, gone = false;
  let closeDialog: ((el: Element) => void) | null = null;
  const pages = () => loadHotkeyPages().then(loaded => { closeDialog = loaded.closeDialog; return loaded; });
  async function edit(index?: number, itemChoices?: string[]): Promise<void> {
    const { openBindings } = await pages();
    if (gone || page?.el.isConnected) return;
    page = openBindings(words, () => { presets.save(); buttons.update(); }, { repeatSlots: repeat, owner: characterHotkeys.owner, presets, itemChoices, touch: { keys: characterHotkeys.keys, index, tips: host.tips } });
  }
  function nextSet(): void {
    const set = buttons.nextSet();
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
  const buttons = createTouchHotkeys({
    words, press, choose: index => void edit(index), repeats: index => repeat[index],
    attack: () => host.combat()?.attackNextMonster(),
    fighting: () => !!host.combat()?.targetId,
    touch: showsJoystick,
    cooldown: binding => host.combat()?.cooldownUntil(binding) ?? 0,
    state: {
      get mana() { return host.mana(); },
      manaCost: binding => host.combat()?.manaCost(binding) ?? 0,
      usable: binding => whyNot(binding, loadVocation(characterHotkeys.owner), characterHotkeys.owner?.level() ?? null) === null
        && (!namedAction(binding) || !!actions[namedAction(binding)!.action]),
    },
  }, parent);
  const timer = setInterval(() => {
    buttons.update();
    // While somebody types, a number is only a number: the buttons show no keys then.
    buttons.el.classList.toggle('typing', takesKeys(document.activeElement));
  }, UPDATE_MS);
  const otherTab = (event: StorageEvent) => presets.savedElsewhere(event.key);
  window.addEventListener('storage', otherTab);
  return {
    el: buttons.el, edit, key: buttons.key, release: buttons.release, firstSet: buttons.firstSet,
    nextSet, press, get set() { return buttons.set; },
    destroy(): void {
      gone = true;
      clearInterval(timer);
      window.removeEventListener('storage', otherTab);
      page?.close();
      // A question for a name that is still open would answer for the next character.
      if (closeDialog) document.querySelectorAll('[data-pad-dialog]').forEach(closeDialog);
      buttons.destroy();
    },
  };
}
export type TouchHotkeysBinding = ReturnType<typeof bindTouchHotkeys>;
