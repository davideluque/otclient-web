import './gamePanel.css';
import './popup.css';

const reasons = new Set<string>();
let note: HTMLElement | null = null;

/** The small line over the game while its connection is asked for or on its way back. It stays until every `reason` is over. */
export function backSoon(reason: 'line' | 'reconnect', on: boolean): void {
  if (on) reasons.add(reason); else reasons.delete(reason);
  if (!reasons.size) { note?.remove(); note = null; return; }
  if (note) return;
  note = document.createElement('div');
  note.className = 'gp-panel gp-popup back-soon';
  note.setAttribute('role', 'status');
  note.appendChild(document.createElement('p')).textContent = 'Back in a moment…';
  document.body.appendChild(note);
}
