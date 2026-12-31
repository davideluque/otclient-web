import { expect, it } from 'vitest';
import { pick, type Player } from '../lib/discover/adventure';
import type { Point } from '../lib/discover/state';

const entry = (id: string, more: Partial<Point> = {}): Point =>
  ({ id, kind: 'place', town: 'Mill Hill', x: 50, y: 60, z: 7, weight: 1, level: 2, been: false, nudge: 'Listen for the sails.', ...more });
const ask = (entries: Point[], more: Partial<Player> = {}) =>
  pick(entries, { city: 'Mill Hill', level: 20, last: null, random: () => 0, ...more })?.id ?? null;
/** Every id that some throw of the dice brings. */
const all = (entries: Point[], more: Partial<Player> = {}) =>
  [...new Set(Array.from({ length: 200 }, (_, i) => ask(entries, { ...more, random: () => i / 200 })))].sort();

it('has nothing to offer once everything is discovered', () => {
  expect(ask([])).toBeNull();
  expect(ask([entry('mill', { been: true })])).toBeNull();
});

it('stays in the city of the player while something is left there', () => {
  const list = [entry('far', { town: 'Copper Bay' }), entry('mill'), entry('barn')];
  expect(all(list)).toEqual(['barn', 'mill']);
  expect(all(list, { city: null })).toEqual(['barn', 'far', 'mill']);
  expect(all([list[0], entry('mill', { been: true })])).toEqual(['far']);
});

it('never repeats the last one while another is left', () => {
  const far = entry('far', { town: 'Copper Bay' });
  expect(all([entry('mill'), entry('barn')], { last: 'mill' })).toEqual(['barn']);
  expect(all([entry('mill'), far], { last: 'mill' })).toEqual(['far']);
  expect(all([entry('mill')], { last: 'mill' })).toEqual(['mill']);
});

it('sends nobody below level 50 to a deadly place', () => {
  const list = [entry('mill'), entry('cave', { marks: ['danger'] })];
  expect(all(list, { level: 49 })).toEqual(['mill']);
  expect(all(list, { level: 50 })).toEqual(['cave', 'mill']);
  expect(all(list, { level: null })).toEqual(['cave', 'mill']);
});

it.each(['key', 'tool', 'pick', 'level', 'quest', 'group', 'unknown'])('leaves out what needs something first: %s', mark => {
  expect(all([entry('mill', { marks: ['once', 'unplayed'] }), entry('cellar', { marks: [mark] })])).toEqual(['mill']);
});

it('leaves out mysteries, places hard to get into and what is there only at times', () => {
  expect(all([entry('mill'), entry('fog', { level: 1 }), entry('vault', { locked: true }), entry('moon', { when: 'At night' })])).toEqual(['mill']);
});

it('gives up one rule at a time: city, danger, needs, times, and mysteries last', () => {
  const list = [
    entry('far', { town: 'Copper Bay' }), entry('cave', { marks: ['danger'] }), entry('cellar', { marks: ['key'] }),
    entry('moon', { when: 'At night' }), entry('fog', { level: 1 }),
  ];
  for (const one of list) {
    expect(all(list)).toEqual([one.id]);
    one.been = true;
  }
  expect(ask(list)).toBeNull();
});

it('goes on with a trail where the player left it', () => {
  const step = (n: number, more = {}) => entry('step' + n, { trail: 'The copper thread', step: n, steps: 3, ...more });
  expect(all([step(3), step(2), step(1)])).toEqual(['step1']);
  expect(all([step(1, { been: true }), step(2), step(3)])).toEqual(['step2']);
});

it('prefers what is most worth the walk: six, two and one of nine', () => {
  const list = [entry('best'), entry('good', { weight: 2 }), entry('small', { weight: 3 })], count: Record<string, number> = {};
  for (let i = 0; i < 9; i++) {
    const id = ask(list, { random: () => i / 9 })!;
    count[id] = (count[id] ?? 0) + 1;
  }
  expect(count).toEqual({ best: 6, good: 2, small: 1 });
  expect(ask([entry('old', { weight: undefined })])).toBe('old');
});
