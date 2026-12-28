const key = 'otclient.pad.phrases';

/** The words players say most, for the first row of the controller's keyboard in a chat. */
export const quickWords = ['hi', 'bye', 'yes', 'no', 'thanks', '?', 'ok', 'sorry', 'lol', 'gz', 'wait', 'help', 'trade'];

export function savedPhrases(): string[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(key) || '[]');
    return Array.isArray(saved) ? saved.filter((s): s is string => typeof s === 'string' && !!s.trim()) : [];
  } catch { return []; }
}
export function savePhrases(phrases: readonly string[]): void {
  try { localStorage.setItem(key, JSON.stringify(phrases)); } catch { /* Session storage may be unavailable. */ }
}
