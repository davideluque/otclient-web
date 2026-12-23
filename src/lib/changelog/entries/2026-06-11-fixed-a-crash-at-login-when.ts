import type { ChangelogEntry } from '..';

export default {
  date: '2026-06-11',
  order: 10,
  text: 'Fixed a crash at login when saved combat-mode settings were corrupted — invalid values now fall back to balanced/safe defaults.',
} satisfies ChangelogEntry;
