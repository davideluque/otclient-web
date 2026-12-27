import { askEachTime, parseHotkey, sayHotkey, withName } from '../hotkey';
import { drawHotkeyItem, hotkeyItemUse, itemHotkeys } from '../items/hotkeyItems';
import { SPELLS, spellIconUrl, type SpellDef, type SpellGroup } from '../spells';
import { padUsed, type PadInputDetail } from '../ui/gamePanel';
import { showPopup } from '../ui/popup';
import { namedActions } from './actions';
import { characterHotkeys } from './characterHotkeys';
import { focusStart, type dialog } from './focus';
import { hotkeyName } from './hotkeyArt';
import { turnBindings } from './gestures';
import { canLearn, loadVocation, saveVocation, vocationName, vocations, vocationTold, whyNot, type HotkeyOwner } from './hotkeyOwner';
import { openNamePicker } from './namePicker';
import { savedPhrases } from './quickWords';
import { paintedSpellUrl } from './spellPictures';

type Group = SpellGroup | 'items' | 'actions' | 'custom';
const groups: readonly { id: Group; label: string }[] = [
  { id: 'attack', label: 'Attack' }, { id: 'healing', label: 'Healing' }, { id: 'support', label: 'Support' },
  { id: 'conjure', label: 'Conjure' }, { id: 'items', label: 'Items' }, { id: 'actions', label: 'Actions' }, { id: 'custom', label: 'Custom' },
];
const isSpells = (group: Group): group is SpellGroup => group !== 'items' && group !== 'actions' && group !== 'custom';

const groupKey = 'jamera.hotkeyGroup';
function lastGroup(): Group {
  try { return groups.find(({ id }) => id === localStorage.getItem(groupKey))?.id ?? 'attack'; } catch { return 'attack'; }
}

export interface PickerOptions {
  owner: HotkeyOwner | null;
  /** What the button does now. */
  current: string;
  /** A stick or tap can also turn the character. */
  turns: boolean;
  assign(binding: string): void;
}

/** The spells and actions a button can get, in groups. Draws into the Hotkeys panel; the result puts its keys back. */
export function drawHotkeyPicker(panel: ReturnType<typeof dialog>, { owner, current, turns, assign }: PickerOptions): () => void {
  const { el } = panel;
  let group = lastGroup();
  const tabs = panel.el.appendChild(document.createElement('div'));
  tabs.className = 'gp-tabs';
  tabs.setAttribute('role', 'tablist');
  const tabButtons = groups.map(({ id, label }) => {
    const button = tabs.appendChild(document.createElement('button'));
    button.type = 'button';
    button.setAttribute('role', 'tab');
    button.textContent = label;
    button.addEventListener('click', () => show(id));
    return button;
  });
  let list = panel.list('pad-choices');

  function choice(title: string, detail: string, binding: string, click = () => assign(binding), icon?: HTMLElement): HTMLButtonElement {
    const button = panel.button('', click, list);
    button.classList.add('pad-choice');
    if (icon) button.append(icon);
    const text = button.appendChild(document.createElement('span'));
    text.append(title);
    if (detail) text.appendChild(document.createElement('small')).textContent = detail;
    button.setAttribute('aria-label', [title, detail].filter(Boolean).join(' · '));
    if (binding && binding === current) button.dataset.current = '';
    return button;
  }

  function spellChoice(spell: SpellDef): void {
    const { words, name, parameter } = spell;
    const icon = document.createElement('span');
    icon.className = 'pad-choice-icon';
    const url = spellIconUrl(spell) ?? paintedSpellUrl(spell);
    if (url) {
      const image = icon.appendChild(document.createElement('img'));
      image.src = url;
      image.alt = '';
    } else icon.textContent = '•';
    const missing = whyNot(words, null, owner?.level() ?? null);
    const detail = [words, missing ?? '', spell.mana ? spell.mana + ' mana' : ''].filter(Boolean).join(' · ');
    const button = choice(name, detail, words, () => {
      if (!parameter) { assign(words); return; }
      openNamePicker(spell, {
        people: owner?.people() ?? null,
        choose: chosen => assign(withName(words, chosen)),
        askEachTime: () => assign(askEachTime(words)),
      });
    }, icon);
    button.dataset.words = words;
    button.classList.toggle('low', missing !== null);
    if (parseHotkey(current).spell === spell) button.dataset.current = '';
  }

  function itemChoice(binding: string): void {
    const item = parseHotkey(binding).item!, icon = document.createElement('span');
    icon.className = 'pad-choice-icon';
    drawHotkeyItem(icon, item);
    choice(hotkeyName(binding), hotkeyItemUse(item), binding, undefined, icon);
  }

  function askVocation(): void {
    list.appendChild(document.createElement('p')).textContent = 'What is your vocation? The game shows only spells you can learn. You can change it here later.';
    for (const vocation of vocations) choice(vocationName(vocation), '', '', () => {
      saveVocation(owner!, vocation);
      const text = characterHotkeys.vocationChosen();
      if (text) showPopup(text, { ms: 8000 });
      draw();
    });
  }

  function customForm(): void {
    const mine = parseHotkey(current);
    const field = (label: string, value: string, maxLength: number): HTMLInputElement => {
      const wrap = list.appendChild(document.createElement('label'));
      wrap.append(label);
      const input = wrap.appendChild(document.createElement('input'));
      input.type = 'text';
      input.className = 'gp-field';
      input.maxLength = maxLength;
      input.value = value;
      input.setAttribute('aria-label', label);
      return input;
    };
    const said = field('Say this', mine.text ?? '', 255);
    const label = field('Short name on the button', mine.text !== undefined && mine.label !== mine.text ? mine.label : '', 12);
    const use = () => { if (said.value.trim()) assign(sayHotkey(label.value, said.value)); };
    const button = panel.button('Use this text', use, list);
    button.classList.add('pad-choice');
    said.dataset.padStart = '';
    said.dataset.padNext = 'Use this text';
    said.addEventListener('pad-next', use);
    for (const phrase of savedPhrases()) choice(phrase, 'My phrase', sayHotkey('', phrase));
  }

  function draw(focusTab = false): void {
    list.remove();
    list = panel.list('pad-choices');
    groups.forEach(({ id }, i) => tabButtons[i].setAttribute('aria-selected', String(id === group)));
    const vocation = loadVocation(owner);
    if (isSpells(group) && owner && vocations.length && !vocation) askVocation();
    else if (isSpells(group)) {
      const spells = SPELLS.filter(spell => spell.group === group && canLearn(spell, vocation)).sort((a, b) => (a.level ?? 0) - (b.level ?? 0));
      if (!spells.length) list.appendChild(document.createElement('p')).textContent = 'There are no spells like this for your vocation.';
      spells.forEach(spellChoice);
      if (vocation && !vocationTold(owner)) choice('Vocation: ' + vocationName(vocation), 'Change it', '', () => { list.replaceChildren(); askVocation(); list.querySelector('button')?.focus(); });
    } else if (group === 'items') {
      const items = itemHotkeys(current);
      list.appendChild(document.createElement('p')).textContent = items.length ? 'From your open bags. The game takes the next one by itself, also out of a closed bag.'
        : 'Nothing in your open bags can go on a hotkey. Open the bag with your potions or runes first.';
      items.forEach(itemChoice);
    } else if (group === 'actions') {
      if (turns) for (const turn of turnBindings) choice(turn.label, '', turn.id);
      for (const entry of namedActions) choice(entry.label, '', entry.id);
    } else customForm();
    if (focusTab) tabButtons[groups.findIndex(({ id }) => id === group)].focus();
    // The controller starts at a text field without giving it the focus, which would open the TV's own keyboard.
    else if (group === 'custom') { if (padUsed()) focusStart(el); }
    else (list.querySelector<HTMLElement>('[data-current]') ?? list.querySelector('button') ?? tabButtons[groups.findIndex(({ id }) => id === group)]).focus();
  }
  function show(next: Group, focusTab = false): void {
    group = next;
    try { localStorage.setItem(groupKey, group); } catch { /* Starts at the first group next time. */ }
    draw(focusTab);
  }
  function step(by: 1 | -1, focusTab = false): void {
    const at = groups.findIndex(({ id }) => id === group);
    show(groups[(at + by + groups.length) % groups.length].id, focusTab);
  }

  el.dataset.padInput = '';
  function input(event: Event): void {
    const { input } = (event as CustomEvent<PadInputDetail>).detail;
    const onTab = tabs.contains(document.activeElement);
    if (input === 'back') el.querySelector<HTMLButtonElement>('[data-pad-back]')?.click();
    else if (input === 'l1' || input === 'r1') step(input === 'l1' ? -1 : 1);
    else if (onTab && (input === 'left' || input === 'right')) step(input === 'left' ? -1 : 1, true);
    else return;
    event.preventDefault();
  }
  el.addEventListener('pad-input', input);
  panel.setHints([[['l1', 'r1'], 'Group'], [['cross'], 'Select'], [['circle'], 'Back']]);
  draw();
  return () => {
    delete el.dataset.padInput;
    el.removeEventListener('pad-input', input);
    tabs.remove();
  };
}
