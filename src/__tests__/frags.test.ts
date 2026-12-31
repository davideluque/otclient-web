// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { GameWorld } from '../lib/GameWorld';
import { countFrags, duration, type Frags } from '../lib/frags/state';
import { bindCombatModes } from '../lib/jamera/combatModesBinding';
import { GameClient } from '../lib/net/common/GameClient';
import { InputPacket } from '../lib/net/common/InputPacket';
import { OutputPacket } from '../lib/net/common/OutputPacket';
import { resolveProtocolProfile } from '../lib/net/createProtocol';

const protocol = resolveProtocolProfile('860').createGameProtocol();
const { parse } = protocol.frags!;
const example = 'kills 4 80100 3 3 3 5 4 10 1 3;300:Kelvar Swift;4000:Bram Holt;7000:Kelvar Swift;900000:Mira Fenn';
const empty = 'kills 0 0 0 3 0 5 0 10 1 3';

it('reads the offer, a wait and the whole list, keeping repeated names, spaces and colons', () => {
  expect(parse('can kills')).toBe('offer');
  expect(parse('kills later')).toBe('later');
  expect(parse(example)).toEqual({
    skull: 'Red', seconds: 80100, day: 3, dayLimit: 3, week: 3, weekLimit: 5, month: 4, monthLimit: 10,
    redDays: 1, blackDays: 3, kills: [
      { ago: 300, name: 'Kelvar Swift' }, { ago: 4000, name: 'Bram Holt' },
      { ago: 7000, name: 'Kelvar Swift' }, { ago: 900000, name: 'Mira Fenn' },
    ],
  });
  expect(parse(empty)).toMatchObject({ skull: undefined, kills: [] });
  expect(parse(empty.replace('kills 0', 'kills 2') + ';0:A: B')).toMatchObject({ skull: undefined, kills: [{ ago: 0, name: 'A: B' }] });
  expect(parse(empty + ';0:A'.repeat(100))).toBeDefined();
  expect(resolveProtocolProfile('761').createGameProtocol().frags).toBeUndefined();
});

it('drops the entire answer for any bad number, missing field, broken entry or overlong list', () => {
  for (const bad of ['', '-1', '+1', '1.1', '0x10', '1e2', 'Infinity', '9007199254740992']) {
    for (let i = 1; i <= 10; i++) {
      const fields = empty.split(' ');
      fields[i] = bad;
      expect(parse(fields.join(' '))).toBeUndefined();
    }
    expect(parse(example + ';' + bad + ':Last')).toBeUndefined();
  }
  for (const limit of ['3', '5', '10']) expect(parse(empty.replace(' ' + limit + ' ', ' 0 '))).toBeUndefined();
  for (const bad of ['can kills ', 'kills later ', empty.slice(0, -2), empty + ' 1', empty + ';0:A'.repeat(101),
    example + ';', example + ';42', example + ';42:']) expect(parse(bad)).toBeUndefined();
});

it('counts to red, then twice the limits for black and has no further target', () => {
  const answer = parse(example) as Frags;
  const red = countFrags(answer, 0);
  expect(red.target).toBe('black');
  expect(red.rows.map(r => [r.count, r.limit, r.left, r.next])).toEqual([
    [3, 6, 3, 79400], [3, 10, 7, 597800], [4, 20, 16, 1692000],
  ]);
  const white = countFrags({ ...answer, skull: 'White' }, 0);
  expect(white.target).toBe('red');
  expect(white.rows.map(r => r.left)).toEqual([0, 2, 6]);
  expect(countFrags({ ...answer, skull: 'Black' }, 0).target).toBeUndefined();
  expect(duration(59, Math.ceil)).toBe('less than a minute');
  expect(duration(119)).toBe('1 minute');
  expect(duration(3601, Math.ceil)).toBe('2 hours');
  expect(duration(259200)).toBe('3 days');
});

it('stops counting at each boundary, keeping the server totals for kills outside the list', () => {
  const answer = parse('kills 0 0 1 3 2 5 3 10 1 3;86399:A;604799:B;2591999:C') as Frags;
  expect(countFrags(answer, 0).rows.map(r => r.next)).toEqual([1, 1, 1]);
  const after = countFrags(answer, 1);
  expect(after.rows.map(r => [r.count, r.next])).toEqual([[0, undefined], [1, 518400], [2, 1987200]]);
  expect(after.kills.map(k => k.counts)).toEqual(['week, month', 'month']);
  expect(countFrags({ ...answer, month: 101 }, 1).rows[2].count).toBe(100);
});

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => {
  document.querySelector<HTMLButtonElement>('.frags .gp-close')?.click();
  vi.useRealTimers();
});

function session() {
  const client = new GameClient('', {}, protocol), dispatcher = client.getDispatcher();
  const world = new GameWorld(protocol);
  world.registerHandlers(dispatcher);
  world.playerCreatureId = 1;
  for (const id of [1, 2]) world['creatures'].set(id, {
    id, name: 'Player', x: id, y: 1, z: 7, direction: 2, speed: 220, health: 100, lightLevel: 0, lightColor: 0,
    outfit: { lookType: 1, head: 0, body: 0, legs: 0, feet: 0 },
  });
  const sent: string[] = [];
  vi.spyOn(client, 'send').mockImplementation(packet => {
    const input = new InputPacket(packet.toArrayBuffer());
    if (input.getU8() === 0x32) {
      expect(input.getU8()).toBe(70);
      sent.push(input.getString());
      expect(input.bytesLeft).toBe(0);
    }
    return true;
  });
  const frags = bindCombatModes(client).frags!;
  function reply(text: string, channel = 70) {
    const out = new OutputPacket();
    out.addU8(0x32); out.addU8(channel); out.addString(text);
    dispatcher.dispatch(new InputPacket(out.toArrayBuffer()));
  }
  function skull(id: number, code: number) {
    const out = new OutputPacket();
    out.addU8(protocol.serverOpcodes.CreatureSkull); out.addU32(id); out.addU8(code);
    dispatcher.dispatch(new InputPacket(out.toArrayBuffer()));
  }
  return { sent, skull, reply, frags, open: () => frags.open(world, () => null) };
}

it('asks on opening and only on a change of the player’s own skull while open', () => {
  const { sent, skull, reply, open, frags } = session();
  reply('can kills', 71);
  reply('can kills ');
  open();
  expect(document.querySelector('.frags')).toBeNull();
  reply('can kills');
  skull(1, 3);
  expect(sent).toEqual(['get']);
  open();
  reply('kills 3 0 1 3 1 5 1 10 1 3;86390:<b>A</b>');
  const list = document.querySelector<HTMLElement>('.frags .gp-list')!;
  expect(list.querySelector('.kill strong')?.textContent).toBe('<b>A</b>');
  expect(list.querySelector('b')).toBeNull();
  expect(list.textContent).toContain('counts for day, week, month');
  list.scrollTop = 42;
  vi.advanceTimersByTime(30000);
  expect(list.scrollTop).toBe(42);
  expect(list.textContent).toContain('counts for week, month');
  expect(list.textContent).toContain('0 of 3');
  skull(2, 4);
  skull(1, 3);
  expect(sent).toEqual(['get', 'kills']);
  skull(1, 4);
  reply(example);
  expect(list.textContent).toContain('Red skull · 22 hours left');
  expect(list.textContent).toContain('3 of 6');
  vi.advanceTimersByTime(930000);
  expect(list.textContent).toContain('Red skull · 21 hours left');
  expect(list.textContent).toContain('20 minutes ago');
  skull(1, 0);
  reply(empty);
  expect(list.textContent).toContain('No unjustified kills in the last 30 days.');
  document.querySelector<HTMLButtonElement>('.frags .gp-close')!.click();
  skull(1, 4);
  expect(sent).toEqual(['get', 'kills', 'kills', 'kills']);
  open();
  expect(sent).toHaveLength(5);
  frags.destroy();
  expect(document.querySelector('.frags')).toBeNull();
  expect(frags.offered).toBe(false);
});

it('waits for a manual retry after later or eight seconds of silence', () => {
  const { sent, reply, open } = session();
  reply('can kills');
  open();
  const retry = () => document.querySelector<HTMLButtonElement>('.frags .gp-button')!;
  reply('kills later');
  expect(retry().disabled).toBe(true);
  vi.advanceTimersByTime(10000);
  expect(sent).toEqual(['get', 'kills']);
  retry().click();
  reply(empty + ';-1:Bad');
  vi.advanceTimersByTime(7999);
  expect(document.body.textContent).toContain('Loading…');
  vi.advanceTimersByTime(1);
  expect(document.body.textContent).toContain('No answer came.');
  retry().click();
  reply('kills 5 7200 7 3 7 5 7 10 1 3;2:A');
  expect(document.querySelector('.skull')?.textContent).toBe('Black skull · 2 hours left');
  expect(document.querySelector('.period')?.textContent).toContain('You have reached the limit for the black skull');
  expect(document.querySelector('.period')?.textContent).not.toContain('left');
  vi.advanceTimersByTime(60000);
  expect(sent).toEqual(['get', 'kills', 'kills', 'kills']);
});
