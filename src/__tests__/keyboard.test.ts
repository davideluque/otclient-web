/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, afterEach } from 'vitest';
import { createKeyboard, Diagonal } from '../lib/keyboard';
import { Direction } from '../lib/player';
import type { KeyboardHandle } from '../lib/keyboard';

function press(code: string) {
  window.dispatchEvent(new KeyboardEvent('keydown', { code }));
}
function release(code: string) {
  window.dispatchEvent(new KeyboardEvent('keyup', { code }));
}

describe('createKeyboard', () => {
  let kb: KeyboardHandle;

  afterEach(() => kb?.destroy());

  it('turns once per Ctrl-arrow press without holding a walk', () => {
    const turns: Direction[] = [];
    kb = createKeyboard({onTurn: d => turns.push(d)});
    for (const repeat of [false,true]) {
      window.dispatchEvent(new KeyboardEvent('keydown',{code:'ArrowLeft',ctrlKey:true,repeat}));
    }
    expect(turns).toEqual([Direction.West]);
    expect(kb.heldDirection).toBeNull();
  });

  it('arrow keys set heldDirection', () => {
    kb = createKeyboard();
    press('ArrowUp');
    expect(kb.heldDirection).toBe(Direction.North);
    release('ArrowUp');
    expect(kb.heldDirection).toBeNull();
  });

  it('hands over a key pressed and released between two looks, once', () => {
    kb = createKeyboard();
    press('ArrowRight');
    release('ArrowRight');
    expect(kb.heldDirection).toBeNull();
    expect(kb.takeTap()).toBe(Direction.East);
    expect(kb.takeTap()).toBeNull();
  });

  it('does not repeat a press that was already seen while held', () => {
    kb = createKeyboard();
    press('ArrowRight');
    expect(kb.takeTap()).toBeNull();
    release('ArrowRight');
    expect(kb.takeTap()).toBeNull();
  });

  it('forgets an unseen tap when the window loses focus or the key becomes a turn', () => {
    kb = createKeyboard({ onTurn: () => {} });
    press('ArrowRight');
    release('ArrowRight');
    window.dispatchEvent(new Event('blur'));
    expect(kb.takeTap()).toBeNull();
    press('ArrowRight');
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'ArrowRight', ctrlKey: true, repeat: true }));
    expect(kb.takeTap()).toBeNull();
  });

  it('numpad corners walk diagonally, by physical key whatever Num Lock says', () => {
    kb = createKeyboard();
    const corners: Array<[string, number]> = [
      ['Numpad9', Diagonal.NorthEast], ['Numpad3', Diagonal.SouthEast],
      ['Numpad1', Diagonal.SouthWest], ['Numpad7', Diagonal.NorthWest],
    ];
    for (const [code, dir] of corners) {
      press(code);
      expect(kb.heldDirection).toBe(dir);
      release(code);
      expect(kb.heldDirection).toBeNull();
    }
    // Num Lock off: the key reads Home, the code is still the numpad key.
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Numpad7', key: 'Home' }));
    expect(kb.heldDirection).toBe(Diagonal.NorthWest);
    release('Numpad7');
  });

  it('numpad 8/6/2/4 walk straight and the stand-alone Home key stays free', () => {
    kb = createKeyboard();
    press('Numpad8');
    expect(kb.heldDirection).toBe(Direction.North);
    release('Numpad8');
    press('Home');
    expect(kb.heldDirection).toBeNull();
    release('Home');
  });

  it('WASD keys set heldDirection (physical key position)', () => {
    kb = createKeyboard();
    press('KeyA');
    expect(kb.heldDirection).toBe(Direction.West);
    release('KeyA');
    press('KeyD');
    expect(kb.heldDirection).toBe(Direction.East);
    release('KeyD');
  });

  it('last-pressed wins when multiple held', () => {
    kb = createKeyboard();
    press('ArrowUp');
    press('ArrowRight');
    expect(kb.heldDirection).toBe(Direction.East);
    release('ArrowRight');
    expect(kb.heldDirection).toBe(Direction.North);
    release('ArrowUp');
    expect(kb.heldDirection).toBeNull();
  });

  it('fires onToggle for toggle bindings', () => {
    const toggles: string[] = [];
    kb = createKeyboard({ onToggle: (id) => toggles.push(id) });
    press('KeyN');
    expect(toggles).toEqual(['night']);
  });

  it('ignores toggle on key repeat', () => {
    const toggles: string[] = [];
    kb = createKeyboard({ onToggle: (id) => toggles.push(id) });
    press('KeyN');
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyN', repeat: true }));
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyN', repeat: true }));
    expect(toggles).toEqual(['night']);
  });

  it('clears direction on blur', () => {
    kb = createKeyboard();
    press('KeyW');
    expect(kb.heldDirection).toBe(Direction.North);
    window.dispatchEvent(new Event('blur'));
    expect(kb.heldDirection).toBeNull();
  });

  it('supports custom bindings', () => {
    kb = createKeyboard({
      bindings: { KeyZ: { type: 'move', dir: Direction.South } },
    });
    press('KeyZ');
    expect(kb.heldDirection).toBe(Direction.South);
    release('KeyZ');
  });

  it('ignores unmapped keys', () => {
    kb = createKeyboard();
    press('KeyX');
    expect(kb.heldDirection).toBeNull();
  });
});
