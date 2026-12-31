import { describe, expect, it } from 'vitest';
import { foldedHeight, folds, stripHeight } from '../lib/ui/chatStrip';
import { tabArrows } from '../lib/chat/stripTabs';

describe('the chat below the game on a computer', () => {
  it('starts with three lines, leaves at least one, and gives the game at least 55 percent', () => {
    expect(stripHeight(900, 1)).toBe(203);
    expect(stripHeight(720, 1)).toBe(174);
    expect(stripHeight(900, 1, 0)).toBe(145);
    expect(stripHeight(900, 1.5, 220)).toBe(330);
    expect(stripHeight(900, 1, 600)).toBe(405);
    expect(stripHeight(700, 1)).toBe(174); // Two in a low window.
    expect(foldedHeight(1)).toBe(40);
  });

  it('folds below 630 unless opened by hand', () => {
    expect(folds(630, {})).toBe(false);
    expect(folds(629, { height: 200 })).toBe(true);
    expect(folds(620, { folded: false })).toBe(false);
    expect(folds(900, { folded: true })).toBe(true);
  });

  it('shows arrows only towards hidden tabs, with a dot on each side that has unread lines', () => {
    const news = [{ left: 0, right: 60 }, { left: 250, right: 300 }];
    expect(tabArrows(0, 300, 300, news)).toEqual({ back: false, ahead: false, before: false, after: false });
    expect(tabArrows(0, 100, 300, news)).toEqual({ back: false, ahead: true, before: false, after: true });
    expect(tabArrows(100, 100, 300, news)).toEqual({ back: true, ahead: true, before: true, after: true });
    expect(tabArrows(200, 100, 300, news)).toEqual({ back: true, ahead: false, before: true, after: false });
    expect(tabArrows(50, 200, 300, [])).toEqual({ back: true, ahead: true, before: false, after: false });
  });
});
