import { HINTS, PAUSE_MS, SHOW_MS, type Deed, type HintMemory } from './hints';
import { LETTERS, type Letter } from './letters';

const KEY = 'otclient.letters';

const fresh = (): HintMemory => ({ enabled: true, counts: {}, done: {}, lettersAt: {}, next: 0 });

/** In arrival order, shared by every character and control scheme in this browser. */
function load() {
  const came = new Map<Letter, boolean>(), hints = fresh();
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    for (const [id, read] of Object.entries(saved.letters ?? {})) {
      const letter = LETTERS.find(one => one.id === id);
      if (letter && typeof read === 'boolean') came.set(letter, read);
    }
    const data = saved.hints;
    if (data) {
      hints.enabled = data.enabled !== false;
      if (Number.isFinite(data.next)) hints.next = data.next;
      for (const { id, letter } of HINTS) {
        if (Number.isInteger(data.counts?.[id])) hints.counts[id] = data.counts[id];
        if (id !== 'no-rope' && data.done?.[id] === true) hints.done[id] = true;
        if (Number.isFinite(data.lettersAt?.[letter])) hints.lettersAt[letter] = data.lettersAt[letter];
      }
    }
  } catch { /* Start empty. */ }
  return { came, hints };
}

export function createLetterBox() {
  let { came, hints } = load();
  function save(): void {
    const letters = Object.fromEntries([...came].map(([letter, read]) => [letter.id, read]));
    try { localStorage.setItem(KEY, JSON.stringify({ letters, hints })); } catch { /* For this session. */ }
  }
  function note(letter: Letter, read: boolean): void {
    came.set(letter, read);
    hints.lettersAt[letter.id] = Date.now();
    save();
  }
  return {
    list: () => [...came.keys()].reverse(),
    unread: () => [...came.values()].filter(read => !read).length,
    has: (letter: Letter) => came.has(letter),
    isRead: (letter: Letter) => came.get(letter) === true,
    arrived(letter: Letter): void { note(letter, came.get(letter) ?? false); },
    read(letter: Letter): void { note(letter, true); },
    get hints() { return hints; },
    enable(on: boolean): void { hints.enabled = on; save(); },
    did(id: Deed): void { if (!hints.done[id]) { hints.done[id] = true; save(); } },
    shown(id: string, now: number): void {
      hints.counts[id] = (hints.counts[id] ?? 0) + 1;
      hints.next = now + SHOW_MS + PAUSE_MS;
      save();
    },
    hidden(now: number): void { hints.next = now + PAUSE_MS; save(); },
    again(): void {
      for (const letter of came.keys()) came.set(letter, false);
      hints = { ...fresh(), enabled: hints.enabled };
      save();
    },
    savedElsewhere(key: string | null): void { if (key === KEY) ({ came, hints } = load()); },
  };
}
export type LetterBox = ReturnType<typeof createLetterBox>;
