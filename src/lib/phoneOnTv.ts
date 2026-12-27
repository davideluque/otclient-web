import { onPlayStyle, onTv } from './playStyle';

/**
 * "On a TV" with only a phone and a controller (#1018): the TV mirrors the screen of the phone, so the game has to look
 * there as on a computer. A page cannot notice that it is mirrored; the player chooses it (playStyle.ts).
 *
 * The phone lays the page out as wide as that of a TV and shows it smaller. Every size and every rule for a small screen
 * then does what it does on a computer, and nothing else has to know about this.
 */

/** The page of a TV, and the lowest one in which every window has room at each size (--gp-u in ui/gamePanel.css). */
const TV_WIDTH = 1280, LOWEST = 620;
export const pageWidth = (width: number, height: number): number => Math.max(TV_WIDTH, Math.ceil(LOWEST * width / height));

const finger = window.matchMedia('(pointer:coarse)');
/** A computer ignores a page width, and its window has the right size already. */
const active = (): boolean => onTv() && finger.matches;

/** Pixels of the screen for each pixel of the page. The page is wider than the phone, so there are fewer than the browser says. */
export function pixelRatio(): number {
  if (!active()) return window.devicePixelRatio;
  const { width, height } = window.screen, sideways = window.innerWidth > window.innerHeight;
  return window.devicePixelRatio * Math.min(1, (sideways ? Math.max(width, height) : Math.min(width, height)) / window.innerWidth);
}

/** Keeps the page as wide as it has to be. Returns how to stop. */
export function bindPhoneOnTv(): () => void {
  const meta = document.querySelector<HTMLMetaElement>('meta[name=viewport]');
  if (!meta) return () => {};
  const usual = meta.content;
  let width = 0;
  function apply(): void {
    const next = active() ? pageWidth(window.innerWidth, window.innerHeight) : 0;
    // The shape of the window stays the same however wide the page is, but for a rounded pixel.
    if (next === width || next && width && Math.abs(next - width) < width * .02) return;
    width = next;
    meta!.content = next ? `width=${next}, user-scalable=no, viewport-fit=cover, interactive-widget=resizes-visual` : usual;
  }
  /** A keyboard on the screen can make the window lower for a while: the page keeps its size. */
  const resized = (): void => { if (!document.activeElement?.matches('input, textarea')) apply(); };
  apply();
  const stop = onPlayStyle(apply);
  window.addEventListener('resize', resized);
  return () => { stop(); window.removeEventListener('resize', resized); meta.content = usual; };
}
