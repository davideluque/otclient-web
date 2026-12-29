import type { GameClient } from '../net/common/GameClient';
import { onPageBack } from '../pageBack';
import { backSoon } from '../ui/backSoon';

const LOOK_MS = 2000;
/** A page in view whose clock jumps this far has slept with its device: a laptop that was closed tells the page nothing else. */
const SLEPT_MS = 10_000;

/**
 * Back from another app, another tab or sleep: whether the line still lives is asked at once, not found out by its silence.
 * `woke`: the device slept with the page in view, and its player is here again.
 */
export function checkLineOnReturn(getClient: () => GameClient, woke: () => void): () => void {
  let looked = Date.now();
  function check(): void {
    looked = Date.now();
    getClient().checkLine(waiting => { backSoon('line', waiting); });
  }
  const stop = onPageBack(check);
  const timer = setInterval(() => {
    const slept = Date.now() - looked > SLEPT_MS;
    looked = Date.now();
    if (!slept || document.hidden) return;
    woke();
    check();
  }, LOOK_MS);
  return () => { stop(); clearInterval(timer); };
}
