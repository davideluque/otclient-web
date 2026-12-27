import { aboutButtons, LETTERS, type Letter, type Way } from './letters';

/** Which letters came, and which were read: one for all characters of this browser. */
const KEY = 'jamera.letters';

/** `ways`: read there. Empty while it is unread. `at`: when it was read last. */
interface Came { id: string; ways: Way[]; at: number }

const WAYS: readonly unknown[] = ['pad', 'touch', 'keys'] satisfies Way[];

function load(): Came[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return (Array.isArray(saved) ? saved as (Partial<Came> | null)[] : []).flatMap(one => typeof one?.id === 'string'
      ? [{ id: one.id, ways: Array.isArray(one.ways) ? one.ways.filter(way => WAYS.includes(way)) : [], at: Number(one.at) || 0 }] : []);
  } catch { return []; }
}

export function createLetterBox() {
  /** In the order in which they came. One that a newer version of the page knows stays in the list. */
  let came = load();
  const save = (): void => { try { localStorage.setItem(KEY, JSON.stringify(came)); } catch { /* For this session. */ } };
  const find = (letter: Letter): Came | undefined => came.find(({ id }) => id === letter.id);
  function add(letter: Letter): Came {
    const before = find(letter);
    if (before) return before;
    const now: Came = { id: letter.id, ways: [], at: 0 };
    came.push(now);
    return now;
  }
  const isRead = (letter: Letter): boolean => !!find(letter)?.ways.length;
  /** Newest first. */
  const list = (): Letter[] => came.flatMap(({ id }) => LETTERS.find(letter => letter.id === id) ?? []).reverse();
  return {
    list, isRead,
    unread: (): number => list().filter(letter => !isRead(letter)).length,
    has: (letter: Letter): boolean => !!find(letter),
    /** Nothing more to say to somebody who plays this way. */
    knows: (letter: Letter, way: Way): boolean => aboutButtons(letter) ? !!find(letter)?.ways.includes(way) : isRead(letter),
    readAt: (id: string): number | null => came.find(one => one.id === id && one.ways.length)?.at ?? null,
    arrived(letter: Letter): void { if (!find(letter)) { add(letter); save(); } },
    read(letter: Letter, way: Way): void {
      const one = add(letter);
      if (!one.ways.includes(way)) one.ways.push(way);
      one.at = Date.now();
      save();
    },
    /** All are unread again, and come at their next moment. */
    again(): void { came = came.map(one => ({ ...one, ways: [] })); save(); },
    /** Another tab read one. */
    savedElsewhere(key: string | null): void { if (key === KEY) came = load(); },
  };
}
export type LetterBox = ReturnType<typeof createLetterBox>;
