// @vitest-environment happy-dom

import { afterEach, describe, expect, it, vi } from 'vitest';
import { createGameMessageOverlay } from '../lib/jamera/gameMessageOverlay';
import { hidePopup, showPopup } from '../lib/ui/popup';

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
    expect(overlay.el.querySelector('.warning')!.textContent).toBe('Server is saving.');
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

  it.each(['chat-glance-stack', 'body-row', 'loot-row', 'action-bar', 'touch-hotkeys', 'touch-set', 'controller-r3', 'npc-talk', 'phrase-bar'])(
    'raises the answer above a %s in its way and restores it when clear', name => {
      const overlay = createGameMessageOverlay();
      const panel = document.body.appendChild(document.createElement('div'));
      panel.className = name;
      panel.getBoundingClientRect = () => new DOMRect(100, 220, 200, 80);
      overlay.show('statusSmall', 'You are exhausted.');
      const answer = overlay.el.querySelector<HTMLElement>('.answer')!;
      answer.getBoundingClientRect = () => new DOMRect(120, 272, 160, 20);
      window.dispatchEvent(new Event('jamera:viewport'));
      expect(answer.style.bottom).toBe('88px');
      panel.remove();
      window.dispatchEvent(new Event('jamera:viewport'));
      expect(answer.style.bottom).toBe('');
      overlay.destroy();
    });

  it('moves an existing answer when a popup appears on the body and restores it when gone (#1248)', async () => {
    const parent = document.body.appendChild(document.createElement('div'));
    const overlay = createGameMessageOverlay(parent);
    try {
      overlay.show('statusSmall', 'There is no way.');
      const answer = overlay.el.querySelector<HTMLElement>('.answer')!;
      answer.getBoundingClientRect = () => new DOMRect(120, 272, 160, 20);
      showPopup('Settings saved.');
      document.querySelector<HTMLElement>('.gp-popup')!.getBoundingClientRect = () => new DOMRect(100, 220, 200, 80);
      // The bottom of the overlay is at 300, and the popup starts at 220.
      await vi.waitFor(() => expect(parseFloat(answer.style.bottom)).toBeGreaterThanOrEqual(86));
      hidePopup();
      await vi.waitFor(() => expect(answer.style.bottom).toBe(''));
    } finally {
      hidePopup();
      overlay.destroy();
    }
  });

  it.each(['body-row', 'gp-popup'])('waits for a %s to clear when there is no room for important news', name => {
    vi.useFakeTimers();
    const overlay = createGameMessageOverlay();
    const panel = document.body.appendChild(document.createElement('div'));
    panel.className = name;
    panel.getBoundingClientRect = () => new DOMRect(100, 220, 200, 80);
    overlay.show('eventAdvance', 'New mail has arrived.');
    const news = overlay.el.querySelector<HTMLElement>('.news')!;
    news.getBoundingClientRect = () => new DOMRect(120, 240, 160, 20);
    window.dispatchEvent(new Event('jamera:viewport'));
    expect(news.style.visibility).toBe('hidden');
    vi.advanceTimersByTime(5000);
    panel.remove();
    window.dispatchEvent(new Event('jamera:viewport'));
    expect(news.style.visibility).toBe('');
    expect(news.isConnected).toBe(true);
    vi.advanceTimersByTime(3500);
    expect(news.isConnected).toBe(false);
    overlay.destroy();
  });

  it('keeps loot, a look, news, a countdown and a low answer in their own places', () => {
    vi.useFakeTimers();
    const overlay = createGameMessageOverlay();
    overlay.show('infoDescription', 'You see a book.');
    overlay.show('statusDefault', 'Your depot contains 43 items.', true);
    overlay.show('eventAdvance', 'You advanced a level.', true);
    overlay.restart(300);
    overlay.show('infoDescription', 'Loot of a rat: nothing.', true);
    expect(overlay.look.textContent).toBe('You see a book.');
    expect(overlay.el.querySelector('.loot')!.textContent).toContain('Loot of');
    expect(overlay.el.querySelector('.news')!.textContent).toContain('advanced');
    expect(overlay.el.querySelector('.answer')!.textContent).toContain('depot');
    expect(overlay.el.querySelector('.warning')!.textContent).toContain('5 minutes');
    vi.advanceTimersByTime(2000);
    expect(overlay.el.querySelector('.loot, .answer')).toBeNull();
    expect(overlay.el.querySelector('.news')).not.toBeNull();
    overlay.destroy();
  });

  it('updates one clock at minute and second boundaries, accepts a correction and expires', () => {
    vi.useFakeTimers();
    const overlay = createGameMessageOverlay();
    overlay.restart(300);
    const clock = overlay.el.querySelector('.restart')!;
    vi.advanceTimersByTime(1000);
    overlay.restart(300); // A repeat does not postpone the deadline.
    vi.advanceTimersByTime(59000);
    expect(clock.textContent).toContain('4 minutes');
    vi.advanceTimersByTime(180000);
    expect(clock.textContent).toContain('60 seconds');
    vi.advanceTimersByTime(18000);
    expect(clock.textContent).toContain('42 seconds');
    overlay.restart(2);
    vi.advanceTimersByTime(1000);
    expect(overlay.el.querySelector('.restart')).toBe(clock);
    expect(clock.textContent).toContain('1 second.');
    vi.advanceTimersByTime(1000);
    expect(overlay.el.childElementCount).toBe(0);
    overlay.destroy();
  });

  it('lets a warning use the red place, can be dismissed and stops all ticks on teardown', () => {
    vi.useFakeTimers();
    const overlay = createGameMessageOverlay();
    overlay.restart(30);
    overlay.show('warning', 'Your quiver is empty.');
    const clock = overlay.el.querySelector<HTMLElement>('.restart')!;
    expect(clock.hidden).toBe(true);
    vi.advanceTimersByTime(4000);
    expect(clock.hidden).toBe(false);
    expect(clock.textContent).toContain('26 seconds');
    clock.click();
    expect(overlay.el.childElementCount).toBe(0);
    overlay.restart(30);
    const detached = overlay.el.querySelector('.restart')!;
    overlay.destroy();
    vi.advanceTimersByTime(2000);
    expect(detached.textContent).toContain('30 seconds');
    expect(document.querySelector('.restart')).toBeNull();
  });

  it('shows local notes in full and queues them behind important news', () => {
    const overlay = createGameMessageOverlay();
    const note = 'Full screen was refused by the browser. Press F11 or use the menu of the browser.';
    overlay.show('eventAdvance', 'New mail has arrived.');
    overlay.show('consoleOrange', note);
    overlay.el.querySelector<HTMLElement>('.news')!.click();
    expect(overlay.el.querySelector('.answer')!.textContent).toBe(note);
    overlay.destroy();
  });
});
