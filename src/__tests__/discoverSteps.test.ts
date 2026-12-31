// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
<<<<<<< HEAD
import { forgetFound, openDiscover, tellFound } from '../lib/discover/page';
=======
import { openDiscover } from '../lib/discover/page';
>>>>>>> origin/main
import { Discover, type Point } from '../lib/discover/state';
import { discover } from '../lib/net/8.6/discover';
import { InputPacket } from '../lib/net/common/InputPacket';

vi.mock('../lib/discover/pictures', () => ({ picture: () => document.createElement('canvas') }));

const step = (n: number, fields = {}): Point => ({ id: 's' + n, kind: 'place', town: 'Mill Hill', trail: 'The long rope', step: n, steps: 4,
  x: 10 + n, y: 20, z: 7, weight: 1, level: 1, been: false, teaser: 'Knot ' + n, ...fields });
const seen = (n: number) => step(n, { level: 3, been: true, title: 'Knot ' + n + ', untied' });
const CALL = 'Somebody pulls at the other end.';
const page = (points: Point[], fields = {}) => 'd1 page ' + JSON.stringify({ rev: 'a', next: null, total: points.length, langs: ['en'], points, ...fields });
const told = (fields = {}) => 'd1 reveal ' + JSON.stringify({ id: 's1', level: 3, been: true, title: 'Knot 1, untied', story: 'A knot.', part: 1, parts: 1, ...fields });

let sent: string[], state: Discover;
beforeEach(() => {
  vi.useFakeTimers();
  document.body.innerHTML = '';
  sent = [];
  state = new Discover(discover, packet => {
    const input = new InputPacket(packet.toArrayBuffer());
    input.getU8(); input.getU8();
    sent.push(input.getString());
  });
  state.receive('can discover-v1');
});
<<<<<<< HEAD
afterEach(() => { forgetFound(); state.destroy(); vi.useRealTimers(); });
=======
afterEach(() => { state.destroy(); vi.useRealTimers(); });
>>>>>>> origin/main
const text = () => document.querySelector('.discover')!.textContent;
const read = () => { state.load(); state.receive(page([seen(1)])); state.hint('s1', 3); sent.length = 0; };

it('shows the call under the story and brings the opened step without closing it', () => {
  openDiscover(state);
  state.receive(page([seen(1)]));
  document.querySelectorAll<HTMLElement>('.gp-tabs button')[1].click();
  state.hint('s1', 3);
  sent.length = 0;
  state.receive(told({ opened: 's2', call: CALL }));
  expect(sent).toEqual(['d1 list -']);
  expect(document.querySelector('.call')!.textContent).toBe(CALL);
  expect(document.querySelector('.story')!.textContent).toBe('A knot.');
  expect(text()).not.toContain('Loading');
  state.receive(page([seen(1), step(2)]));
  expect(state.points.has('s2')).toBe(true);
  expect(document.querySelector('.story')!.textContent).toBe('A knot.');
  expect(text()).toContain('1 of 4 found');
  expect(sent).toHaveLength(1);
  document.querySelector<HTMLElement>('.city button')!.click();
  expect(text()).toContain('3 to discover');
});

it('asks for nothing when the opened step is there, or none opened', () => {
  state.load();
  state.receive(page([seen(1), step(2)]));
  state.hint('s1', 3);
  sent.length = 0;
  state.receive(told({ opened: 's2', call: CALL }));
  expect(state.call).toBe(CALL);
  state.hint('s1', 3);
  expect(state.call).toBeUndefined();
  state.hint('s1', 3);
  state.receive(told());
  expect(state.call).toBeUndefined();
  expect(sent).toEqual(['d1 hint s1 3']);
});

it('hands the call on when the character finds the step', () => {
  const found = vi.fn();
  state.found = found;
  state.load();
  state.receive(page([step(1)]));
  state.visit('s1');
  state.receive(told({ part: 1, parts: 2, opened: 's2', call: CALL }));
  expect(found).not.toHaveBeenCalled();
  state.receive(told({ part: 2, parts: 2, opened: 's2', call: CALL }));
  expect(found).toHaveBeenCalledWith(expect.objectContaining({ id: 's1', been: true }), CALL);
  expect(sent[sent.length - 1]).toBe('d1 list -');
});

it.each([{ opened: 's2' }, { call: CALL }, { opened: 's2', call: 'x'.repeat(131) }, { opened: 2, call: CALL }, { opened: 's2', call: ' ' }])(
  'leaves out %j and still tells the story', fields => {
    read();
    state.receive(told(fields));
    expect(state.story).toBe('A knot.');
    expect(state.call).toBeUndefined();
    expect(sent).toEqual([]);
  });

it('lets a question of the player go first and fetches the list after it', () => {
  read();
  state.receive(told({ opened: 's2', call: CALL }));
  state.hint('s1', 3); // Closes it.
  state.hint('s1', 3);
  state.receive(page([seen(1), step(2)])); // Too late: it no longer counts.
  expect(state.status).toBe('loading');
  state.receive(told());
  expect(state.story).toBe('A knot.');
  vi.advanceTimersByTime(1000);
  expect(sent).toEqual(['d1 list -', 'd1 hint s1 3', 'd1 list -']);
  state.receive(page([seen(1), step(2)]));
  expect(state.points.has('s2')).toBe(true);
});

it('goes through all pages, and keeps the old list and the story when they do not fit together', () => {
  read();
  state.receive(told({ opened: 's2', call: CALL }));
  state.receive(page([seen(1)], { next: 'p1', total: 2 }));
  state.receive(page([step(2)], { rev: 'b', total: 2 }));
  expect([...state.points.keys()]).toEqual(['s1']);
  expect([state.story, state.status]).toEqual(['A knot.', 'ready']);
  vi.advanceTimersByTime(10000);
  state.receive(page([seen(1)], { next: 'p1', total: 2 }));
  state.receive(page([step(2)], { total: 2 }));
  expect(sent).toEqual(['d1 list -', 'd1 list p1', 'd1 list -', 'd1 list p1']);
  expect([...state.points.keys()]).toEqual(['s1', 's2']);
});

it('gives up quietly when the server does not answer', () => {
  read();
  state.receive(told({ opened: 's2', call: CALL }));
  vi.advanceTimersByTime(600_000);
  expect(sent).toHaveLength(5);
  expect([state.story, state.status]).toEqual(['A knot.', 'ready']);
  state.destroy();
  vi.advanceTimersByTime(600_000);
  expect(sent).toHaveLength(5);
});
<<<<<<< HEAD

it('shows two finds at one spot one after the other, and none of them over the page', () => {
  const popup = () => document.querySelector('.gp-popup')?.textContent ?? '';
  tellFound(seen(1), false, CALL);
  tellFound(seen(2), false);
  vi.advanceTimersByTime(11_900);
  expect(popup()).toContain('Knot 1, untied');
  expect(popup()).toContain(CALL);
  vi.advanceTimersByTime(200);
  expect(popup()).toContain('Knot 2, untied');
  expect(popup()).not.toContain(CALL);
  vi.advanceTimersByTime(6000);
  expect(popup()).toBe('');
  tellFound(seen(1), false, CALL);
  tellFound(seen(2), false);
  vi.advanceTimersByTime(100);
  openDiscover(state);
  vi.advanceTimersByTime(30_000);
  expect(popup()).toBe('');
});
=======
>>>>>>> origin/main
