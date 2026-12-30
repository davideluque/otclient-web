import { settingsFrame } from '../settingsPane';
import { keepInView, onPadChange, padInput, showHints, watchFade, type PadInput, type PadInputDetail, type PanelButtonName } from '../ui/gamePanel';
import type { LootList } from './lootList';
import './page.css';

const choices = [['all', 'Everything'], ['except', 'All but my list'], ['only', 'Only my list']] as const;

export function openLootPage(loot: LootList | undefined, title: (id: number) => string, picture: (id: number) => HTMLCanvasElement | null,
  buttonName: () => PanelButtonName | null, closed: () => void) {
  if (!loot?.offered) return null;

  const previous = document.activeElement;
  const { el, panel, closeButton } = settingsFrame('What to loot', 'Close What to loot');
  el.classList.add('open', 'loot-page');
  const tabs = panel.appendChild(document.createElement('div'));
  tabs.className = 'gp-tabs settings-tabs';
  const buttons = choices.map(([choice, label]) => {
    const button = tabs.appendChild(document.createElement('button'));
    button.textContent = label;
    button.addEventListener('click', () => loot.choose(choice));
    return button;
  });
  const heading = panel.appendChild(document.createElement('div'));
  heading.className = 'settings-group first';
  const list = panel.appendChild(document.createElement('div'));
  list.className = 'gp-list settings-list';
  const hints = panel.appendChild(document.createElement('p'));
  hints.className = 'gp-hints';
  document.body.append(el);

  let at = -1;
  const rows: HTMLElement[] = [];
  const current = () => choices.findIndex(([choice]) => choice === loot.state.choice);
  function mark() {
    tabs.classList.toggle('selected', at < 0);
    list.querySelector('.selected')?.classList.remove('selected');
    rows[at]?.classList.add('selected');
    showHints(hints, padInput() ? buttonName() : null, [[['cross'], at < 0 ? 'Change' : 'Remove'], [['circle'], 'Back']]);
  }
  function select(index: number) {
    at = index;
    const row = rows[at];
    (row?.querySelector('button') ?? buttons[current()]).focus({ preventScroll: true });
    if (row) keepInView(list, row);
    mark();
  }
  const draw = () => {
    const { choice, never, only } = loot.state;
    const always = choice === 'only', items = always ? only : never;
    buttons.forEach((button, i) => button.setAttribute('aria-pressed', String(choices[i][0] === choice)));
    heading.hidden = choice === 'all';
    heading.textContent = always ? 'Always looted' : 'Never looted';
    list.replaceChildren();
    rows.length = 0;
    if (heading.hidden || !items.length) {
      const empty = list.appendChild(document.createElement('div'));
      empty.className = 'gp-empty';
      empty.textContent = heading.hidden ? 'The loot button takes everything from the bodies around you.'
        : "Open an item's menu and choose " + (always ? 'Always loot this.' : 'Never loot this.');
      return select(-1);
    }
    for (const id of items) {
      const row = list.appendChild(document.createElement('div'));
      rows.push(row);
      row.className = 'gp-row settings-row';
      const icon = row.appendChild(document.createElement('span'));
      icon.className = 'gp-item';
      const thumb = picture(id);
      if (thumb) icon.append(thumb);
      const label = row.appendChild(document.createElement('span'));
      label.className = 'gp-label';
      label.textContent = title(id);
      const remove = row.appendChild(document.createElement('button'));
      remove.className = 'gp-button';
      remove.textContent = '×';
      remove.setAttribute('aria-label', 'Remove ' + label.textContent);
      remove.addEventListener('click', () => loot.toggle(id));
    }
    select(Math.min(at, items.length - 1));
  };
  function navigate(input: PadInput, repeat: boolean) {
    if (input === 'back') return close();
    if (input === 'up' || input === 'down') {
      const next = at + (input === 'up' ? -1 : 1);
      if (next === -1 || rows[next]) select(next);
    } else if (input === 'activate' && at >= 0) {
      if (!repeat) rows[at].querySelector('button')?.click();
    } else if (at < 0 && (input === 'left' || input === 'right' || input === 'activate' || input === 'l2' || input === 'r2')) {
      const next = current() + (input === 'left' || input === 'l2' ? -1 : 1);
      if (!repeat || input !== 'activate' && choices[next]) buttons[(next + choices.length) % choices.length].click();
    }
  }
  el.addEventListener('pad-input', event => {
    const { input, repeat } = (event as CustomEvent<PadInputDetail>).detail;
    event.preventDefault();
    navigate(input, repeat);
  });
  const keys: Record<string, PadInput> = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right', Escape: 'back' };
  el.addEventListener('keydown', event => {
    event.stopPropagation();
    if (!event.defaultPrevented && keys[event.key]) {
      event.preventDefault();
      navigate(keys[event.key], event.repeat);
    }
  });
  el.addEventListener('focusin', event => {
    const row = (event.target as HTMLElement).closest<HTMLElement>('.gp-row');
    at = row ? rows.indexOf(row) : -1;
    mark();
  });
  el.addEventListener('click', event => { if (event.target === el) close(); });
  closeButton.addEventListener('click', close);
  const stop = loot.subscribe(draw), stopFade = watchFade(list), stopPad = onPadChange(mark);
  function close() {
    stop();
    stopFade();
    stopPad();
    el.remove();
    if (previous instanceof HTMLElement && previous.isConnected) previous.focus({ preventScroll: true });
    closed();
  }
  draw();
  return close;
}
