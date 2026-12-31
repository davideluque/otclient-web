import { describe, expect, it } from 'vitest';
import { folds, shareComputerScreen, stripHeight } from '../lib/ui/chatStrip';
import { tabArrows } from '../lib/chat/stripTabs';

describe('the chat below the game on a computer', () => {
  it.each([
    [1920, 1080, 96], [1440, 900, 96], [1100, 620, 64], [1440, 780, 64], [2560, 1440, 128],
    [1512, 860, 96], [1512, 982, 96], [1366, 768, 64], [1728, 1117, 96], [3440, 1440, 128],
  ])('keeps the tile size at %i by %i however the strip is pulled or folded', (width, height, tile) => {
    const unit = Math.max(.89, width / 1420); // Medium in gamePanel.css.
    for (const choice of [{}, { folded: true }, { height: 20 }, { height: 1000, folded: false }]) {
      expect(shareComputerScreen(height, unit, choice).tile).toBe(tile);
    }
  });

  it('steps up once the rows fit above three lines', () => {
    expect(shareComputerScreen(836, 1, {}).tile).toBe(64);
    expect(shareComputerScreen(837, 1, {}).tile).toBe(96);
    expect(shareComputerScreen(1098, 1, {}).tile).toBe(96);
    expect(shareComputerScreen(1099, 1, {}).tile).toBe(128);
  });

  it('starts with three lines, leaves at least one, and gives the game at least 55 percent', () => {
    expect(stripHeight(900, 1)).toBe(203);
    expect(stripHeight(720, 1)).toBe(174);
    expect(stripHeight(900, 1, 0)).toBe(145);
    expect(stripHeight(900, 1.5, 220)).toBe(330);
    expect(stripHeight(900, 1, 600)).toBe(405);
    expect(shareComputerScreen(900, 1, { height: 300, folded: true }).worldBottom).toBe(860);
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
