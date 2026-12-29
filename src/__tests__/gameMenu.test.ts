// @vitest-environment happy-dom
import { afterEach, expect, it } from 'vitest';
import { createGameMenu } from '../lib/gameMenu';

afterEach(() => { document.body.replaceChildren(); document.documentElement.className = ''; });

const item = (label: string, group: string, visible?: () => boolean) => ({label, group, visible, onSelect: () => {}});
const entries = (el: HTMLElement) => Array.from(el.querySelectorAll<HTMLButtonElement>('.game-menu-list button')).filter(b => !b.hidden);

it('shows names only, with a line where a new group begins, also when its first entry is hidden', () => {
  let pad = false;
  const menu = createGameMenu([item('Skills','a'), item('Focus next pane','b',() => pad), item('Battle','b'), item('Log out','c')]);
  const groups = () => entries(menu.el).filter(b => b.classList.contains('starts-group')).map(b => b.textContent);
  menu.open();
  expect(entries(menu.el).map(b => b.textContent)).toEqual(['Skills','Battle','Log out']);
  expect(groups()).toEqual(['Battle','Log out']);
  pad = true;
  menu.open();
  expect(groups()).toEqual(['Focus next pane','Log out']);
  menu.destroy();
});

it('selects the first entry for a controller and names its buttons once', () => {
  document.documentElement.className = 'pad-input';
  const menu = createGameMenu([item('Hotkeys','a',() => false), item('Skills','a')], document.body, () => button => button.toUpperCase());
  menu.open();
  expect(document.activeElement?.textContent).toBe('Skills');
  expect(menu.el.querySelector('.gp-hints')?.textContent).toBe('CIRCLEBackCROSSSelect');
  menu.destroy();
});

it('leaves the focus alone when a finger or mouse opens it', () => {
  const menu = createGameMenu([item('Skills','a')]);
  menu.open();
  expect(document.activeElement).toBe(document.body);
  menu.destroy();
});

it('follows a change of input while it is open and keeps a visible entry selected', async () => {
  const html = document.documentElement;
  const pad = () => html.classList.contains('pad-input');
  html.className = 'pad-input';
  const menu = createGameMenu([item('Skills','a'), item('Close containers','b',pad), item('Hotkeys','b',() => !pad())],
    document.body, () => button => button.toUpperCase());
  menu.open();
  entries(menu.el)[1].focus();
  // The entries stay where they are under a pressed mouse button, until the menu opens again.
  html.className = '';
  await new Promise(done => setTimeout(done));
  expect(entries(menu.el).map(b => b.textContent)).toEqual(['Skills','Close containers']);
  menu.close(); menu.open();
  expect(entries(menu.el).map(b => b.textContent)).toEqual(['Skills','Hotkeys']);
  entries(menu.el)[1].focus();
  // At once: the press that switches back already moves the selection.
  html.className = 'pad-input';
  document.dispatchEvent(new Event('pad-input-changed'));
  expect(document.activeElement?.textContent).toBe('Skills');
  expect(entries(menu.el).map(b => b.textContent)).toEqual(['Skills','Close containers']);
  menu.destroy();
});

it('closes when Back in its line of hints is clicked', () => {
  document.documentElement.className = 'pad-input';
  const menu = createGameMenu([item('Skills','a')], document.body, () => button => button.toUpperCase());
  menu.open();
  menu.el.querySelector<HTMLElement>('.gp-hints span:last-child')!.click();
  expect(menu.el.querySelector('.game-menu-pane')!.classList.contains('open')).toBe(false);
  menu.destroy();
});

it('opens the selected entry when Select is clicked, and selects one first if none is', () => {
  document.documentElement.className = 'pad-input';
  let opened = 0;
  const menu = createGameMenu([{...item('Skills','a'), onSelect: () => { opened++; }}], document.body, () => button => button.toUpperCase());
  menu.open();
  const select = () => Array.from(menu.el.querySelectorAll<HTMLElement>('.gp-hints span')).find(el => el.textContent === 'Select')!.click();
  (document.activeElement as HTMLElement).blur(); // The remote's pointer pressed the title.
  select();
  expect(document.activeElement?.textContent).toBe('Skills');
  expect(opened).toBe(0);
  select();
  expect(opened).toBe(1);
  menu.destroy();
});

it('shows the entries behind an entry in its place, and goes back to it', () => {
  document.documentElement.className = 'pad-input';
  let worn = 0;
  const menu = createGameMenu([item('Map','a'), {label:'Character', group:'a', items:[{label:'Outfit', onSelect: () => { worn++; }}, {label:'Skills', on: () => true}]}]);
  const names = () => entries(menu.el).map(b => b.textContent);
  const pick = (label: string) => entries(menu.el).find(b => b.textContent === label)!.click();
  menu.open();
  pick('Character');
  expect(names()).toEqual(['Outfit','Skills']);
  expect(menu.el.querySelector('.gp-title')?.textContent).toBe('Character');
  expect(entries(menu.el)[1].getAttribute('aria-pressed')).toBe('true');
  menu.el.querySelector<HTMLElement>('[data-pad-back]')!.click();
  expect(names()).toEqual(['Map','Character']);
  expect(document.activeElement?.textContent).toBe('Character');
  expect(menu.el.querySelector('[data-pad-back]')).toBeNull();
  pick('Character'); pick('Outfit');
  expect(worn).toBe(1);
  expect(menu.el.querySelector('.game-menu-pane.open')).toBeNull();
  menu.open(); // Always at the beginning.
  expect(names()).toEqual(['Map','Character']);
  menu.destroy();
});

it('gives an entry a view of its own: something above it, parts with a heading, and one of several to choose without closing', () => {
  document.documentElement.className = 'pad-input';
  let style = 2, drawn = 0;
  const choice = (label: string, value: number, heading?: string) => ({label, hint: label + ' explained.', picture: '<svg></svg>', heading,
    chosen: () => style === value, onSelect: () => { style = value; }});
  const card = () => { drawn++; return Object.assign(document.createElement('div'), {className: 'card'}); };
  const menu = createGameMenu([item('Map','a'), {label:'Character', top: card, items:[item('Outfit','a'), choice('Full attack',1,'How you fight'), choice('Balanced',2)]}]);
  const pane = menu.el.querySelector('.game-menu-pane')!, find = (label: string) => entries(menu.el).find(b => b.textContent!.startsWith(label))!;
  const checked = () => entries(menu.el).map(b => b.getAttribute('aria-checked'));
  menu.open();
  find('Character').click();
  expect([...pane.querySelectorAll('.part')].map(part => part.children.length)).toEqual([2, 3]);
  expect(pane.querySelector('.part')!.firstElementChild!.className).toBe('card');
  expect(pane.querySelector('[role=radiogroup]')!.getAttribute('aria-label')).toBe('How you fight');
  expect(document.activeElement).toBe(find('Outfit'));
  expect(checked()).toEqual([null, 'false', 'true']);
  find('Full attack').focus();
  find('Full attack').click();
  expect(checked()).toEqual([null, 'true', 'false']);
  expect(document.activeElement).toBe(find('Full attack'));
  expect(pane.classList.contains('open')).toBe(true);
  menu.el.querySelector<HTMLElement>('[data-pad-back]')!.click();
  expect(document.activeElement).toBe(find('Character'));
  expect([pane.classList.contains('view'), pane.querySelector('.part'), drawn]).toEqual([false, null, 1]);
  menu.destroy();
});
