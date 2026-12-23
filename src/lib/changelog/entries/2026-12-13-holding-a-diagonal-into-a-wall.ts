import type { ChangelogEntry } from '..';

export default {
  date: '2026-12-13',
  order: 2,
  text: 'Holding a diagonal into a wall no longer retries it over and over with a "Sorry, not possible." each time; it waits a moment like a straight walk does.',
} satisfies ChangelogEntry;
