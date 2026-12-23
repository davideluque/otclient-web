/**
 * The one-time tip that more spells sit behind L1 and L2 (#695). It shows
 * the first time the controller is used in the game, only while things are
 * calm, and goes away for good once the player holds a set, opens the full
 * layout, or has had it in view long enough to read. Settings → Controller
 * can ask for it again.
 */
const key = 'jamera.controller.spellSetsTip';
/** How long the tip stays in view (counting calm frames only) before it counts as read. */
export const SPELL_TIP_READ_MS = 12000;

function loadSeen(): boolean {
  try { return localStorage.getItem(key) === 'seen'; } catch { return false; }
}

export interface TipFrame {
  /** In the game with the controller, no menu, dialog or pane in front, and no fight. */
  calm: boolean;
  /** The spell set held now: 0 is none. */
  layer: number;
  now: number;
}

export function createSpellSetsTip() {
  let seen = loadSeen();
  let shownFor = 0;
  let last: number | null = null;
  function dismiss() {
    if (seen) return;
    seen = true;
    last = null;
    try { localStorage.setItem(key, 'seen'); } catch { /* Gone for this session. */ }
  }
  return {
    get seen() { return seen; },
    /** Called once per frame: whether the tip is in view now. */
    update({calm, layer, now}: TipFrame): boolean {
      if (seen) return false;
      // Holding a set is the lesson itself, but only once the tip has been seen.
      if (layer !== 0) { if (last !== null || shownFor > 0) dismiss(); return false; }
      if (!calm) { last = null; return false; }
      if (last !== null) shownFor += now - last;
      last = now;
      if (shownFor >= SPELL_TIP_READ_MS) { dismiss(); return false; }
      return true;
    },
    dismiss,
    /** Settings → Controller: show it again at the next calm moment. */
    showAgain() {
      seen = false; shownFor = 0; last = null;
      try { localStorage.removeItem(key); } catch { /* Shown again this session. */ }
    },
  };
}
