/**
 * Sizing for the level, health, mana and experience on the big screen. Their
 * CSS sizes are multiples of one unit (--hud-u, tv.css): one pixel of a 1280
 * by 720 page at the medium sizes, growing with the page and the text size
 * like every panel (--gp-u), times the separate "Health and mana bars"
 * setting. A phone that chose the big-screen layout stops at a size that can
 * still be read. Phones and desktop windows have fixed sizes otherwise.
 */
export type HudSize = 1 | 2 | 3;

export const HUD_SIZE_K: Record<HudSize, number> = { 1: 1.125, 2: 1.5, 3: 2.1 };
/** The hotkeys at the bottom right; hud.css stops them under the minimap. */
export const HOTKEY_SIZE_K: Record<HudSize, number> = { 1: .8, 2: 1, 3: 1.2 };
export const HOTKEY_SIZE_KEY = 'jamera.tv.hotkeySize';
export const HUD_SIZE_KEY = 'jamera.tv.hudSize';
/** The page width that makes one unit a pixel, per text size (gamePanel.css). */
export const PAGE_UNITS: Record<HudSize, number> = { 1: 1420, 2: 1280, 3: 1160 };

/** The smallest unit: the numbers stay above 11 pixels. */
export const HUD_UNIT_MIN = 0.6;

/** Pixel size of the unit for a page width, a text size and a bar size. */
export function hudUnitPx(pageWidth: number, text: HudSize, bars: HudSize): number {
  return Math.max(HUD_UNIT_MIN, pageWidth / PAGE_UNITS[text] * HUD_SIZE_K[bars] / HUD_SIZE_K[2]);
}

/** Everything starts small (#909). */
export const DEFAULT_SIZE: HudSize = 1;
export function parseHudSize(raw: string | null): HudSize {
  return raw === '2' || raw === '3' ? Number(raw) as HudSize : DEFAULT_SIZE;
}
