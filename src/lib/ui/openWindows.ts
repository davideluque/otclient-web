/** Every window that covers the game while it is there. */
export const dialogs = [
  'dialog[open]', '[data-pad-dialog]', '[role="dialog"]',
  '.settings-pane', '.changelog-pane', '.vip-list', '.spell-customizer', '.death-dialog',
  '.action-sheet-backdrop', '.full-chat',
  '.text-window', '.shop-pane', '.trade-pane',
].join(',');
const openSurfaces = dialogs + ',.jamera-login:not([hidden]),.game-menu-pane.open';
export function visible(el: HTMLElement): boolean {
  return el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';
}

/** The window in front, or null while the game has the screen. */
export function topSurface(): HTMLElement | null {
  let best: HTMLElement | null = null;
  let height = -Infinity;
  for (const el of document.querySelectorAll<HTMLElement>(openSurfaces)) {
    if (!visible(el)) continue;
    let node: HTMLElement | null = el;
    let z = 0;
    while (node && !z) { z = Number.parseInt(getComputedStyle(node).zIndex) || 0; node = node.parentElement; }
    if (el.matches('dialog[open]')) z = Infinity; // Native modal dialogs occupy the browser's top layer.
    if (z >= height) { height = z; best = el; }
  }
  return best;
}
