import { showNamedText, type PanelButtonName } from '../ui/gamePanel';

/** A line over the world. The whole game, including the tile under it, keeps its presses. */
export function createHintLine() {
  const el = document.createElement('aside');
  el.className = 'gp-panel gp-popup gp-hint-line';
  el.setAttribute('role', 'status');
  let words = '', name: PanelButtonName | null = null;
  return {
    show(text: string, buttons: PanelButtonName | null): void {
      if (words !== text || name !== buttons) {
        words = text; name = buttons;
        showNamedText(el, words, name);
      }
      if (!el.isConnected) document.body.append(el);
    },
    close(): void { el.remove(); },
  };
}
