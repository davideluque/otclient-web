/**
 * The in-game changelog data. One line per user-visible change merged to
 * main, newest first — written for the player ("what should I test?"),
 * not for developers (that's git log).
 *
 * PROCESS: every PR that merges a user-visible change adds ONE new file to
 * src/lib/changelog/entries/ named `<YYYY-MM-DD>-<short-slug>.ts` (the merge
 * date) that default-exports a ChangelogEntry. Never edit other entries:
 * one file per change keeps parallel PRs from conflicting.
 */

export interface ChangelogEntry {
  /** ISO date (YYYY-MM-DD) the change landed on main. Sorting uses this. */
  date: string;
  /**
   * Position among entries of the same date, lower first. Leave it out for
   * new entries (they then sort above the numbered ones of that day).
   */
  order?: number;
  text: string;
}

/** Entry files keyed by path; exported for the data-shape test. */
export const CHANGELOG_FILES = import.meta.glob<ChangelogEntry>('./entries/*.ts', {
  eager: true,
  import: 'default',
});

/**
 * Newest first: date descending, then `order`, then file name. Returns
 * plain `{ date, text }` entries (sorting fields are dropped).
 */
export function sortChangelog(files: Record<string, ChangelogEntry>): ChangelogEntry[] {
  return Object.keys(files)
    .map((path) => ({ path, entry: files[path] }))
    .sort((a, b) =>
      (a.entry.date < b.entry.date ? 1 : a.entry.date > b.entry.date ? -1 : 0)
      || (a.entry.order ?? 0) - (b.entry.order ?? 0)
      || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
    .map(({ entry }) => ({ date: entry.date, text: entry.text }));
}

export const CHANGELOG: ChangelogEntry[] = sortChangelog(CHANGELOG_FILES);
