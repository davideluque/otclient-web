// @vitest-environment happy-dom
import { afterEach, expect, it } from 'vitest';
import { createGameMenu, type ExplainedMenuItem } from '../lib/gameMenu';

afterEach(() => document.body.replaceChildren());

it('requires every entry the game shows to explain itself or be marked obvious', () => {
  const menu: ExplainedMenuItem[] = [
    {label:'VIP',hint:'Your friends list.',onSelect:()=>{}},
    {label:'Chat',obvious:true,onSelect:()=>{}},
    // @ts-expect-error an entry with no hint and no obvious mark is refused by tsc
    {label:'Mystery',onSelect:()=>{}},
  ];
  expect(menu).toHaveLength(3);
});

it('shows menu hints under the label while the entry keeps its name', () => {
  const menu = createGameMenu([{label:'VIP',hint:'Your friends list: see who is online.',onSelect:()=>{}},{label:'Chat',onSelect:()=>{}}]);
  const [vip, chat] = Array.from(menu.el.querySelectorAll<HTMLButtonElement>('.game-menu-pane button'));
  expect(vip.getAttribute('aria-label')).toBe('VIP');
  expect(vip.querySelector('.game-menu-hint')?.textContent).toBe('Your friends list: see who is online.');
  expect(chat.querySelector('.game-menu-hint')).toBeNull();
  expect(chat.textContent).toBe('Chat');
});
