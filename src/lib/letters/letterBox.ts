import { LETTERS, type Letter } from './letters';

const KEY = 'otclient.letters';

/** In arrival order, shared by every character and control scheme in this browser. */
function load(): Map<Letter, boolean> {
  const came = new Map<Letter, boolean>();
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    for (const [id, read] of Object.entries(saved)) {
      const letter = LETTERS.find(one => one.id === id);
      if (letter && typeof read === 'boolean') came.set(letter, read);
    }
  } catch { /* Start empty. */ }
  return came;
}

export function createLetterBox() {
  let came = load();
  function save(): void {
    const saved = Object.fromEntries([...came].map(([letter, read]) => [letter.id, read]));
    try { localStorage.setItem(KEY, JSON.stringify(saved)); } catch { /* For this session. */ }
  }
  return {
    list: () => [...came.keys()].reverse(),
    unread: () => [...came.values()].filter(read => !read).length,
    has: (letter: Letter) => came.has(letter),
    isRead: (letter: Letter) => came.get(letter) === true,
    arrived(letter: Letter): void { if (!came.has(letter)) { came.set(letter, false); save(); } },
    read(letter: Letter): void { came.set(letter, true); save(); },
    again(): void { for (const letter of came.keys()) came.set(letter, false); save(); },
    savedElsewhere(key: string | null): void { if (key === KEY) came = load(); },
  };
}
export type LetterBox = ReturnType<typeof createLetterBox>;
