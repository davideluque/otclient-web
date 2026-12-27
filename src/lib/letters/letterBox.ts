import { asciiJson, type KeptParts } from '../characterStore';
import { aboutButtons, LETTERS, type Letter, type Way } from './letters';

/** Which letters came, and which were read: one for all characters of this browser, and the server keeps it with each of them. */
const KEY = 'jamera.letters';

/** `ways`: read there. Empty while it is unread. `at`: when it was read last, or made unread again. */
interface Came { id: string; ways: Way[]; at: number }

const WAYS: readonly Way[] = ['pad', 'touch', 'keys'];

function parse(text: string | null): Came[] {
  try {
    const saved: unknown = JSON.parse(text || '[]');
    return (Array.isArray(saved) ? saved as (Partial<Came> | null)[] : []).flatMap(one => typeof one?.id === 'string'
      ? [{ id: one.id, ways: Array.isArray(one.ways) ? one.ways.filter(way => WAYS.includes(way)) : [], at: Number(one.at) || 0 }] : []);
  } catch { return []; }
}

const load = (): Came[] => { try { return parse(localStorage.getItem(KEY)); } catch { return []; } };

/** Read in one place is read, unless all were made unread after that. */
function join(mine: Came, theirs: Came): Came {
  const [older, newer] = mine.at < theirs.at ? [mine, theirs] : [theirs, mine];
  if (!newer.ways.length && newer.at) return newer;
  return { id: mine.id, ways: WAYS.filter(way => older.ways.includes(way) || newer.ways.includes(way)), at: newer.at };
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
    again(): void { came = came.map(one => ({ ...one, ways: [], at: Date.now() })); save(); },
    /** With the character on the server, so that nobody gets a letter again on another device (#965). */
    kept: {
      joins: true,
      read: () => ({ letters: came.length ? asciiJson(came) : '' }),
      write({ letters }) {
        const theirs = parse(letters);
        // In the server's order, so that two devices do not send each other the same letters for ever.
        came = [...theirs.map(one => { const mine = came.find(({ id }) => id === one.id); return mine ? join(mine, one) : one; }),
          ...came.filter(({ id }) => !theirs.some(one => one.id === id))];
        save();
      },
    } satisfies KeptParts as KeptParts,
    /** Another tab read one. */
    savedElsewhere(key: string | null): void { if (key === KEY) came = load(); },
  };
}
export type LetterBox = ReturnType<typeof createLetterBox>;
