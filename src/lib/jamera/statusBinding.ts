import { createStatusBar, StatusIcon, type StatusBarHandle } from '../statusBar';
import type { GameClient } from '../net/common/GameClient';

/**
 * Live condition icons: 0xA2 carries a bitmask, U8 in 7.6 and U16 in 8.60 (poison 1,
 * burn 2, energy 4, drunk 8, mana shield 16, paralyze 32, haste 64,
 * in-fight 128 — verified against const76.h / sendIcons).
 */
/** Below this many seconds of food a character can eat something again. */
const HUNGRY_SECONDS = 1200;

export interface StatusBindingHandle {
  readonly bar: StatusBarHandle;
  /** The server said how long the food still lasts: from here on it is counted down. */
  food(seconds: number): void;
  destroy(): void;
}

export function bindStatus(client: GameClient, parent: HTMLElement = document.body): StatusBindingHandle {
  const bar = createStatusBar(parent);
  let mask = 0, hungry = 0, timer: ReturnType<typeof setTimeout> | undefined;
  const show = () => bar.setIcons(mask | hungry);
  show();

  const dispatcher = client.getDispatcher();
  const op = client.getProtocol().serverOpcodes;
  dispatcher.on(op.Icons, (p) => {
    mask = client.getProtocol().player.parseIcons(p);
    show();
  });

  return {
    bar,
    food(seconds) {
      clearTimeout(timer);
      const left = seconds - HUNGRY_SECONDS;
      hungry = left < 0 ? StatusIcon.Hungry : 0;
      if (left >= 0) timer = setTimeout(() => { hungry = StatusIcon.Hungry; show(); }, (left + 1) * 1000);
      show();
    },
    destroy: () => {
      clearTimeout(timer);
      dispatcher.off(op.Icons);
      bar.destroy();
    },
  };
}
