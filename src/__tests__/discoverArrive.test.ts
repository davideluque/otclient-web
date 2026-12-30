import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { InputPacket } from '../lib/net/common/InputPacket';
import { discover as wire } from '../lib/net/8.6/discover';
import { Discover } from '../lib/discover/state';
import { watchArrivals } from '../lib/discover/arrivals';

const mill = { id: 'mill', kind: 'place', town: 'Mill Hill', x: 50, y: 60, z: 7, weight: 1, level: 2, been: false, nudge: 'Listen for the sails.' };
const quest = { ...mill, id: 'thread', kind: 'quest', x: 80 };
let place = { x: 0, y: 0, z: 7 }, sent: string[], state: Discover, found: string[], stop: () => void;
const page = (points: object[] = [mill, quest]) => state.receive('d1 page ' + JSON.stringify({ rev: 'a', next: null, total: points.length, langs: ['en'], points }));
const story = (id = 'mill', more = {}) => state.receive('d1 reveal ' + JSON.stringify({ id, level: 3, been: true, title: 'The copper sail', story: 'Round it went.', part: 1, parts: 1, ...more }));
const stand = (x: number, y = 60, z = 7) => { place = { x, y, z }; vi.advanceTimersByTime(300); };

beforeEach(() => {
  vi.useFakeTimers();
  sent = []; found = []; place = { x: 0, y: 0, z: 7 };
  state = new Discover(wire, packet => { const p = new InputPacket(packet.toArrayBuffer()); p.getU8(); p.getU8(); sent.push(p.getString()); });
  stop = watchArrivals(state, () => place, point => found.push(point.title!), () => false);
});
afterEach(() => { stop(); state.destroy(); vi.useRealTimers(); });

it('loads the list by itself once the server offers it, and never without', () => {
  vi.advanceTimersByTime(60_000);
  expect(sent).toEqual([]);
  state.receive('can discover-v1');
  vi.advanceTimersByTime(5000);
  expect(sent).toEqual(['d1 list -']);
  page();
  vi.advanceTimersByTime(60_000);
  expect(sent).toHaveLength(1);
});

it('asks once on arriving within one tile, says it once and remembers the visit', () => {
  state.receive('can discover-v1'); vi.advanceTimersByTime(5000); page();
  stand(52); stand(51, 60, 6);
  expect(sent).toHaveLength(1);
  stand(51, 61);
  vi.advanceTimersByTime(2000);
  expect(sent.slice(1)).toEqual(['d1 hint mill 3']);
  story();
  expect(found).toEqual(['The copper sail']);
  expect(state.points.get('mill')).toMatchObject({ been: true, level: 3, title: 'The copper sail' });
  stand(10); stand(50);
  expect(sent).toHaveLength(2);
  expect(found).toHaveLength(1);
});

it('counts three tiles at the start of a quest', () => {
  state.receive('can discover-v1'); vi.advanceTimersByTime(5000); page();
  stand(84);
  expect(sent).toHaveLength(1);
  stand(83, 57);
  expect(sent.at(-1)).toBe('d1 hint thread 3');
});

it('counts as many tiles as the server says', () => {
  vi.advanceTimersByTime(3500);
  state.receive('can discover-v1');
  vi.advanceTimersByTime(3500);
  page([{ ...mill, kind: 'npc', tiles: 3 }, { ...quest, tiles: 1 }]);
  stand(77);
  expect(sent).toHaveLength(1);
  stand(53);
  expect(sent.at(-1)).toBe('d1 hint mill 3');
  story();
  expect(state.latest).toBe('mill');
});

it('says nothing when the server does not count it, and asks again only after coming back', () => {
  state.receive('can discover-v1'); vi.advanceTimersByTime(5000); page();
  stand(50);
  state.receive('d1 reveal ' + JSON.stringify({ id: 'mill', no: 'go-there' }));
  vi.advanceTimersByTime(5000);
  expect(sent).toHaveLength(2);
  stand(10); stand(50);
  expect(sent).toHaveLength(3);
  expect(found).toEqual([]);
});

it('tries again by itself when the server says later, but not for ever when it is silent', () => {
  state.receive('can discover-v1'); vi.advanceTimersByTime(5000); page();
  stand(50);
  state.receive('d1 reveal ' + JSON.stringify({ id: 'mill', no: 'later' }));
  vi.advanceTimersByTime(10_500);
  expect(sent).toHaveLength(3);
  story();
  expect(found).toHaveLength(1);
  const before = sent.length;
  stand(80);
  vi.advanceTimersByTime(300_000);
  expect(sent.length - before).toBe(1);
});

it('leaves an open page alone', () => {
  state.receive('can discover-v1'); vi.advanceTimersByTime(5000); page();
  const drawn = vi.fn();
  state.changed = drawn;
  stand(50);
  expect(sent).toHaveLength(1);
  expect(drawn).not.toHaveBeenCalled();
  state.changed = undefined;
  stand(50);
  expect(sent).toHaveLength(2);
});

it('gives up loading the list after a few silent tries', () => {
  state.receive('can discover-v1');
  vi.advanceTimersByTime(600_000);
  expect(sent.length).toBeGreaterThan(1);
  expect(sent.length).toBeLessThan(6);
});

it('tells nothing after the character has left', () => {
  state.receive('can discover-v1'); vi.advanceTimersByTime(5000); page();
  stand(50);
  state.destroy();
  story();
  vi.advanceTimersByTime(60_000);
  expect(found).toEqual([]);
  expect(sent).toHaveLength(2);
});
