/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, afterEach } from 'vitest';
import { createKeyboard } from '../lib/keyboard';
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

  it('reports movement changes immediately, including release and blur', () => {
    const edges: Array<Direction | null> = [];
    kb = createKeyboard({ onDirectionChange: () => edges.push(kb.heldDirection) });
    press('ArrowRight');
    press('ArrowRight'); // key repeat
    press('KeyD'); // another physical key for east
    release('ArrowRight');
    release('KeyD');
    press('ArrowUp');
    window.dispatchEvent(new Event('blur'));
    release('ArrowUp');
    expect(edges).toEqual([Direction.East, null, Direction.North, null]);
  });

  it('keeps movement keys in a focused chat input', () => {
    const edges: Array<Direction | null> = [];
    kb = createKeyboard({ onDirectionChange: () => edges.push(kb.heldDirection) });
    const input = document.body.appendChild(document.createElement('input'));
    try {
      input.focus();
      input.dispatchEvent(new KeyboardEvent('keydown', { code: 'ArrowRight', bubbles: true }));
      expect(edges).toEqual([]);
      expect(kb.heldDirection).toBeNull();
    } finally {
      input.remove();
    }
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
