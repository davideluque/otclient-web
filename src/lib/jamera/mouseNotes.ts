/**
 * The mouse works as in Tibia: left walks, right uses. Whoever clicks left on something that only the right button
 * uses is told so, the first few times and never again on this device.
 */
export type MouseNote = 'door' | 'climb' | 'use' | 'attack' | 'talk';

const TEXTS: Record<MouseNote, string> = {
  door: 'Right click opens and closes doors.',
  climb: 'Right click climbs.',
  use: 'Right click uses it.',
  attack: 'Right click attacks.',
  talk: 'Right click talks.',
};
const KEY = 'jamera.mouseNotes.v1';
const TIMES = 3;

export function createMouseNotes(show: (text: string) => void): (note: MouseNote) => boolean {
  let seen: Partial<Record<MouseNote, number>> = {};
  try { seen = JSON.parse(localStorage.getItem(KEY) ?? '{}') ?? {}; } catch { /* Told again, then. */ }
  return note => {
    const times = Number(seen[note]) || 0;
    if (times >= TIMES) return false;
    seen[note] = times + 1;
    try { localStorage.setItem(KEY, JSON.stringify(seen)); } catch { /* Private window: told again next time. */ }
    show(TEXTS[note]);
    return true;
  };
}
