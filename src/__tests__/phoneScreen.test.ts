import { describe, expect, it } from 'vitest';
import { CONTROLS_PX, SMALLEST_STRIP_PX, battleRows, rowFits, rowsLost, sharePhoneScreen } from '../lib/ui/phoneScreen';

const PHONES: [string, number, number, number, number][] = [
  ['small Android', 360, 640, 0, 0],
  ['Android with a browser bar', 360, 700, 24, 0],
  ['tall Android', 412, 915, 24, 24],
  ['iPhone', 390, 844, 47, 34],
  ['iPhone in Safari', 390, 664, 0, 0],
  ['large iPhone', 430, 932, 59, 34],
  ['smallest iPhone', 320, 568, 20, 0],
  ['tablet', 768, 1024, 0, 0],
];
const share = (width: number, height: number, insetTop: number, insetBottom: number, chatOpen = false, visible = height) =>
  sharePhoneScreen({ width, height, visible, insetTop, insetBottom, chatOpen });

describe('an upright phone', () => {
  for (const [name, w, h, top, bottom] of PHONES) {
    describe(name, () => {
      it('shows only rows and columns that were sent, also while the camera runs a step ahead', () => {
        for (const [open, visible] of [[false, h], [true, h], [true, h * .55]] as const) {
          const { tile, playerY, worldBottom } = share(w, h, top, bottom, open, visible);
          expect(playerY / tile).toBeLessThanOrEqual(5.5 + 1e-9);
          expect((worldBottom - playerY) / tile).toBeLessThanOrEqual(6.5 + .02);
          expect(w / 2 / tile).toBeLessThanOrEqual(7.5);
        }
      });
      it('leaves no black strip: the world ends at the chat lines or at the controls', () => {
        const { worldBottom, chatBottom, strip } = share(w, h, top, bottom);
        expect(chatBottom).toBe(h - CONTROLS_PX - bottom);
        const left = chatBottom - worldBottom;
        if (strip) expect(left).toBeGreaterThanOrEqual(SMALLEST_STRIP_PX);
        else expect(Math.abs(left)).toBeLessThanOrEqual(1);
      });
      it('keeps the size of a tile when the chat or the keyboard opens', () => {
        const hidden = share(w, h, top, bottom).tile;
        expect(share(w, h, top, bottom, true).tile).toBe(hidden);
        expect(share(w, h, top, bottom, true, h * .55).tile).toBe(hidden);
      });
      it('leaves the player and the fight around them in view beside the open chat', () => {
        const { tile, playerY, worldBottom, chatBottom } = share(w, h, top, bottom, true);
        expect(chatBottom - worldBottom).toBeGreaterThanOrEqual(159);
        expect((worldBottom - playerY) / tile).toBeGreaterThanOrEqual(2);
        expect((playerY - top) / tile).toBeGreaterThanOrEqual(2);
      });
      it('puts the chat right above the keyboard', () => {
        const { chatBottom, worldBottom, keyboard } = share(w, h, top, bottom, true, h * .55);
        expect(keyboard).toBe(true);
        expect(chatBottom).toBeCloseTo(h * .55);
        expect(chatBottom - worldBottom).toBeGreaterThanOrEqual(139);
      });
    });
  }
  it('leaves room for two preview lines, their gap and both edges', () => {
    const { chatBottom, worldBottom } = share(360, 740, 0, 0);
    expect(chatBottom - worldBottom - 2).toBeGreaterThanOrEqual(2 * 14 * 1.45 + 4 + 2 * 8);
  });

  it('has room for four in the battle list, and for three on a small phone or beside the open chat', () => {
    const rows = ([, w, h, top, bottom]: typeof PHONES[number], open: boolean) => battleRows(share(w, h, top, bottom, open).worldBottom, top, open);
    expect(PHONES.map(phone => [phone[0], rows(phone, false), rows(phone, true)])).toEqual([
      ['small Android', 3, 2],
      ['Android with a browser bar', 3, 2],
      ['tall Android', 4, 3],
      ['iPhone', 4, 3],
      ['iPhone in Safari', 3, 2],
      ['large iPhone', 4, 3],
      ['smallest iPhone', 3, 1],
      ['tablet', 4, 3],
    ]);
  });
  it('ends the battle list, with the line for the others, above the lower end of the world', () => {
    for (const [, w, h, top, bottom] of PHONES) for (const open of [false, true]) {
      const { worldBottom } = share(w, h, top, bottom, open), rows = battleRows(worldBottom, top, open);
      if (rows > 1) expect(top + 8 + 88 + 12 + rows * 44 + 16).toBeLessThanOrEqual(worldBottom - 8);
    }
  });
  it('gives up rows of the battle list for the buttons of a party, but never the last one', () => {
    // Two rows fit exactly with a finger. The last can be More, with no line underneath.
    expect(rowsLost(3, 90, 0, true)).toBe(1);
    // 844x390 with 21 px kept free below: three rows and the line fit in 178 px, with one button and without.
    expect([0, 26, 65].map(above => rowsLost(3, 178, above))).toEqual([0, 0, 1]);
    // 640x360 with the same: two rows.
    expect([0, 26, 65].map(above => rowsLost(2, 148, above))).toEqual([0, 0, 1]);
    // 360x640 with the chat open: 126 px.
    expect([0, 26, 65].map(above => rowsLost(2, 126, above))).toEqual([0, 1, 1]);
    expect(rowsLost(1, 84, 65)).toBe(0);
    // 360x620 with the chat open: one row and "Leave party", but not the other button too.
    expect([26, 65].map(above => rowFits(114, above))).toEqual([true, false]);
    expect(rowFits(NaN, 65)).toBe(true);
    // With a controller it may only not get higher than without them.
    expect([0, 26, 65].map(above => rowsLost(3, NaN, above))).toEqual([0, 1, 2]);
  });
  it('takes the address bar of a browser for no keyboard', () => {
    expect(share(390, 844, 0, 0, true, 790).keyboard).toBe(false);
  });
});
