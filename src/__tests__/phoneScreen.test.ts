import { describe, expect, it } from 'vitest';
import { CONTROLS_PX, SMALLEST_STRIP_PX, sharePhoneScreen } from '../lib/ui/phoneScreen';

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
  it('takes the address bar of a browser for no keyboard', () => {
    expect(share(390, 844, 0, 0, true, 790).keyboard).toBe(false);
  });
});
