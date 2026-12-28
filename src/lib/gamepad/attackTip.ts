/**
 * The one-time tip for the first fight: which button attacks. A new player tries the button with the swords, but
 * without a target that spell only goes where the character looks. The tip shows while a monster is in view, and goes
 * away for good at the first target, however it was chosen, or when it was in view long enough to read.
 */
const key = 'otclient.controller.attackTip';
/** How long the tip stays in view before it counts as read. */
export const ATTACK_TIP_READ_MS = 20000;

function loadSeen(): boolean {
  try { return localStorage.getItem(key) === 'seen'; } catch { return false; }
}

export function createAttackTip() {
  let seen = loadSeen();
  let shownFor = 0;
  let last: number | null = null;
  function dismiss() {
    if (seen) return;
    seen = true;
    try { localStorage.setItem(key, 'seen'); } catch { /* Gone for this session. */ }
  }
  return {
    get seen() { return seen; },
    /**
     * Called once per frame: whether the tip is in view now.
     * `calm`: in the game with the controller, and no menu, pane or loot in front.
     */
    update({calm, monster, target, now}: {calm: boolean; monster: () => boolean; target: boolean; now: number}): boolean {
      if (target) dismiss();
      if (seen) return false;
      if (!calm || !monster()) { last = null; return false; }
      if (last !== null) shownFor += now - last;
      last = now;
      if (shownFor >= ATTACK_TIP_READ_MS) { dismiss(); return false; }
      return true;
    },
    showAgain() {
      seen = false; shownFor = 0; last = null;
      try { localStorage.removeItem(key); } catch { /* Shown again this session. */ }
    },
  };
}
