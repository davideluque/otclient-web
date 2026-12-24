// @vitest-environment happy-dom

import { afterEach, describe, expect, it } from 'vitest';
import { createChangelogPane } from '../lib/changelogPane';
import { CHANGELOG, CHANGELOG_FILES, sortChangelog } from '../lib/changelog';

afterEach(() => document.body.replaceChildren());

describe('createChangelogPane', () => {
  it('renders every entry grouped under date headers, newest first', () => {
    const entries = [
      { date: '2026-06-10', text: 'Fixed the thing.' },
      { date: '2026-06-10', text: 'Added the other thing.' },
      { date: '2026-06-09', text: 'Earlier work.' },
    ];
    const pane = createChangelogPane(entries);

    const dates = [...document.querySelectorAll('.changelog-date')].map((d) => d.textContent);
    expect(dates).toEqual(['2026-06-10', '2026-06-09']);
    const items = [...document.querySelectorAll('.changelog-item')].map((i) => i.textContent);
    expect(items).toEqual(['Fixed the thing.', 'Added the other thing.', 'Earlier work.']);

    pane.destroy();
    expect(document.querySelector('.changelog-pane')).toBeNull();
  });

  it('opens, closes via ✕ and backdrop, and toggles', () => {
    const pane = createChangelogPane([{ date: '2026-06-10', text: 'x' }]);
    const el = document.querySelector('.changelog-pane') as HTMLElement;

    expect(el.classList.contains('open')).toBe(false);
    pane.open();
    expect(el.classList.contains('open')).toBe(true);

    (document.querySelector('.changelog-card .gp-close') as HTMLButtonElement).click();
    expect(el.classList.contains('open')).toBe(false);

    pane.toggle();
    expect(el.classList.contains('open')).toBe(true);
    // Backdrop click (the pane element itself) closes…
    el.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(el.classList.contains('open')).toBe(false);
    // …but a click inside the card does not.
    pane.open();
    (document.querySelector('.changelog-card') as HTMLElement).click();
    expect(el.classList.contains('open')).toBe(true);

    // Escape closes; the listener only exists while open.
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(el.classList.contains('open')).toBe(false);

    pane.destroy();
  });

  it('the shipped changelog data is well-formed', () => {
    expect(CHANGELOG.length).toBeGreaterThan(0);
    for (const e of CHANGELOG) {
      expect(e.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(e.text.length).toBeGreaterThan(5);
    }
    // Newest first (dates non-increasing).
    const dates = CHANGELOG.map((e) => e.date);
    expect([...dates].sort().reverse()).toEqual(dates);
    // Every entry file is shipped, once.
    expect(CHANGELOG.length).toBe(Object.keys(CHANGELOG_FILES).length);
    const texts = CHANGELOG.map((e) => e.text);
    expect(new Set(texts).size).toBe(texts.length);
  });

  it('names each entry file after its date', () => {
    for (const [path, entry] of Object.entries(CHANGELOG_FILES)) {
      expect(path).toMatch(/^\.\/entries\/\d{4}-\d{2}-\d{2}-[a-z0-9-]+\.ts$/);
      expect(path.slice('./entries/'.length, './entries/'.length + 10)).toBe(entry.date);
      if (entry.order !== undefined) expect(Number.isInteger(entry.order)).toBe(true);
    }
  });

  it('sorts entries by date, then order, then file name', () => {
    const sorted = sortChangelog({
      './entries/2026-01-01-old.ts': { date: '2026-01-01', text: 'old' },
      './entries/2026-01-02-b.ts': { date: '2026-01-02', order: 2, text: 'second' },
      './entries/2026-01-02-a.ts': { date: '2026-01-02', order: 1, text: 'first' },
      './entries/2026-01-02-z.ts': { date: '2026-01-02', text: 'new, unnumbered' },
      './entries/2026-01-02-y.ts': { date: '2026-01-02', text: 'new, unnumbered too' },
    });
    expect(sorted.map((e) => e.text)).toEqual(
      ['new, unnumbered too', 'new, unnumbered', 'first', 'second', 'old']);
    expect(sorted[0]).toEqual({ date: '2026-01-02', text: 'new, unnumbered too' });
  });
});
