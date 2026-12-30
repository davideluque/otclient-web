// @vitest-environment happy-dom

import { afterEach, describe, expect, it, vi } from 'vitest';
import { leaveDeadGame, showDeathDialog, type DeathDialogHandle } from '../lib/deathDialog';

let handle: DeathDialogHandle | null = null;

function show(onOk: () => void = () => {}, onCancel: () => void = () => {}): DeathDialogHandle {
  handle = showDeathDialog({ onOk, onCancel });
  return handle;
}
const button = (label: string) => [...document.querySelectorAll<HTMLButtonElement>('.death-dialog button')].find(b => b.textContent === label)!;
const click = (label: string, detail = 1) => button(label).dispatchEvent(new MouseEvent('click', { detail }));

afterEach(() => {
  // destroy() clears the module-level guard so the next test can show
  // a fresh dialog; safe to call after Continue already removed it.
  handle?.destroy();
  handle = null;
  document.body.replaceChildren();
});

describe('showDeathDialog', () => {
  it('says what the original says, with Ok first and chosen', () => {
    show();
    const dialog = document.querySelector('.death-dialog')!;
    expect(dialog.querySelector('h2')!.textContent).toBe('You are dead');
    expect(dialog.textContent).toContain('Alas! Brave adventurer, you have met a sad fate.');
    expect([...dialog.querySelectorAll('button')].map(b => b.textContent)).toEqual(['Ok', 'Cancel']);
    expect(document.activeElement).toBe(button('Ok'));
  });

  it.each([['Ok', 0], ['Cancel', 1]] as const)('%s goes its own way and removes the dialog', (label, way) => {
    const ways = [vi.fn(), vi.fn()];
    show(ways[0], ways[1]);
    click(label);
    expect(ways.map(fn => fn.mock.calls.length)).toEqual(way === 0 ? [1, 0] : [0, 1]);
    expect(document.querySelector('.death-dialog')).toBeNull();
  });

  it('takes Escape for Cancel, and no key or button in the first second: it was meant for the fight', () => {
    const now = vi.spyOn(performance, 'now').mockReturnValue(5000);
    const onOk = vi.fn(), onCancel = vi.fn();
    show(onOk, onCancel);
    const escape = () => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    now.mockReturnValue(5900);
    click('Ok', 0);
    escape();
    expect([onOk, onCancel].map(fn => fn.mock.calls.length)).toEqual([0, 0]);
    now.mockReturnValue(6100);
    escape();
    expect([onOk, onCancel].map(fn => fn.mock.calls.length)).toEqual([0, 1]);
    expect(document.querySelector('.death-dialog')).toBeNull();
    now.mockRestore();
  });

  it('is idempotent — a second show while open does not stack a second dialog', () => {
    const first = show();
    const second = showDeathDialog({ onOk() {}, onCancel() {} });

    expect(second).toBe(first);
    expect(document.querySelectorAll('.death-dialog')).toHaveLength(1);
  });

  it('destroy removes the dialog without going either way, and a new one can show after', () => {
    const way = vi.fn();
    show(way, way).destroy();

    expect(way).not.toHaveBeenCalled();
    expect(document.querySelector('.death-dialog')).toBeNull();

    show();
    expect(document.querySelectorAll('.death-dialog')).toHaveLength(1);
  });
});

describe('Cancel after a death', () => {
  const clientIn = (state: ReturnType<Parameters<typeof leaveDeadGame>[0]['getState']>) => ({ getState: () => state, disconnect: vi.fn() });

  it('ends a game the server has not closed yet', () => {
    const client = clientIn('in_game');
    leaveDeadGame(client);
    expect(client.disconnect).toHaveBeenCalledOnce();
  });

  it('keeps the characters that already wait behind the dialog', () => {
    for (const state of ['character_list', 'disconnected'] as const) {
      const client = clientIn(state);
      leaveDeadGame(client);
      expect(client.disconnect).not.toHaveBeenCalled();
    }
  });
});
