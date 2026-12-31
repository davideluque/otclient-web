// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { groupPlaces } from '../lib/discover/state';
import { bindCombatModes } from '../lib/jamera/combatModesBinding';
import { GameClient } from '../lib/net/common/GameClient';
import { InputPacket } from '../lib/net/common/InputPacket';
import { OutputPacket } from '../lib/net/common/OutputPacket';
import { resolveProtocolProfile } from '../lib/net/createProtocol';

const offer = 'can discover-v1', loot = 'can loot-nearby';
const mill = { id: 'm', kind: 'book', town: 'Mill Hill', x: 17, y: 29, z: 2, weight: 1,
  level: 3, been: true, title: 'The quiet sail', nudge: 'Count the sails.' };
const mystery = { ...mill, id: 'p', level: 1, been: false, kind: 'something', nudge: undefined, title: undefined };
const page = (fields = {}) => 'd1 page ' + JSON.stringify({
  rev: 'a', points: [mill, mystery], next: null, total: 2, langs: ['en', 'es'], ...fields,
});
const reveal = (fields = {}) => 'd1 reveal ' + JSON.stringify({
  id: 'm', level: 3, been: true, title: mill.title, story: 'Una vez', part: 1, parts: 1, ...fields,
});
const later = 'd1 page {"no":"later"}';

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

function session(profile = '860') {
  const protocol = resolveProtocolProfile(profile).createGameProtocol();
  const client = new GameClient('', {}, protocol), dispatcher = client.getDispatcher();
  const sent: string[] = [];
  const send = vi.spyOn(client, 'send').mockImplementation(packet => {
    const input = new InputPacket(packet.toArrayBuffer());
    if (input.getU8() === 0x32) {
      expect(input.getU8()).toBe(70);
      sent.push(input.getString());
      expect(input.bytesLeft).toBe(0);
    }
    return true;
  });
  const enter = () => {
    protocol.registerWireSkips(dispatcher);
    return bindCombatModes(client);
  };
  const modes = enter();
  function receive(channel: number, ...messages: string[]) {
    const out = new OutputPacket();
    for (const message of messages) {
      out.addU8(0x32); out.addU8(channel); out.addString(message);
    }
    const next = vi.fn();
    dispatcher.on(5, next);
    out.addU8(5);
    dispatcher.dispatch(new InputPacket(out.toArrayBuffer()));
    expect(next).toHaveBeenCalledOnce();
  }
  const reply = (...messages: string[]) => receive(70, ...messages);
  return { modes, state: modes.discover!, enter, sent, receive, reply, send };
}

it.each(['760', '761'])('has no Discover or query on %s', profile => {
  const { modes, sent } = session(profile);
  expect(modes.discover).toBeUndefined();
  expect(sent).toEqual([]);
});

it.each([
  [loot, 'end', offer], [offer, 'end', loot], [loot, 'end', 'unknown'], [offer, 'end', 'unknown'],
])('shares one get and reads %s, unrelated messages and %s then %s', (first, end, last) => {
  const { modes, reply, state, sent, receive, send } = session('860-canary');
  receive(71, offer, loot);
  reply(offer + ' ', 'Can discover-v1', 'can  discover-v1', '\uFEFF' + offer, loot + ' ', page());
  expect(modes.canLootNearby).toBe(false);
  expect(state.offered).toBe(false);
  state.load();
  reply(first, page(), 'd1 reveal {', end, reveal(), last);
  expect(state.offered).toBe([first, last].includes(offer));
  expect(modes.canLootNearby).toBe([first, last].includes(loot));
  expect(state.points.size).toBe(0);
  expect(sent).toEqual(['get']);
  if (modes.canLootNearby) {
    modes.lootNearby();
    expect([...send.mock.calls.at(-1)![0].toUint8Array()]).toEqual([0x8f, 2]);
  }
});

function opened(spanish = false) {
  const t = session();
  t.reply(offer);
  t.state.load(spanish);
  return t;
}

it('joins pages by id, keeps the latest visit and reads a full 3500 UTF-8 bytes', () => {
  const { state, sent, reply } = opened(true);
  state.load();
  state.hint('m', 3);
  reply(page({ points: [mystery], next: 'abc-9' }));
  expect(sent).toEqual(['get', 'd1 list - es', 'd1 list abc-9 es']);
  const build = (nudge: string) => page({ points: [mill, { ...mystery, level: 2, nudge, lang: 'es' }] });
  const nudge = '¡Mira, un río! ' + 'x'.repeat(3500 - new TextEncoder().encode(build('¡Mira, un río! ')).length);
  reply(build(nudge), loot);
  expect(state.points.size).toBe(2);
  expect(state.points.get('p')?.nudge).toBe(nudge);
  expect(state.status).toBe('ready');
  state.hint('m', 3);
  reply(reveal());
  expect(sent.at(-1)).toBe('d1 hint m 3 es');
  expect(state.story).toBe('Una vez');
});

it('ignores malformed JSON, invalid point fields, page types and unrelated or invalid reveals', () => {
  const { state, sent, reply } = opened();
  reply('d1 page null', 'd1 page [', 'd1 page []', 'd1 Page {}', 'd1 page "x"');
  for (const bad of [{ next: 1 }, { points: {} }, { points: [null] }, { total: '2' }, { rev: 5 }, { langs: [1] }]) reply(page(bad));
  for (const bad of [{id: 5}, {town: []}, {kind: null}, {x:'1'}, {z:null}, {weight:4}, {level:'3'}, {been:1},
    {title:3}, {nudge:{}}, {alone:'true'}, {warnings:[false]}, {played:false}, {lang:1}, {place:null}]) {
    reply(page({ points: [{ ...mill, ...bad }, mystery] }));
  }
  expect(state.status).toBe('loading');
  expect(state.points.size).toBe(0);
  reply(page({ future: true }));
  state.hint('m', 3);
  reply('d1 reveal null', 'd1 reveal []', 'd1 reveal {', page(), 'd1 reveal {"id":"p","no":"later"}');
  for (const bad of [{id:'p'}, {been:false}, {part:0}, {part:2}, {parts:'1'}, {parts:0.5}, {story:[]}, {title:0}]) reply(reveal(bad));
  expect(state.story).toBeUndefined();
  expect(state.status).toBe('loading');
  expect(sent).toEqual(['get', 'd1 list -', 'd1 hint m 3']);
  reply(reveal());
  expect(state.story).toBe('Una vez');
});

it('keeps the marks of the warnings only when there is one for each', () => {
  const warnings = ['Mind the step.', 'Bring a lamp.'], marks = ['danger', 'tool'];
  for (const [given, kept] of [[marks, marks], [['danger'], undefined], [['danger', 7], undefined], ['danger', undefined], [null, undefined]]) {
    const { state, reply } = opened();
    reply(page({ points: [{ ...mill, warnings, marks: given }, { ...mystery, marks }] }));
    expect(state.status).toBe('ready');
    expect(state.points.get('m')).toMatchObject({ warnings });
    expect(state.points.get('m')!.marks).toEqual(kept);
    expect(state.points.get('p')!.marks).toBeUndefined();
  }
});

it('reads the extras of newer lists, and a mistake there costs only itself', () => {
  const { state, reply } = session();
  reply(offer);
  state.load();
  const towns = [{ name: 'Mill Hill', x: 10, y: 20, z: 7 }];
  reply(page({ points: [{ ...mill, teaser: 'No wind', place: 'Old Mill', locked: true, mission: true, tiles: 3 },
    { ...mystery, teaser: 7, locked: 'yes', mission: 1, tiles: -1 }], towns }));
  expect(state.status).toBe('ready');
  expect(state.points.get('m')).toMatchObject({ teaser: 'No wind', place: 'Old Mill', locked: true, mission: true, tiles: 3 });
  expect(Object.keys(state.points.get('p')!)).not.toEqual(expect.arrayContaining(['teaser']));
  expect(state.points.get('p')).not.toHaveProperty('tiles');
  expect(state.points.get('p')).not.toHaveProperty('locked');
  expect(state.towns).toEqual(towns);
  // A page without the towns, as a second one is, keeps them.
  state.load();
  reply(page({ towns: [{ name: 'Mill Hill' }] }));
  expect(state.towns).toEqual(towns);
});

it('keeps up to 40 characters of opening times independently of trail steps', () => {
  const { state, reply } = opened();
  const step = { trail: '<The lamp>', step: 2, steps: 2 };
  const limit = '🌙'.repeat(40);
  reply(page({ points: [{ ...mill, ...step, when: limit }, { ...mystery, when: 'At night' }] }));
  expect(state.points.get('m')).toMatchObject({ ...step, when: limit });
  expect(state.points.get('p')!.when).toBe('At night');
  for (const when of ['', '   ', null, 3, 'x'.repeat(41)]) {
    state.load();
    reply(page({ points: [{ ...mill, ...step, when }, mystery] }));
    expect(state.status).toBe('ready');
    expect(state.points.get('m')).toMatchObject(step);
    expect(state.points.get('m')).not.toHaveProperty('when');
  }
});

it('drops all three parts of a bad trail step without losing the time or the list', () => {
  const { state, reply } = session();
  reply(offer);
  for (const bad of [{ trail: undefined }, { trail: 1 }, { trail: '' }, { step: undefined }, { steps: undefined },
    { step: 0 }, { step: -1 }, { step: 1.5 }, { step: '1' }, { step: 3 }, { steps: 0 }, { steps: 2.5 }, { steps: 2 ** 53 }]) {
    state.load();
    const point = { ...mystery, when: 'At dawn' };
    reply(page({ points: [mill, { ...point, trail: 'The wind', step: 1, steps: 2, ...bad }] }));
    expect(state.status).toBe('ready');
    expect(state.points.get('p')).toEqual(point);
    expect(state.points.get('m')).toEqual(mill);
  }
});

it('groups two trails at their first place in town and orders their steps across pages and towns', () => {
  const { state, reply } = opened();
  const wind = { ...mystery, trail: mill.town, steps: 4 };
  const water = { ...mystery, trail: 'Ripple', steps: 2 };
  reply(page({ total: 7, next: 'more', points: [
    { ...wind, id: 'w4', step: 4, been: true, level: 3 }, mystery, { ...water, id: 'r2', step: 2 },
  ] }), page({ total: 7, points: [
    { ...wind, id: 'w1', step: 1, town: 'Pin Dock', been: true, level: 3 },
    { ...water, id: 'r1', step: 1 }, { ...wind, id: 'w3', step: 3 },
    { ...wind, id: 'w2', step: 2 },
  ] }));
  const { towns, trails, inTown } = groupPlaces(state.points.values());
  expect(towns.get(mill.town)).toHaveLength(6);
  expect(trails.get(mill.town)!.map(p => p.id)).toEqual(['w1', 'w2', 'w3', 'w4']);
  expect(trails.get(mill.town)!.filter(p => p.been)).toHaveLength(2);
  expect(inTown(mill.town, false).map(group => group.map(p => p.id))).toEqual([['w2', 'w3'], ['p'], ['r1', 'r2']]);
  expect(inTown(mill.town, true).map(group => group.map(p => p.id))).toEqual([['w4']]);
  expect(inTown('Pin Dock', false)).toEqual([]);
});

it('restarts on a changed revision or mismatched count at most twice', () => {
  const { state, sent, reply } = opened();
  reply(page({ next: 'b' }), page({ rev: 'b' }), page({ points: [mill] }), page({ points: [mystery] }));
  expect(sent).toEqual(['get', 'd1 list -', 'd1 list b', 'd1 list -', 'd1 list -']);
  expect(state.points.size).toBe(0);
  expect(state.status).toBe('retry');
});

it('retries the same cursor and hint only after ten seconds, then refreshes a new visit', () => {
  const { state, sent, reply } = opened(true);
  reply(page({ points: [mill], next: 'b' }), later);
  const retry = (command: string) => {
    const count = sent.length;
    expect(state.status).toBe('later');
    vi.advanceTimersByTime(9999);
    state.retry();
    state.load();
    expect(sent).toHaveLength(count);
    vi.advanceTimersByTime(1);
    state.retry();
    expect(sent.slice(count)).toEqual([command]);
  };
  retry('d1 list b es');
  reply(page({ points: [mystery] }));
  expect(state.points.size).toBe(2);
  state.hint('p', 2);
  reply('d1 reveal {"id":"p","no":"later"}');
  retry('d1 hint p 2 es');
  reply('d1 reveal {"id":"p","level":2,"been":true,"nudge":"Río"}');
  expect(sent.at(-1)).toBe('d1 list - es');
  expect(state.status).toBe('loading');
});

it('joins out-of-order parts without a separator, discards incomplete stories and times out lists', () => {
  const { state, reply, sent } = opened();
  vi.advanceTimersByTime(8000);
  expect(state.status).toBe('retry');
  state.retry();
  reply(page());
  state.hint('m', 3);
  const second = reveal({ part: 2, parts: 2, story: 'ñal.' });
  reply(second, second);
  vi.advanceTimersByTime(7999);
  expect(state.status).toBe('loading');
  vi.advanceTimersByTime(1);
  expect(state.status).toBe('retry');
  state.retry();
  reply(reveal({ parts: 2, story: 'Otra se' }));
  expect(state.story).toBeUndefined();
  reply(second);
  expect(state.story).toBe('Otra señal.');
  expect(sent).toEqual(['get','d1 list -','d1 list -','d1 hint m 3','d1 hint m 3']);
  state.hint('m', 3);
  expect(state.story).toBeUndefined();
  state.hint('m', 3);
  reply(second, reveal({ parts: 2, story: 'La se' }));
  expect(state.story).toBe('La señal.');
});

it('clears the session and outstanding work on leaving for another character', () => {
  const { state, reply, enter, sent } = opened();
  reply(page(), loot);
  state.hint('m', 3);
  reply(reveal({ parts: 2 }));
  state.destroy();
  expect(state.offered).toBe(false);
  expect(state.points.size).toBe(0);
  expect(vi.getTimerCount()).toBe(0);
  const next = enter();
  reply(reveal());
  expect(next.canLootNearby).toBe(false);
  expect(next.discover?.offered).toBe(false);
  expect(next.discover?.story).toBeUndefined();
  expect(sent).toEqual(['get', 'd1 list -', 'd1 hint m 3', 'get']);
});

it('stays quiet for unvisited stories, validates hints and preserves progress', () => {
  const { state, reply, sent } = opened();
  reply(page());
  state.hint('p', 3);
  expect(state.status).toBe('go-there');
  expect(sent).toEqual(['get', 'd1 list -']);
  state.hint('p', 2);
  const hint = (fields = {}) => 'd1 reveal ' + JSON.stringify({
    id: 'p', level: 2, been: false, nudge: 'Find the copper nail.', warnings: ['Mind the step.'], ...fields,
  });
  reply(hint({warnings:[null]}), hint({nudge:1}), hint({been:'false'}), hint({lang:2}), hint({id:'m'}));
  expect(state.status).toBe('loading');
  reply(hint());
  expect(state.points.get('p')).toMatchObject({level:2, nudge:'Find the copper nail.', warnings:['Mind the step.']});
  state.hint('m', 2);
  reply(hint({id:'m'}));
  expect(state.points.get('m')).toEqual(mill);
  state.hint('m', 3);
  reply('d1 reveal {"id":"","no":"unknown"}');
  expect(state.status).toBe('unknown');
});
