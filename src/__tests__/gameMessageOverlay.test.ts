// @vitest-environment happy-dom

import { afterEach, describe, expect, it, vi } from 'vitest';
import { createGameMessageOverlay } from '../lib/jamera/gameMessageOverlay';

afterEach(() => {
  vi.useRealTimers();
  document.body.replaceChildren();
});

describe('game message overlay', () => {
  it('shows what you look at or read in the middle, long enough to read it, beside the line at the bottom (#952)', () => {
    vi.useFakeTimers();
    const overlay = createGameMessageOverlay();
    const text = 'You see a sign.\nYou read: ' + 'North to the harbour, south to the hills. '.repeat(6);
    overlay.show('infoDescription', text);
    expect([overlay.look.textContent, overlay.el.textContent]).toEqual([text, '']);
    overlay.show('statusSmall', 'You are exhausted.', true);
    expect([overlay.look.textContent, overlay.el.textContent]).toEqual([text, 'You are exhausted.']);
    vi.advanceTimersByTime(15000);
    expect(overlay.look.textContent).toBe(text);
    vi.advanceTimersByTime(6000);
    expect(overlay.look.textContent).toBe('');
    overlay.destroy();
    expect(document.body.childElementCount).toBe(0);
  });

  it('puts the next look in the place of the last one, and the same one starts again', () => {
    vi.useFakeTimers();
    const overlay = createGameMessageOverlay();
    overlay.show('infoDescription', 'You see a rat.');
    overlay.show('infoDescription', 'You see a sword.');
    expect([overlay.look.textContent, overlay.look.childElementCount]).toEqual(['You see a sword.', 1]);
    vi.advanceTimersByTime(4000);
    overlay.show('infoDescription', 'You see a sword.');
    vi.advanceTimersByTime(4000);
    expect(overlay.look.textContent).toBe('You see a sword.');
    vi.advanceTimersByTime(1000);
    expect(overlay.look.textContent).toBe('');
    overlay.destroy();
  });

  it('makes the letters of a long book smaller until it fits, and no smaller than that', () => {
    const overlay = createGameMessageOverlay();
    const letters = () => Number((overlay.look.firstElementChild as HTMLElement).style.getPropertyValue('--letters'));
    const size = (needs: number) => vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(function (this: HTMLElement) {
      return needs * Number(this.style.getPropertyValue('--letters'));
    });
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(400);
    const fits: number[] = [];
    for (const needs of [300, 500, 5000]) { size(needs); overlay.show('infoDescription', 'You see a book.\nYou read: ' + needs); fits.push(letters()); }
    expect(fits).toEqual([1, .72, .6]);
    const rest = () => overlay.look.querySelector('.rest')?.textContent ?? null;
    expect(rest()).toContain('Server Log'); // Still too long: it says where all of it is.
    size(500); window.dispatchEvent(new Event('jamera:viewport')); // The phone was turned: now it fits.
    expect([letters(), rest()]).toEqual([.72, null]);
    vi.restoreAllMocks(); overlay.destroy();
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
    expect(overlay.el.style.margin).toBe('-18px 0px 18px');
    chat.getBoundingClientRect = () => ({ left: 20, right: 30, top: -10, bottom: 10 }) as DOMRect;
    overlay.show('statusSmall', 'There is no way.');
    expect(overlay.el.style.margin).toBe('');
    chat.getBoundingClientRect = () => ({ left: -10, right: 10, top: -30, bottom: 10 }) as DOMRect;
    window.dispatchEvent(new Event('jamera:viewport')); // The chat grew over it.
    expect(overlay.el.style.margin).toBe('-38px 0px 38px');
    overlay.destroy();
  });

  it('gives short news its own ground on a long green text, whichever comes first (#952)', () => {
    const rects = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({ left: 0, right: 10, top: 0, bottom: 10 } as DOMRect);
    const overlay = createGameMessageOverlay(), over = () => overlay.el.querySelector('.message')!.classList.contains('over');
    expect(overlay.look.compareDocumentPosition(overlay.el) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy(); // Drawn later, so on top.
    overlay.show('statusSmall', 'There is no way.');
    expect(over()).toBe(false);
    overlay.show('infoDescription', 'You see a book.\nYou read: ' + 'a '.repeat(300));
    expect(over()).toBe(true);
    overlay.show('statusSmall', 'Sorry, not possible.');
    expect(over()).toBe(true);
    rects.mockRestore(); overlay.destroy();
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
    talk.getBoundingClientRect = () => ({ top: -300, height: 280 }) as DOMRect;
    overlay.show('statusSmall', 'You are exhausted.');
    expect(overlay.el.style.margin).toBe('-308px 0px 308px');
    talk.remove();
    overlay.show('statusSmall', 'There is no way.');
    expect(overlay.el.style.margin).toBe('');
    overlay.destroy();
  });
});
