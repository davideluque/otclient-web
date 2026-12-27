// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { asciiJson, createCharacterStore, type CharacterStore } from '../lib/characterStore';
import { InputPacket } from '../lib/net/common/InputPacket';
import type { OutputPacket } from '../lib/net/common/OutputPacket';
import { resolveProtocolProfile } from '../lib/net/createProtocol';

const protocol = resolveProtocolProfile('860-canary').createGameProtocol().characterStore!;

/** Answers as docs/ardora/canary-profile.md of the server says. */
class Server {
  parts = new Map<string, { number: number; text: string }>();
  clock = 1_790_000_000_000;
  heard: string[] = [];
  vocation = 4;
  /** Whom it answers; null: nobody, like an older server. */
  to: CharacterStore | null = null;
  refuse = '';
  drop = false;
  say(text: string): void {
    const bytes = [70, text.length & 255, text.length >> 8, ...[...text].map(c => c.charCodeAt(0))];
    const event = protocol.parse(new InputPacket(new Uint8Array(bytes).buffer));
    if (event) this.to?.receive(event);
  }
  hear(packet: OutputPacket): void {
    const [op, kind, low, high, ...rest] = packet.toUint8Array(), said = String.fromCharCode(...rest);
    expect([op, kind, low + high * 256]).toEqual([0x32, 70, rest.length]);
    expect(said).toMatch(/^[ -~]*$/);
    this.heard.push(said);
    if (!this.to) return;
    if (said === 'get') {
      for (const [name, { number, text }] of this.parts) this.say(`part ${name} ${number} ${text}`);
      this.say('food 300');
      this.say('end ' + this.vocation);
      return;
    }
    const [, name, number, text] = /^put (\S+) (\d+) (.*)$/.exec(said)!;
    const mine = this.parts.get(name) ?? { number: 0, text: '' };
    if (this.refuse) { this.say(`refused ${name} ${this.refuse}`); return; }
    if (Number(number) !== mine.number) { this.say(`part ${name} ${mine.number} ${mine.text}`); return; }
    this.parts.set(name, { number: this.clock += 7, text });
    if (!this.drop) this.say(`saved ${name} ${this.clock}`);
  }
  get puts(): string[] { return this.heard.filter(said => said !== 'get'); }
}

let server: Server;
const open: CharacterStore[] = [];
/** One device: its browser's copy is what `localStorage` and `mine` hold. */
function login(mine: Record<string, string>, { answers = true, inWorld = () => true, last, saves = true }: { answers?: boolean; inWorld?: () => boolean; last?: string; saves?: boolean } = {}) {
  const written: Record<string, string>[] = [], vocations: string[] = [], notices: string[] = [], food: number[] = [];
  const store = createCharacterStore({
    protocol, id: 'one', inWorld, send: packet => server.hear(packet), onVocation: v => vocations.push(v), notice: text => notices.push(text), onFood: seconds => food.push(seconds),
    parts: [{ last, tooLong: 'Too long.', read: () => ({ ...mine }), write(texts) { written.push(texts); if (saves) Object.assign(mine, texts); } }],
  });
  open.push(store);
  if (answers) server.to = store;
  return { store, written, vocations, notices, food };
}
beforeEach(() => { vi.useFakeTimers(); server = new Server(); });
afterEach(() => { for (const store of open.splice(0)) store.destroy(); vi.unstubAllGlobals(); localStorage.clear(); vi.useRealTimers(); });

it('asks once, and only when the character is in the world', () => {
  let there = false;
  const { vocations } = login({ a: '' }, { inWorld: () => there });
  vi.advanceTimersByTime(5000);
  expect(server.heard).toEqual([]);
  there = true;
  vi.advanceTimersByTime(60_000);
  expect(server.heard).toEqual(['get']);
  expect(vocations).toEqual(['knight']);
});

it('shows what the server has, also on a device that has something else', () => {
  server.parts.set('a', { number: 1_790_000_000_000, text: '{"x": 1 }' });
  // Its own second part is not mixed in.
  const mine = { a: 'old', b: 'old too' }, { written } = login(mine);
  vi.advanceTimersByTime(1000);
  expect(written).toEqual([{ a: '{"x": 1 }', b: '' }]);
  vi.advanceTimersByTime(30_000);
  expect(server.puts).toEqual([]);
});

it('joins the two copies where neither may be lost, and gives the server both', () => {
  server.parts.set('a', { number: 1_790_000_000_000, text: 'x' });
  const mine = { a: 'x y' }, store = createCharacterStore({
    protocol, id: 'two', inWorld: () => true, send: packet => server.hear(packet), onVocation() {}, notice() {}, onFood() {},
    parts: [{ joins: true, read: () => ({ ...mine }), write({ a }) { mine.a = [...new Set([...mine.a.split(' '), ...a.split(' ')])].join(' '); } }],
  });
  open.push(store);
  server.to = store;
  vi.advanceTimersByTime(10_000);
  expect(mine.a).toBe('x y');
  expect(server.puts).toEqual(['put a 1790000000000 x y']);
  // The browser lost its copy, but not the number of the server's: the server's comes back and is not written over.
  store.destroy();
  mine.a = 'z';
  const again = createCharacterStore({
    protocol, id: 'two', inWorld: () => true, send: packet => server.hear(packet), onVocation() {}, notice() {}, onFood() {},
    parts: [{ joins: true, read: () => ({ ...mine }), write({ a }) { mine.a = [...new Set([...a.split(' '), ...mine.a.split(' ')])].join(' '); } }],
  });
  open.push(again);
  server.to = again;
  vi.advanceTimersByTime(10_000);
  expect(mine.a).toBe('x y z');
  expect(server.puts.at(-1)).toMatch(/^put a \d+ x y z$/);
});

it('gives the server what only the browser has', () => {
  login({ a: 'mine', b: '' });
  vi.advanceTimersByTime(10_000);
  expect(server.puts).toEqual(['put a 0 mine']);
});

it('sends a change when the player has stopped changing, with the number from the server', () => {
  const mine = { a: 'one' };
  login(mine);
  vi.advanceTimersByTime(5000);
  const { number } = server.parts.get('a')!;
  expect(number).toBeGreaterThan(2 ** 32);
  for (const text of ['two', 'three', 'four']) { mine.a = text; vi.advanceTimersByTime(1000); }
  expect(server.puts).toHaveLength(1);
  vi.advanceTimersByTime(3000);
  expect(server.puts.slice(1)).toEqual([`put a ${number} four`]);
});

it('sends what is left at once before the character leaves', () => {
  const mine = { a: '', b: '' }, { store } = login(mine);
  vi.advanceTimersByTime(1000);
  Object.assign(mine, { a: 'x', b: 'y' });
  store.flush();
  expect(server.puts).toEqual(['put a 0 x', 'put b 0 y']);
});

it('keeps a change that arrived although its answer did not', () => {
  const mine = { a: 'one' }, first = login(mine);
  server.drop = true;
  vi.advanceTimersByTime(5000);
  expect(server.parts.get('a')!.text).toBe('one');
  first.store.destroy();
  server.drop = false;
  mine.a = 'two'; // Changed after that, before the connection broke.
  const { written } = login(mine);
  vi.advanceTimersByTime(5000);
  expect(written).toEqual([]);
  expect(server.parts.get('a')!.text).toBe('two');
});

it('gives its copy again to a server that came back from an older one', () => {
  const mine = { a: 'one' };
  login(mine);
  vi.advanceTimersByTime(5000);
  const old = { ...server.parts.get('a')! };
  mine.a = 'two';
  vi.advanceTimersByTime(5000);
  server.parts.set('a', old);
  const { written } = login(mine);
  vi.advanceTimersByTime(5000);
  expect(written).toEqual([]);
  expect(server.parts.get('a')!.text).toBe('two');
  server.parts.clear();
  login(mine);
  vi.advanceTimersByTime(5000);
  expect(server.parts.get('a')!.text).toBe('two');
});

it('takes the newer text when another device was faster', () => {
  const mine = { a: 'one' }, { written } = login(mine);
  vi.advanceTimersByTime(5000);
  server.parts.set('a', { number: server.clock += 7, text: 'other' });
  mine.a = 'two';
  vi.advanceTimersByTime(5000);
  expect(written).toEqual([{ a: 'other' }]);
  vi.advanceTimersByTime(20_000);
  expect(server.puts).toHaveLength(2);
});

it('takes over all parts or none: another device can have moved them', () => {
  const mine = { a: 'one', b: 'two', end: 'x' };
  login(mine, { last: 'end' });
  vi.advanceTimersByTime(10_000);
  expect(server.puts.map(put => put.split(' ')[1])).toEqual(['a', 'b', 'end']);
  // The other device removed the first one while this one changes the second.
  server.parts.set('a', { number: server.clock += 7, text: 'two' });
  server.parts.set('b', { number: server.clock += 7, text: '' });
  mine.b = 'two and more';
  vi.advanceTimersByTime(10_000);
  expect(mine).toEqual({ a: 'two', b: '', end: 'x' });
  expect(server.puts).toHaveLength(4);
});

it('completes what was sent only half, and a device without a choice does not touch it', () => {
  server.parts.set('a', { number: 5, text: 'half' });
  const nothing = login({ a: '', b: '', end: '' }, { last: 'end' });
  vi.advanceTimersByTime(20_000);
  expect([server.puts, nothing.written]).toEqual([[], []]);
  nothing.store.destroy();
  localStorage.clear();
  login({ a: 'half', b: 'rest', end: 'x' }, { last: 'end' });
  vi.advanceTimersByTime(20_000);
  expect(server.puts).toEqual(['put b 0 rest', 'put end 0 x']);
});

it('never sends over what it could not save here', () => {
  server.parts.set('a', { number: 5, text: 'theirs' });
  const { written } = login({ a: 'what everybody has' }, { saves: false });
  vi.advanceTimersByTime(60_000);
  expect(written).toHaveLength(1);
  expect(server.puts).toEqual([]);
});

it('sends nothing where it cannot remember what the server has', () => {
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => { throw new Error('full'); } });
  const { store } = login({ a: 'mine' });
  vi.advanceTimersByTime(60_000);
  store.flush();
  expect(server.heard).toEqual(['get']);
});

it('asks again when an answer is lost, and does not take the late one for the newer change', () => {
  const mine = { a: 'one' };
  login(mine);
  server.drop = true;
  vi.advanceTimersByTime(4000);
  expect(server.puts).toEqual(['put a 0 one']);
  const { number } = server.parts.get('a')!;
  mine.a = 'two';
  vi.advanceTimersByTime(5000);
  expect(server.puts).toHaveLength(1); // One at a time.
  server.drop = false;
  vi.advanceTimersByTime(10_000);
  expect(server.heard.filter(said => said === 'get')).toHaveLength(2);
  expect(server.puts).toEqual(['put a 0 one', `put a ${number} two`]);
  expect(server.parts.get('a')!.text).toBe('two');
});

it('does not go round in circles with a server that always has something else', () => {
  const mine = { a: 'old' };
  login(mine);
  vi.advanceTimersByTime(5000);
  let number = server.clock;
  mine.a = 'new';
  vi.spyOn(server, 'hear').mockImplementation(packet => {
    const said = String.fromCharCode(...packet.toUint8Array().slice(4));
    server.heard.push(said);
    server.say(`part a ${number += 7} old`);
    if (said === 'get') server.say('end 0');
  });
  vi.advanceTimersByTime(600_000);
  expect(server.heard.length).toBeLessThan(20);
});

it('leaves everything as it is on a server that does not answer', () => {
  const { written } = login({ a: 'mine' }, { answers: false });
  vi.advanceTimersByTime(29_000);
  expect(server.heard).toEqual(['get']);
  vi.advanceTimersByTime(600_000);
  expect(server.heard).toEqual(['get', 'get', 'get']);
  expect(written).toEqual([]);
});

it('takes nothing for empty before the server has told everything', () => {
  const { store } = login({ a: 'mine', b: 'too' }, { answers: false });
  server.to = store;
  vi.spyOn(server, 'hear').mockImplementation(packet => { server.heard.push(String.fromCharCode(...packet.toUint8Array().slice(4))); server.say('part a 5 theirs'); });
  vi.advanceTimersByTime(20_000);
  expect(server.heard).toEqual(['get']);
});

it('tries again later when the server cannot save now, and never a text it does not take', () => {
  const mine = { a: 'mine' };
  login(mine);
  server.refuse = 'wait';
  vi.advanceTimersByTime(5000);
  expect(server.puts).toHaveLength(1);
  vi.advanceTimersByTime(10_000);
  expect(server.puts).toHaveLength(2);
  server.refuse = 'text';
  vi.advanceTimersByTime(60_000);
  expect(server.puts).toHaveLength(3);
  server.refuse = '';
  mine.a = 'better';
  vi.advanceTimersByTime(5000);
  expect(server.parts.get('a')!.text).toBe('better');
});

it('takes a refused text for the one of another device when the server has it later', () => {
  const mine = { a: 'old' };
  const { store } = login(mine);
  vi.advanceTimersByTime(5000);
  server.refuse = 'size';
  mine.a = 'A';
  vi.advanceTimersByTime(5000);
  expect(server.puts).toHaveLength(2);
  mine.a = 'B';
  store.destroy();
  server.refuse = '';
  server.parts.set('a', { number: server.clock += 7, text: 'A' });
  const { written } = login(mine);
  vi.advanceTimersByTime(5000);
  expect(written).toEqual([{ a: 'A' }]);
});

it('does not send what is too long, and says so once', () => {
  const { notices } = login({ a: 'x'.repeat(3501), b: 'y'.repeat(3500) });
  vi.advanceTimersByTime(30_000);
  expect(server.puts.map(put => put.slice(0, 7))).toEqual(['put b 0']);
  expect(notices).toEqual(['Too long.']);
});

it('stays below the server\'s limit with everything to send', () => {
  const mine = Object.fromEntries(Array.from({ length: 13 }, (_, i) => ['part' + i, 'text']));
  login(mine);
  vi.advanceTimersByTime(11_000);
  expect(server.puts.length).toBeLessThanOrEqual(11);
  vi.advanceTimersByTime(10_000);
  expect(server.parts.size).toBe(13);
});

it('hears how long the food lasts, at the start and after a meal', () => {
  const { food } = login({ a: '' });
  vi.advanceTimersByTime(1000);
  server.say('food 1260');
  server.say('food soon');
  expect(food).toEqual([300, 1260]);
});

it('hears of a new vocation', () => {
  const { vocations } = login({ a: '' });
  server.vocation = 0;
  vi.advanceTimersByTime(1000);
  server.say('vocation 9');
  server.say('vocation 77');
  expect(vocations).toEqual(['none', 'monk']);
});

it('writes every sign of a text in ASCII', () => {
  const value = { name: 'Größe 😀 "~\u007f\n' };
  expect(asciiJson(value)).toMatch(/^[ -~]*$/);
  expect(JSON.parse(asciiJson(value))).toEqual(value);
});
