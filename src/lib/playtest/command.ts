import { findCheck } from './checks';

/** Longest verdict note kept; the proxy enforces the same cap. */
export const NOTE_MAX = 200;

export type PlaytestCommand =
  | { kind: 'list' }
  | { kind: 'verdict'; check: string; ok: boolean; note: string }
  | { kind: 'unknown-check'; id: string }
  | { kind: 'usage' };

/**
 * Parse `/pt <check> ok|bad [note]`. Returns null when the text is not a
 * playtest command, so ordinary chat continues to the server. Inside the
 * Playtest chat tab the `/pt` prefix is optional (`tap ok` works) when the
 * first word is a check id; any other line there is ordinary speech.
 */
export function parsePlaytestCommand(text: string, bare = false): PlaytestCommand | null {
  let rest = text.trim();
  if (/^\/pt$/i.test(rest)) return { kind: 'list' };
  const prefixed = /^\/pt\s/i.test(rest);
  if (prefixed) rest = rest.slice(3).trim();
  else if (!bare) return null;
  // A bare line is a check only when it starts with a check id; anything
  // else ("hi" to an NPC) is ordinary speech.
  else if (!findCheck(rest.split(/\s/, 1)[0].toLowerCase())) return null;
  if (rest === '') return { kind: 'list' };

  const match = rest.match(/^(\S+)(?:\s+(\S+))?(?:\s+([\s\S]*))?$/);
  if (!match) return { kind: 'usage' };
  const id = match[1].toLowerCase();
  const check = findCheck(id);
  if (!check) return { kind: 'unknown-check', id: id.slice(0, 24) };
  const verdict = match[2]?.toLowerCase();
  if (verdict !== 'ok' && verdict !== 'bad') return { kind: 'usage' };
  // Control characters would make the JSONL awkward to read; the note is
  // the player's own words, so keep everything else.
  // eslint-disable-next-line no-control-regex
  const note = (match[3] ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, NOTE_MAX);
  return { kind: 'verdict', check: check.id, ok: verdict === 'ok', note };
}
