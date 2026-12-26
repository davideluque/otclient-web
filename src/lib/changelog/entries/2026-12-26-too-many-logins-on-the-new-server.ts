import type { ChangelogEntry } from '..';

export default {
  date: '2026-12-26',
  text: 'After too many login attempts on the new server, the login page tells you to wait and does not try again by itself. If you lose the connection while playing, the game keeps trying to bring you back, at least 5 seconds apart.',
} satisfies ChangelogEntry;
