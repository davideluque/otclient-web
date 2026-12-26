import './tv.css';
import type { InterfaceSize } from '../screenLayout';

/**
 * Switches the big-screen layout (html.tv-layout) on for a TV, which keeps it,
 * and for the sizes Medium and Large of a computer. A computer monitor gets no
 * TV margins.
 */
export function showBigScreen(size: InterfaceSize | 'tv'): void {
  const root = document.documentElement, on = size !== 'small';
  root.classList.toggle('tv-layout', on);
  if (size === 'tv') return;
  // tv.css adds the insets to positions; a computer screen has none.
  for (const side of ['top', 'right', 'bottom', 'left']) {
    if (on) root.style.setProperty('--game-inset-' + side, '0px');
    else root.style.removeProperty('--game-inset-' + side);
  }
}
