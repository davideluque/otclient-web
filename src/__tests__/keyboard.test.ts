/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, afterEach, beforeEach } from 'vitest';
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

  describe('turning on the spot', () => {
    const send = (code: string, more: KeyboardEventInit = {}) => {
      const event = new KeyboardEvent('keydown', { code, cancelable: true, ...more });
      window.dispatchEvent(event);
      return event.defaultPrevented;
    };
    let turns: Direction[];
    beforeEach(() => {
      turns = [];
      kb = createKeyboard({ onTurn: d => turns.push(d) });
    });

    it('turns once per press with Ctrl or Cmd and an arrow, or Shift and W A S D, and walks nowhere', () => {
      for (const [code, held, dir] of [
        ['ArrowLeft', 'ctrlKey', Direction.West], ['ArrowUp', 'metaKey', Direction.North],
        ['KeyW', 'shiftKey', Direction.North], ['KeyA', 'shiftKey', Direction.West],
        ['KeyS', 'shiftKey', Direction.South], ['KeyD', 'shiftKey', Direction.East],
      ] as const) {
        turns.length = 0;
        expect(send(code, { [held]: true })).toBe(true);
        expect(send(code, { [held]: true, repeat: true })).toBe(true);
        expect(turns, code).toEqual([dir]);
        // Shift, Ctrl or Cmd came up first: the key that is still down does not walk.
        expect(send(code, { repeat: true })).toBe(true);
        expect(kb.heldDirection, code).toBeNull();
        release(code);
        expect(kb.takeTaps(), code).toEqual([]);
        press(code);
        expect(kb.heldDirection, code).toBe(dir);
        release(code);
        kb.takeTaps();
      }
    });

    it('walks again with the next press, also when macOS never told of the end of the one that turned', () => {
      send('ArrowUp', { metaKey: true });
      expect(turns).toEqual([Direction.North]);
      window.dispatchEvent(new KeyboardEvent('keyup', { code: 'MetaLeft', key: 'Meta' }));
      press('ArrowUp');
      expect(kb.heldDirection).toBe(Direction.North);
    });

    it('goes on walking with a held letter when Shift comes down for the second set of hotkeys', () => {
      press('KeyW');
      send('KeyW', { shiftKey: true, repeat: true });
      expect(turns).toEqual([]);
      expect(kb.heldDirection).toBe(Direction.North);
    });

    it('leaves Shift with an arrow, the numpad or a diagonal letter a walk', () => {
      for (const [code, dir] of [['ArrowLeft', Direction.West], ['Numpad4', Direction.West], ['KeyQ', Diagonal.NorthWest]] as const) {
        send(code, { shiftKey: true });
        expect(kb.heldDirection, code).toBe(dir);
        release(code);
      }
      expect(turns).toEqual([]);
    });

    it('does nothing with Ctrl and W A S D, so that nobody gets used to the way to Ctrl + W', () => {
      for (const code of ['KeyA', 'KeyS', 'KeyD']) {
        expect(send(code, { ctrlKey: true }), code).toBe(true); // Nor is the page saved or bookmarked.
        expect(kb.heldDirection, code).toBeNull();
      }
      expect(turns).toEqual([]);
      press('KeyW');
      send('KeyD', { ctrlKey: true });
      expect(kb.heldDirection).toBe(Direction.North);
    });

    it('leaves copying and the like to the browser, and does not walk when Ctrl or Cmd is let go first', () => {
      for (const code of ['KeyC', 'KeyZ', 'KeyE', 'KeyQ']) for (const held of ['ctrlKey', 'metaKey']) {
        expect(send(code, { [held]: true }), code).toBe(false);
        send(code, { repeat: true });
        expect(kb.heldDirection, code).toBeNull();
        release(code);
        expect(kb.takeTaps(), code).toEqual([]);
        press(code);
        expect(kb.heldDirection, code).not.toBeNull();
        release(code);
        kb.takeTaps();
      }
      send('KeyD', { ctrlKey: true });
      send('KeyD', { repeat: true });
      expect(kb.heldDirection).toBeNull();
    });

    it('ends a walk with Cmd and an arrow, also when nobody told of Cmd itself', () => {
      press('KeyW');
      send('ArrowLeft', { metaKey: true });
      expect(turns).toEqual([Direction.West]);
      expect(kb.heldDirection).toBeNull();
    });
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

  it('Q E Z C walk diagonally', () => {
    kb = createKeyboard();
    for (const [code, dir] of [['KeyQ', Diagonal.NorthWest], ['KeyE', Diagonal.NorthEast],
      ['KeyZ', Diagonal.SouthWest], ['KeyC', Diagonal.SouthEast]] as const) {
      press(code);
      expect(kb.heldDirection, code).toBe(dir);
      release(code);
      expect(kb.heldDirection, code).toBeNull();
    }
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

  describe('with Cmd, because macOS does not tell of a key that is let go while it is down (#1077)', () => {
    const send = (type: 'keydown' | 'keyup', code: string, more: KeyboardEventInit = {}) => {
      const event = new KeyboardEvent(type, { code, cancelable: true, ...more });
      window.dispatchEvent(event);
      return event;
    };
    const cmd = { metaKey: true };

    it('starts no walk, and does not leave the page', () => {
      kb = createKeyboard();
      send('keydown', 'MetaLeft', { key: 'Meta', ...cmd });
      for (const code of ['KeyA', 'ArrowLeft', 'Numpad7']) {
        expect(send('keydown', code, cmd).defaultPrevented, code).toBe(true);
        expect(send('keydown', code, { repeat: true, ...cmd }).defaultPrevented, code).toBe(true);
        expect(kb.heldDirection, code).toBeNull();
      }
      send('keyup', 'MetaLeft', { key: 'Meta' });
      expect(kb.heldDirection).toBeNull();
      expect(kb.takeTaps()).toEqual([]);
    });

    it('ends a walk as soon as it goes down, whatever the browser calls it and wherever the focus is', () => {
      kb = createKeyboard();
      const input = document.body.appendChild(document.createElement('input'));
      for (const names of [{ code: 'MetaLeft', key: 'Meta' }, { code: 'MetaRight', key: 'Meta' }, { code: 'OSLeft', key: 'OS' }, { code: '', key: 'Meta' }]) {
        press('KeyW');
        press('KeyD');
        expect(kb.heldDirection).toBe(Direction.East);
        input.dispatchEvent(new KeyboardEvent('keydown', { ...names, ...cmd, bubbles: true }));
        expect(kb.heldDirection, names.code).toBeNull();
        // The repeats of a key that is still down change nothing, and neither does its end or that of Cmd, if they come.
        send('keydown', 'KeyD', { repeat: true, ...cmd });
        release('KeyD');
        expect(kb.heldDirection, names.code).toBeNull();
      }
      input.remove();
    });

    it('ends a walk also when nobody told of Cmd itself', () => {
      kb = createKeyboard();
      press('KeyW');
      send('keydown', 'KeyS', cmd);
      expect(kb.heldDirection).toBeNull();
      press('KeyW');
      send('keyup', 'MetaLeft', { key: 'Meta' });
      expect(kb.heldDirection).toBeNull();
    });

    it('keeps the steps tapped before, and walks again after it', () => {
      kb = createKeyboard();
      press('ArrowRight');
      release('ArrowRight');
      send('keydown', 'MetaLeft', { key: 'Meta', ...cmd });
      send('keyup', 'MetaLeft', { key: 'Meta' });
      expect(kb.takeTaps()).toEqual([Direction.East]);
      press('KeyW');
      expect(kb.heldDirection).toBe(Direction.North);
    });
  });

  it('walks with Alt held as without, and with Ctrl on the arrows of the map viewer', () => {
    kb = createKeyboard();
    for (const [held, code] of [['altKey', 'KeyD'], ['ctrlKey', 'ArrowRight'], ['shiftKey', 'KeyD']]) {
      press('KeyW');
      window.dispatchEvent(new KeyboardEvent('keydown', { code, [held]: true }));
      expect(kb.heldDirection, held).toBe(Direction.East);
      release(code);
      release('KeyW');
      expect(kb.heldDirection, held).toBeNull();
    }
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

it('gives mapped combinations to shortcuts without a walk, turn, tap or stuck direction', () => {
  const turns: Direction[] = [];
  const keyboard = createKeyboard({
    onTurn: dir => turns.push(dir),
    hotkey: e => e.ctrlKey && e.code === 'KeyS' || e.altKey && e.code === 'KeyW',
  });
  const down = (code: string, init: KeyboardEventInit) => window.dispatchEvent(new KeyboardEvent('keydown', { code, ...init }));
  try {
    for (const [code, modifier] of [['KeyS','ctrlKey'],['KeyW','altKey']]) {
      down(code, { [modifier]:true });
      down(code, { repeat:true });
      expect(keyboard.heldDirection).toBeNull();
      release(code);
      expect(keyboard.takeTaps()).toEqual([]);
      press(code);
      expect(keyboard.heldDirection).not.toBeNull();
      down(code, { [modifier]:true, repeat:true });
      expect(keyboard.heldDirection).toBeNull();
      release(code);
      expect(keyboard.takeTaps()).toEqual([]);
    }
    down('KeyQ', {altKey:true});
    expect(keyboard.heldDirection).toBe(Diagonal.NorthWest);
    expect(turns).toEqual([]);
  } finally { keyboard.destroy(); }
});
