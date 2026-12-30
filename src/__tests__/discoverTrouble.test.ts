// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { bindCombatModes } from '../lib/jamera/combatModesBinding';
import { resolveProtocolProfile } from '../lib/net/createProtocol';
import { GameClient } from '../lib/net/common/GameClient';
import { Discover } from '../lib/discover/state';
import { choices, discover } from '../lib/net/8.6/discover';
import { InputPacket } from '../lib/net/common/InputPacket';

const well = { id: 'well', kind: 'place', town: 'Cinder Vale', weight: 1, x: 16, y: 25, z: 7,
  level: 3, been: true, title: 'The dry well', nudge: 'Count the buckets.' };
const stone = { ...well, id: 'stone', x: 24, title: 'The hollow stone' };
const page = (fields = {}) => 'd1 page ' + JSON.stringify({
  rev: 'r', next: null, total: 1, points: [well], langs: ['en', 'es'], ...fields,
});
const part = (fields = {}) => 'd1 reveal ' + JSON.stringify({
  id: well.id, level: 3, been: true, title: well.title, story: 'Rain.', part: 1, parts: 1, ...fields,
});

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

function open(spanish = false) {
  const sent: string[] = [];
  const state = new Discover(discover, packet => {
    const input = new InputPacket(packet.toArrayBuffer());
    input.skip(2);
    sent.push(input.getString());
  });
  state.receive('can discover-v1');
  state.load(spanish);
  return { state, sent, reply: state.receive };
}

it.each(['repeating', 'changing'])('stops a %s cursor that never adds a place', mode => {
  const { state, reply, sent } = open();
  // Each response arrives before the timeout. A server can keep this up even at a very low rate.
  for (let i = 0; i < 50; i++) {
    vi.advanceTimersByTime(1000);
    reply(page({ next: mode === 'repeating' ? 'again' : String(i), total: 2 }));
  }
  expect(state.status).toBe('retry');
  const count = sent.length;
  vi.advanceTimersByTime(10000);
  expect(sent).toHaveLength(count);
  state.retry();
  expect(sent.at(-1)).toBe('d1 list -');
});

it('keeps a visit when a stale row overlaps the next page', () => {
  const { state, reply } = open();
  reply(page({ next: 'more', total: 2 }));
  const old = { ...well, been: false, level: 2, title: undefined };
  reply(page({ points: [old, stone], total: 2 }));
  expect(state.status).toBe('ready');
  expect(state.points.get(well.id)).toMatchObject({ been: true, level: 3, title: well.title });
});

it('ignores a duplicate Spanish page during an English refresh', () => {
  const { state, reply, sent } = open(true);
  const spanish = page({ points: [{ ...well, lang: 'es', nudge: 'Cuenta los cubos.' }] });
  reply(spanish);
  state.load(false);
  expect(sent.at(-1)).toBe('d1 list -');
  reply(spanish);
  reply(page());
  expect(state.points.get(well.id)?.nudge).toBe(well.nudge);
});

it('does not splice a late Spanish part into an English story', () => {
  const { state, reply, sent } = open(true);
  reply(page()); // An untranslated nudge is legal.
  state.hint(well.id, 3);
  reply(part({ parts: 2, lang: 'es', story: 'Una nube' }));
  vi.advanceTimersByTime(8000);
  expect(state.status).toBe('retry');
  state.load(false);
  reply(page());
  state.hint(well.id, 3);
  expect(sent.at(-1)).toBe('d1 hint well 3');
  reply(part({ parts: 2, part: 2, lang: 'es', story: ' gris.' }));
  reply(part({ parts: 2, story: 'A grey' }));
  reply(part({ parts: 2, part: 2, story: ' cloud.' }));
  expect(state.story).toBe('A grey cloud.');
});

it('accepts English fallback after two story delays without reusing fragments', () => {
  const { state, reply, sent } = open(true);
  reply(page());
  state.hint(well.id, 3);
  for (let i = 0; i < 2; i++) {
    reply(part({ parts: 2, story: 'Discarded' }));
    reply('d1 reveal ' + JSON.stringify({ id: well.id, no: 'later' }));
    vi.advanceTimersByTime(9999);
    state.retry();
    expect(state.status).toBe('later');
    vi.advanceTimersByTime(1);
    state.retry();
  }
  expect(sent).toEqual(['d1 list - es', ...Array(3).fill('d1 hint well 3 es')]);
  reply(part({ parts: 2, part: 2, story: ' wind.' }));
  expect(state.story).toBeUndefined();
  reply(part({ parts: 2, story: 'Cold' }));
  expect(state.story).toBe('Cold wind.');
});

it('does not rearm the retired character through the shared dispatcher', () => {
  const protocol = resolveProtocolProfile('860').createGameProtocol();
  const client = new GameClient('', {}, protocol);
  vi.spyOn(client, 'send').mockReturnValue(true);
  const dispatcher = client.getDispatcher();
  const offer = () => dispatcher.dispatch(new InputPacket(choices('can discover-v1').toArrayBuffer()));
  const old = bindCombatModes(client).discover!;
  offer();
  old.load();
  old.destroy(); // onLeaveGame, before the next character binds its own handlers
  expect(vi.getTimerCount()).toBe(0);
  expect(old.offered).toBe(false);
  offer();
  expect(old.offered).toBe(false);
});
