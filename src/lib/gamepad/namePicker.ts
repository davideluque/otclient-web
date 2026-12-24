import type { SpellDef } from '../spells';
import { dialog } from './focus';
import type { People } from './hotkeyOwner';

export interface NameChoice {
  people: People | null;
  choose(name: string): void;
  /** Offered when the hotkey is set, not when it is used. */
  askEachTime?(): void;
}

/** Who or what a spell is for: a player from a list, a direction, or a typed name. */
export function openNamePicker(spell: SpellDef, { people, choose, askEachTime }: NameChoice) {
  const using = !askEachTime;
  const panel = dialog(using ? `${spell.name}: for whom?` : `${spell.name}: who is it for?`);
  panel.el.classList.add('pad-names');
  if (spell.parameter !== 'player name') {
    panel.heading.textContent = spell.name + (spell.parameter === 'creature name' ? ': which creature?' : ': which way?');
    panel.el.setAttribute('aria-label', panel.heading.textContent);
  }
  const pick = (name: string) => { if (name.trim()) { panel.close(); choose(name.trim()); } };
  const list = panel.list();
  const row = (title?: string): HTMLElement => {
    if (title) list.appendChild(document.createElement('h3')).textContent = title;
    const el = list.appendChild(document.createElement('div'));
    el.className = 'phrase-buttons';
    return el;
  };
  if (askEachTime) panel.button('Ask me each time', () => { panel.close(); askEachTime(); }, row());
  if (spell.parameter === 'up or down') {
    const way = row();
    panel.button('Up', () => pick('up'), way);
    panel.button('Down', () => pick('down'), way);
  } else {
    if (spell.parameter === 'player name' && people) {
      const seen = new Set<string>();
      const group = (title: string, names: readonly string[]) => {
        const fresh = names.filter(name => !seen.has(name));
        if (!fresh.length) return;
        const el = row(title);
        for (const name of fresh) { seen.add(name); panel.button(name, () => pick(name), el); }
      };
      group('Party', people.party);
      group('Nearby', people.nearby);
      group('VIP', people.vip.filter(vip => vip.online || !using).map(vip => vip.name));
    }
    const form = row('Another name');
    const field = form.appendChild(document.createElement('input'));
    field.type = 'text';
    field.className = 'gp-field';
    field.maxLength = 30;
    field.dataset.padNext = 'Use this name';
    field.setAttribute('aria-label', 'Name');
    field.addEventListener('pad-next', () => pick(field.value));
    field.addEventListener('keydown', event => { if (event.key === 'Enter') { event.preventDefault(); pick(field.value); } });
    panel.button('Use this name', () => pick(field.value), form);
  }
  panel.touchButton('Back', panel.close).dataset.padBack = '';
  list.querySelector('button')?.focus();
  return panel;
}
