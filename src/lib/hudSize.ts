/**
 * TV sizing for the health/mana/level HUD. The HUD's CSS sizes are
 * multiples of one unit (--hud-u): 1px outside TV mode, so phones and
 * desktop are untouched. In TV mode the unit is k/21 rem, so it follows
 * the screen and the "TV text size" setting (which sets the root rem);
 * k comes from the separate "HUD size" setting. 21px is the root size
 * of the medium text size at 1280x720, where k = 1.5 gives bars 1.5x
 * today's 12px height.
 */
export type HudSize = 1 | 2 | 3;

export const HUD_SIZE_K: Record<HudSize, number> = { 1: 1.125, 2: 1.5, 3: 2.1 };
export const HUD_REF_REM_PX = 21;
export const HUD_SIZE_KEY = 'jamera.tv.hudSize';

/** Pixel size of the HUD unit for a root font size and HUD size. */
export function hudUnitPx(rootFontPx: number, size: HudSize): number {
  return HUD_SIZE_K[size] * rootFontPx / HUD_REF_REM_PX;
}

export function parseHudSize(raw: string | null): HudSize {
  return raw === '1' || raw === '3' ? Number(raw) as HudSize : 2;
}

/** Resulting sizes in pixels (non-TV: unit = 1). */
export function hudMetrics(unit: number) {
  return {
    level: 34 * unit, barWidth: 140 * unit, barHeight: 12 * unit, numberFont: 9 * unit,
    // Level badge is the tallest part; its 2px borders do not scale.
    height: 34 * unit + 4,
    // How far the minimap, status bar and Battle list move down.
    grow: 34 * (unit - 1),
  };
}
