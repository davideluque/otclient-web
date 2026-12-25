import './tv.css';
import { loadLayoutChoice, wantsBigScreen } from '../screenLayout';

export interface BigScreen {
  /** Re-decide after the input in use or the saved choice changed. */
  update(): void;
  destroy(): void;
}

/**
 * Switches the big-screen layout (html.tv-layout) on and off. A TV keeps it
 * on. A computer follows Settings → Display → Controller layout: Automatic uses
 * it while the controller is the input in use and the window is large. A
 * computer monitor gets no TV margins.
 */
export function mountBigScreen(tv: boolean, padInput: () => boolean = () => tv): BigScreen {
  const root = document.documentElement;
  const sides = ['top', 'right', 'bottom', 'left'];
  function update() {
    const on = tv || wantsBigScreen(loadLayoutChoice(), padInput(), innerWidth, innerHeight);
    if (root.classList.contains('tv-layout') === on) return;
    root.classList.toggle('tv-layout', on);
    if (tv) return;
    // tv.css adds the insets to positions; a computer screen has none.
    for (const side of sides) {
      if (on) root.style.setProperty('--game-inset-' + side, '0px');
      else root.style.removeProperty('--game-inset-' + side);
    }
  }
  update();
  window.addEventListener('resize', update);
  return {
    update,
    destroy() {
      window.removeEventListener('resize', update);
      root.classList.remove('tv-layout');
      if (!tv) for (const side of sides) root.style.removeProperty('--game-inset-' + side);
    },
  };
}
