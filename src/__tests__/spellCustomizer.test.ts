// @vitest-environment happy-dom
import { expect, it, vi } from 'vitest';
import { createSpellCustomizer } from '../lib/spellCustomizer';

it('explains a saved argument spell and lets the player replace it', () => {
  const onChange = vi.fn();
  const pane = createSpellCustomizer({ initial: ['exura sio', 'utevo lux', 'exori'], onChange });
  pane.open();
  const slot = pane.el.querySelector<HTMLButtonElement>('.slot')!;
  expect(slot.textContent).toContain('player name');
  slot.click();
  const choices = Array.from(pane.el.querySelectorAll<HTMLButtonElement>('.pick'));
  const friend = choices.find(el => el.textContent?.includes('Heal Friend'))!;
  expect(friend.disabled).toBe(true);
  friend.click();
  expect(onChange).not.toHaveBeenCalled();
  choices.find(el => el.querySelector('.words')?.textContent === 'exura')!.click();
  expect(onChange).toHaveBeenCalledWith(['exura', 'utevo lux', 'exori']);
  pane.destroy();
});
