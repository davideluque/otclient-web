// @vitest-environment happy-dom

import { afterEach, describe, expect, it, vi } from 'vitest';
import { createGameMessageOverlay } from '../lib/jamera/gameMessageOverlay';

afterEach(() => {
  vi.useRealTimers();
  document.body.replaceChildren();
});

describe('game message overlay', () => {
  it('keeps sign text larger and on screen for long enough to read it', () => {
    vi.useFakeTimers();
    const overlay = createGameMessageOverlay();
    const text = 'You see a sign.\nYou read: ' + 'North to Thais, south to the harbour. '.repeat(6);
    overlay.show('infoDescription', text);
    const message = overlay.el.querySelector('.message')!;
    expect(message.classList.contains('reading')).toBe(true);
    vi.advanceTimersByTime(5000);
    expect(overlay.el.textContent).toContain('You read:');
    vi.advanceTimersByTime(20000);
    expect(overlay.el.textContent).toBe('');
    overlay.show('infoDescription', 'You see a sign.\nNothing is written on it.');
    expect(overlay.el.querySelector('.message')!.classList.contains('reading')).toBe(false);
    overlay.destroy();
  });

  it('shows one line, replaced by the next and gone after two seconds', () => {
    vi.useFakeTimers();
    const overlay = createGameMessageOverlay();
    overlay.show('statusSmall', 'You are exhausted.');
    vi.advanceTimersByTime(1500);
    overlay.show('statusSmall', 'There is no way.');
    expect(overlay.el.querySelectorAll('.message')).toHaveLength(1);
    expect(overlay.el.textContent).toBe('There is no way.');
    vi.advanceTimersByTime(1500);
    expect(overlay.el.textContent).toBe('There is no way.');
    vi.advanceTimersByTime(600);
    expect(overlay.el.textContent).toBe('');
    overlay.destroy();
  });

  it('shows important messages one after the other, and a refusal pushes none away', () => {
    vi.useFakeTimers();
    const overlay = createGameMessageOverlay();
    overlay.show('eventAdvance', 'You advanced to level 9.');
    overlay.show('eventAdvance', 'You advanced to sword fighting level 20.');
    overlay.show('statusSmall', 'You are exhausted.', true);
    vi.advanceTimersByTime(3400);
    expect(overlay.el.textContent).toBe('You advanced to level 9.');
    vi.advanceTimersByTime(200);
    expect(overlay.el.textContent).toBe('You advanced to sword fighting level 20.');
    vi.advanceTimersByTime(4000);
    expect(overlay.el.textContent).toBe('');
    overlay.show('statusSmall', 'You are exhausted.');
    expect(overlay.el.textContent).toBe('You are exhausted.');
    overlay.show('warning', 'Server is saving.'); // Does not wait for a refusal.
    expect(overlay.el.textContent).toBe('Server is saving.');
    overlay.destroy();
  });

  it('shows a refusal again at once after the news, and the game\'s own notes later instead of never', () => {
    vi.useFakeTimers();
    const overlay = createGameMessageOverlay();
    overlay.show('warning', 'Server is saving.');
    for (let i = 0; i < 4; i++) { vi.advanceTimersByTime(1000); overlay.show('statusSmall', 'There is no way.', true); }
    expect(overlay.el.textContent).toBe('There is no way.');
    overlay.show('warning', 'Server is closing.');
    overlay.show('consoleOrange', 'Full screen was refused by the browser.');
    vi.advanceTimersByTime(3600);
    expect(overlay.el.textContent).toBe('Full screen was refused by the browser.');
    overlay.destroy();
  });

  it('keeps only the newest of a flood', () => {
    vi.useFakeTimers();
    const overlay = createGameMessageOverlay();
    const seen = new Set<string>();
    for (let i = 0; i < 10; i++) overlay.show('eventAdvance', `News ${i}`);
    for (let i = 0; i < 60; i++) { if (overlay.el.textContent) seen.add(overlay.el.textContent); vi.advanceTimersByTime(500); }
    expect([...seen]).toEqual(['News 0', 'News 7', 'News 8', 'News 9']);
    overlay.destroy();
  });

  it('combines repeats: walking into a wall does not keep the line on screen', () => {
    vi.useFakeTimers();
    const overlay = createGameMessageOverlay();
    const wall = () => overlay.show('statusSmall', 'There is not enough room.');
    wall();
    const line = overlay.el.firstElementChild;
    for (let i = 0; i < 3; i++) { vi.advanceTimersByTime(500); wall(); }
    expect(overlay.el.firstElementChild).toBe(line);
    for (let i = 0; i < 6; i++) { vi.advanceTimersByTime(500); wall(); }
    expect(overlay.el.childElementCount).toBe(0);
    // Quiet for two seconds: the next one is news again.
    vi.advanceTimersByTime(2100);
    wall();
    expect(overlay.el.childElementCount).toBe(1);
    overlay.destroy();
  });

  it('stands above chat lines it would cover, and stays low beside them', () => {
    const overlay = createGameMessageOverlay();
    const chat = document.body.appendChild(document.createElement('div'));
    chat.className = 'chat-glance-stack';
    chat.textContent = 'Hello';
    // happy-dom lays the notice out as an empty box at the origin.
    chat.getBoundingClientRect = () => ({ left: -10, right: 10, top: -10, bottom: 10 }) as DOMRect;
    overlay.show('statusSmall', 'You are exhausted.');
    expect(overlay.el.style.bottom).toBe(`${innerHeight + 18}px`);
    chat.getBoundingClientRect = () => ({ left: 20, right: 30, top: -10, bottom: 10 }) as DOMRect;
    overlay.show('statusSmall', 'There is no way.');
    expect(overlay.el.style.bottom).toBe('');
    overlay.destroy();
  });

  it('shows the game\'s own longer notes in full', () => {
    const overlay = createGameMessageOverlay();
    overlay.show('consoleOrange', 'Full screen was refused by the browser. Press F11 or use the menu of the browser.');
    expect(overlay.el.querySelector('.long')).not.toBeNull();
    overlay.show('statusSmall', 'There is no way.');
    expect(overlay.el.querySelector('.long')).toBeNull();
    overlay.destroy();
  });

  it('stands above the Talk panel while that is open', () => {
    const overlay = createGameMessageOverlay();
    const talk = document.body.appendChild(document.createElement('section'));
    talk.className = 'npc-talk';
    talk.getBoundingClientRect = () => ({ top: innerHeight - 300, height: 280 }) as DOMRect;
    overlay.show('statusSmall', 'You are exhausted.');
    expect(overlay.el.style.bottom).toBe('308px');
    talk.remove();
    overlay.show('statusSmall', 'There is no way.');
    expect(overlay.el.style.bottom).toBe('');
    overlay.destroy();
  });
});
