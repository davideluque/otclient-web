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

  it('hands over keys pressed and released between two looks, in order and once', () => {
    kb = createKeyboard();
    press('ArrowRight');
    release('ArrowRight');
    expect(kb.heldDirection).toBeNull();
    press('ArrowUp');
    release('ArrowUp');
    expect(kb.takeTaps()).toEqual([Direction.East, Direction.North]);
    expect(kb.takeTaps()).toEqual([]);
  });

  it('tells a tap before a press from a direction rolled through', () => {
    kb = createKeyboard();
    press('ArrowRight');
    release('ArrowRight');
    press('ArrowRight');
    expect(kb.heldDirection).toBe(Direction.East);
    expect(kb.takeTaps()).toEqual([Direction.East]);
    release('ArrowRight');

    press('ArrowRight');
    press('ArrowUp');
    release('ArrowRight');
    expect(kb.takeTaps()).toEqual([]);
    release('ArrowUp');

    press('Numpad9');
    press('ArrowUp');
    release('Numpad9');
    expect(kb.takeTaps()).toEqual([Diagonal.NorthEast]);
  });

  it('keeps only a few taps nobody asks for', () => {
    kb = createKeyboard();
    for (let i = 0; i < 100; i++) {
      press('ArrowRight');
      release('ArrowRight');
    }
    expect(kb.takeTaps()).toHaveLength(4);
  });

  it('does not repeat a press that was already seen while held', () => {
    kb = createKeyboard();
    press('ArrowRight');
    expect(kb.takeTaps()).toEqual([]);
    release('ArrowRight');
    expect(kb.takeTaps()).toEqual([]);
  });

  it('forgets an unseen tap when the window loses focus or the key becomes a turn', () => {
    kb = createKeyboard({ onTurn: () => {} });
    press('ArrowRight');
    release('ArrowRight');
    window.dispatchEvent(new Event('blur'));
    expect(kb.takeTaps()).toEqual([]);
    press('ArrowRight');
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'ArrowRight', ctrlKey: true, repeat: true }));
    expect(kb.takeTaps()).toEqual([]);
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

  it('leaves Ctrl, Cmd and Alt to the browser, without leaving the page, and still walks with Shift', () => {
    kb = createKeyboard();
    for (const held of ['ctrlKey', 'metaKey', 'altKey']) {
      for (const code of ['KeyA', 'Numpad4', ...held === 'ctrlKey' ? [] : ['ArrowLeft']]) {
        const event = new KeyboardEvent('keydown', { code, [held]: true, cancelable: true });
        window.dispatchEvent(event);
        expect(kb.heldDirection, held + ' ' + code).toBeNull();
        expect(event.defaultPrevented).toBe(true);
      }
    }
    release('KeyA');
    expect(kb.takeTaps()).toEqual([]);
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyA', shiftKey: true }));
    expect(kb.heldDirection).toBe(Direction.West);
  });

  it('stops when Cmd is let go, because macOS does not tell of a key released before', () => {
    kb = createKeyboard();
    press('KeyW');
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'MetaLeft', key: 'Meta', metaKey: true }));
    expect(kb.heldDirection).toBe(Direction.North);
    window.dispatchEvent(new KeyboardEvent('keyup', { code: 'MetaLeft', key: 'Meta' }));
    expect(kb.heldDirection).toBeNull();
    expect(kb.takeTaps()).toEqual([]);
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
