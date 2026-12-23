import type { ChangelogEntry } from '..';

export default {
  date: '2026-06-11',
  order: 11,
  text: 'Fixed the full black screen when opening the game over the network (plain http) — a diagnostics API only existed on https/localhost.',
} satisfies ChangelogEntry;
