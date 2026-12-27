import { afterEach, expect, it } from 'vitest';
import { closeLastPane, paneSlot, type PaneSlot } from '../lib/openPanes';

const slots: PaneSlot[] = [];
const closed: string[] = [];
const pane = (name: string): PaneSlot => { const slot = paneSlot(() => { closed.push(name); }); slots.push(slot); return slot; };

afterEach(() => { for (const slot of slots.splice(0)) slot.set(false); closed.length = 0; });

it('closes the pane opened last, one at a time, and says when none is left', () => {
  const bag = pane('bag'), chat = pane('chat'), skills = pane('skills');
  bag.set(true); chat.set(true); skills.set(true);
  expect([closeLastPane(), closeLastPane(), closeLastPane(), closeLastPane()]).toEqual([true, true, true, false]);
  expect(closed).toEqual(['skills', 'chat', 'bag']);
});

it('leaves out what its own button closed, and keeps the order when something open is drawn again', () => {
  const bag = pane('bag'), chat = pane('chat'), skills = pane('skills');
  bag.set(true); chat.set(true); skills.set(true);
  bag.set(true);
  skills.set(false);
  closeLastPane();
  expect(closed).toEqual(['chat']);
});
