/**
 * An 8.60 game server for performance measurements (scripts/perf-scenes.ts):
 * a map with people, monsters and fights that load the client the way a busy
 * evening does. It speaks the same wire format as mock860.ts and listens on
 * 127.0.0.1 only. The map comes from a server's data folder and the converted
 * game files.
 */
import * as crypto from 'node:crypto';
import * as net from 'node:net';
import { serverStepMs } from '../src/lib/render/motion/forward';
import {
  Reader, checksumFrame, decryptBody, encryptedFrame, handleLogin, onFrames, readRsaBlock, verifiedBody, type Key,
} from './mock860';
import { createMockWalker, type MockDirection } from './mockWalkPacing';
import { FrameWriter, PLAYER_ID, directions, moveOpcodes, writeStepSlices } from './mockWorld';

export interface SceneItem {
  id: number;
  /** The count or fluid byte, for items that carry one on the wire. */
  sub?: number;
  /** Drawn below creatures: ground, borders, walls, door frames. */
  below: boolean;
}
export interface SceneTile { items: SceneItem[]; walkable: boolean; ground: number }
export interface SceneMap { tile(x: number, y: number, z: number): SceneTile | undefined }

export interface Look { lookType: number; head?: number; body?: number; legs?: number; feet?: number; addons?: number }
export interface Mob { id: number; name: string; look: Look; x: number; y: number; dir: number; speed: number; health: number; nextAt: number; home: { x: number; y: number; reach: number } }

export interface Link {
  /** Added delay there and back. */
  rttMs: number;
  /** Each way, at random up to this much on top. */
  jitterMs: number;
  /** Nothing arrives for hiccupMs, every hiccupEveryMs (0: never). */
  hiccupMs: number; hiccupEveryMs: number;
}
export const DIRECT: Link = { rttMs: 0, jitterMs: 0, hiccupMs: 0, hiccupEveryMs: 0 };

const GROUND = 7;
const TICK_MS = 10; // The server sends what one tick produced in one frame.
const HASTE = { speed: 2, ms: 8000, effect: 13, words: 'utani hur' };
const CARDINAL: readonly MockDirection[] = ['north', 'east', 'south', 'west'];

/** Repeatable choices: the same scene every time. */
export function random(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), s | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
}

/** Hands things on in order, each as late as the link says. */
export function delayLine<T>(link: () => Link, deliver: (value: T) => void, rand: () => number, now = () => performance.now()): (value: T) => void {
  let lastAt = 0;
  const waiting: T[] = [];
  return (value) => {
    const { rttMs, jitterMs, hiccupMs, hiccupEveryMs } = link(), t = now();
    if (!rttMs && !jitterMs && !hiccupMs && !waiting.length) return deliver(value);
    let at = t + rttMs / 2 + rand() * jitterMs;
    if (hiccupEveryMs && at % hiccupEveryMs < hiccupMs) at += hiccupMs - at % hiccupEveryMs;
    lastAt = Math.max(lastAt, at); // TCP keeps the order.
    waiting.push(value);
    // Timers can ring in another order, so each hands on whatever is first in line.
    setTimeout(() => deliver(waiting.shift()!), lastAt - t);
  };
}

export interface SceneServer {
  link: Link;
  /** Nobody else steps on this row, so that the player can walk it. */
  lane: number;
  readonly player: { x: number; y: number; speed: number };
  readonly mobs: ReadonlyMap<number, Mob>;
  /** Steps the server made with the player, and moves it refused. */
  readonly steps: { made: number; refused: number };
  /** Puts the player somewhere and shows the map there. */
  place(x: number, y: number, z?: number): void;
  /** Replaces everybody but the player. */
  populate(mobs: Mob[]): void;
  /** Area spells, missiles, damage numbers and health changes, every `everyMs` (0 stops). */
  fight(everyMs: number): void;
  openShop(): void;
  openBag(): void;
  close(): Promise<void>;
}

export async function startSceneServer(map: SceneMap, start: { x: number; y: number }, ports: { login: number; game: number }): Promise<SceneServer> {
  const rand = random(860);
  const player = { ...start, speed: 220, dir: 2, hasteUntil: 0 };
  const steps = { made: 0, refused: 0 };
  /** The floor the player and everybody else is on. */
  let Z = GROUND;
  const mobs = new Map<number, Mob>();
  const known = new Set<number>();
  let out = new FrameWriter(), dirty = false;
  let push: ((w: FrameWriter) => void) | null = null;
  let fightEvery = 0, fightAt = 0;
  const w = (): FrameWriter => { dirty = true; return out; };

  const occupied = (x: number, y: number) => (player.x === x && player.y === y) || [...mobs.values()].some(m => m.x === x && m.y === y);
  const seen = (x: number, y: number) => x >= player.x - 8 && x <= player.x + 9 && y >= player.y - 6 && y <= player.y + 7;
  const stackAt = (x: number, y: number) => map.tile(x, y, Z)?.items.filter(i => i.below).length ?? 0;

  function creature(to: FrameWriter, c: { id: number; name: string; look: Look; dir: number; speed: number; health: number }): void {
    const isNew = !known.has(c.id);
    known.add(c.id);
    if (isNew) to.u16(0x61).u32(0).u32(c.id).str(c.name); else to.u16(0x62).u32(c.id);
    const { lookType, head = 0, body = 0, legs = 0, feet = 0, addons = 0 } = c.look;
    to.u8(c.health).u8(c.dir).u16(lookType).u8(head).u8(body).u8(legs).u8(feet).u8(addons).u16(0);
    to.u8(0).u8(0).u16(c.speed).u8(0).u8(0);
    if (isNew) to.u8(0);
    to.u8(1);
  }
  const self = () => ({ id: PLAYER_ID, name: 'Trinity', look: { lookType: 128, head: 78, body: 69, legs: 58, feet: 95 }, dir: player.dir, speed: player.speed, health: 100 });

  function item(to: FrameWriter, i: SceneItem): void {
    to.u16(i.id);
    if (i.sub !== undefined) to.u8(i.sub);
  }
  /** GetMapDescription: columns first, one skip count across all floors. */
  function slice(to: FrameWriter, width: number, height: number, left: number, top: number): void {
    let skip = -1;
    // GetMapDescription: from the ground up, or two floors either way below it.
    const floors = Z > GROUND
      ? Array.from({ length: Math.min(Z + 2, 15) - Z + 3 }, (_, i) => Z - 2 + i)
      : Array.from({ length: GROUND + 1 }, (_, i) => GROUND - i);
    for (const z of floors) for (let i = 0; i < width * height; i++) {
      const x = left + Math.floor(i / height) + Z - z, y = top + i % height + Z - z;
      const tile = map.tile(x, y, z);
      if (!tile?.items.length) { if (++skip === 0xff) { to.u8(0xff).u8(0xff); skip = -1; } continue; }
      if (skip >= 0) to.u8(skip).u8(0xff);
      skip = 0;
      for (const i of tile.items) if (i.below) item(to, i);
      if (z === Z) {
        if (x === player.x && y === player.y) creature(to, self());
        for (const m of mobs.values()) if (m.x === x && m.y === y) creature(to, m);
      }
      for (const i of tile.items.filter(i => !i.below).slice(0, 8)) item(to, i);
    }
    if (skip >= 0) to.u8(skip).u8(0xff);
  }
  const wholeMap = () => { w().u8(0x64).pos(player.x, player.y, Z); slice(out, 18, 14, player.x - 8, player.y - 6); };
  const stats = () => w().u8(0xa0).u32(150).u32(185).u32(40000).u32(4200).u16(8).u8(50).u32(35).u32(90).u8(2).u8(20).u8(100).u16(2520);

  function enterGame(): void {
    known.clear();
    w().u8(0x0a).u32(PLAYER_ID).u16(0x32).u8(0);
    wholeMap();
    for (let slot = 1; slot <= 10; slot++) out.u8(0x79).u8(slot);
    stats();
    out.u8(0xa1);
    for (let skill = 0; skill < 7; skill++) out.u8(10 + skill).u8(0);
    out.u8(0x82).u8(250).u8(215).u8(0x8d).u32(PLAYER_ID).u8(0).u8(0).u8(0xa2).u16(0);
  }

  const target = (direction: MockDirection) => ({ x: player.x + directions[direction][0], y: player.y + directions[direction][1] });
  function step(direction: MockDirection): void {
    const from = { x: player.x, y: player.y }, [dx, dy] = directions[direction], stack = stackAt(from.x, from.y);
    Object.assign(player, target(direction));
    player.dir = dx ? (dx > 0 ? 1 : 3) : dy < 0 ? 0 : 2;
    steps.made++;
    w().u8(0x6d).pos(from.x, from.y, Z).u8(stack).pos(player.x, player.y, Z);
    writeStepSlices(out, from.x, player.x, dx, dy, (to, width, height, left) =>
      slice(to, width, height, left, height === 1 ? (dy < 0 ? player.y - 6 : player.y + 7) : player.y - 6));
  }
  const walker = createMockWalker(step, () => serverStepMs(player.speed, map.tile(player.x, player.y, Z)?.ground ?? 0, false), {
    preciseDeadlines: true,
    blocked: (direction) => { const { x, y } = target(direction); return !map.tile(x, y, Z)?.walkable || occupied(x, y); },
    onCancel: () => { steps.refused++; w().u8(0xb5).u8(player.dir); },
  });

  function moveMob(m: Mob, t: number): void {
    const first = Math.floor(rand() * 4);
    for (let i = 0; i < 4; i++) {
      const dir = (first + i) % 4, [dx, dy] = directions[CARDINAL[dir]], x = m.x + dx, y = m.y + dy;
      const tile = map.tile(x, y, Z);
      if (!tile?.walkable || y === server.lane || occupied(x, y) || Math.max(Math.abs(x - m.home.x), Math.abs(y - m.home.y)) > m.home.reach) continue;
      const from = { x: m.x, y: m.y }, was = seen(from.x, from.y), is = seen(x, y);
      Object.assign(m, { x, y, dir });
      if (was && is) w().u8(0x6d).pos(from.x, from.y, Z).u8(stackAt(from.x, from.y)).pos(x, y, Z);
      else if (was) w().u8(0x6c).pos(from.x, from.y, Z).u8(stackAt(from.x, from.y));
      else if (is) { w().u8(0x6a).pos(x, y, Z).u8(stackAt(x, y)); creature(out, m); }
      m.nextAt = t + serverStepMs(m.speed, tile.ground, false);
      return;
    }
    m.nextAt = t + 500;
  }

  const effect = (x: number, y: number, id: number) => w().u8(0x83).pos(x, y, Z).u16(id);
  const textAt = (x: number, y: number, colour: number, words: string) => w().u8(0x84).pos(x, y, Z).u8(colour).str(words);
  function strike(): void {
    const near = [...mobs.values()].filter(m => seen(m.x, m.y));
    // An area spell around the player, then what it and the others hit.
    const spell = [7, 6, 37, 12][Math.floor(rand() * 4)];
    for (let dy = -3; dy <= 3; dy++) for (let dx = -3; dx <= 3; dx++) {
      if (Math.abs(dx) + Math.abs(dy) <= 4 && map.tile(player.x + dx, player.y + dy, Z)?.walkable) effect(player.x + dx, player.y + dy, spell);
    }
    for (const m of near) {
      if (Math.max(Math.abs(m.x - player.x), Math.abs(m.y - player.y)) > 4) {
        if (rand() < .3) w().u8(0x85).pos(m.x, m.y, Z).pos(player.x, player.y, Z).u16(4);
        continue;
      }
      m.health = m.health <= 10 ? 100 : m.health - 5 - Math.floor(rand() * 10);
      m.health = Math.max(1, m.health);
      w().u8(0x8c).u32(m.id).u8(m.health);
      effect(m.x, m.y, 1);
      textAt(m.x, m.y, 180, String(20 + Math.floor(rand() * 300)));
    }
    textAt(player.x, player.y, 180, String(1 + Math.floor(rand() * 40)));
    stats();
  }
  function haste(): void {
    player.speed = 220 * HASTE.speed;
    player.hasteUntil = performance.now() + HASTE.ms;
    effect(player.x, player.y, HASTE.effect);
    w().u8(0x8f).u32(PLAYER_ID).u16(player.speed).u8(0xa2).u16(1 << 6);
    stats();
  }

  let statement = 0;
  function handle(payload: Buffer): void {
    const reader = new Reader(payload), opcode = reader.u8();
    if (opcode in moveOpcodes) return walker.request(moveOpcodes[opcode as keyof typeof moveOpcodes]);
    if (opcode === 0x69 || opcode === 0xbe) return walker.stop();
    if (opcode === 0x7c) return;
    if (opcode === 0x87) return void w().u8(0x6f).u8(reader.u8());
    if (opcode !== 0x96 || reader.u8() !== 1) return;
    const text = reader.str();
    w().u8(0xaa).u32(++statement).str('Trinity').u16(8).u8(1).pos(player.x, player.y, Z).str(text);
    if (text === HASTE.words) haste();
  }

  const timer = setInterval(() => {
    const t = performance.now();
    if (push) {
      if (player.hasteUntil && t > player.hasteUntil) {
        player.hasteUntil = 0;
        player.speed = 220;
        w().u8(0x8f).u32(PLAYER_ID).u16(player.speed).u8(0xa2).u16(0);
      }
      for (const m of mobs.values()) if (t >= m.nextAt) moveMob(m, t);
      if (fightEvery && t >= fightAt) { fightAt = t + fightEvery; strike(); }
      if (dirty) push(out);
    }
    if (dirty) { out = new FrameWriter(); dirty = false; }
  }, TICK_MS);

  const server: SceneServer = {
    link: DIRECT, lane: -1, player, mobs, steps,
    place(x, y, z = GROUND) { walker.teleport(); Z = z; Object.assign(player, { x, y }); wholeMap(); },
    populate(next) {
      // A whole map does not tell the client that somebody has gone.
      for (const m of mobs.values()) if (seen(m.x, m.y)) w().u8(0x6c).pos(m.x, m.y, Z).u8(stackAt(m.x, m.y));
      mobs.clear();
      for (const m of next) mobs.set(m.id, m);
      known.clear();
      wholeMap();
    },
    fight(everyMs) { fightEvery = everyMs; fightAt = 0; },
    openShop() {
      w().u8(0x7a).u8(60);
      const goods = Array.from({ length: 60 }, (_, i) => 3031 + i);
      for (const id of goods) out.u16(id).u8(0).str('Thing ' + id).u32(100).u32(id).u32(10);
      out.u8(0x7b).u32(5000).u8(0);
    },
    openBag() {
      w().u8(0x6e).u8(0).u16(2854).str('Backpack').u8(20).u8(0).u8(0);
    },
    async close() {
      clearInterval(timer);
      walker.destroy();
      for (const socket of sockets) socket.destroy();
      await Promise.all([login, game].map(s => new Promise(done => s.close(done))));
    },
  };

  function session(socket: net.Socket): void {
    const challenge = { timestamp: Math.floor(Date.now() / 1000) >>> 0, random: crypto.randomInt(256) };
    let key: Key | null = null;
    const write = delayLine<Buffer>(() => server.link, frame => { if (!socket.destroyed) socket.write(frame); }, rand);
    const receive = delayLine<Buffer>(() => server.link, handle, rand);
    const hello = Buffer.alloc(8);
    hello.writeUInt16LE(6, 0);
    hello.writeUInt8(0x1f, 2);
    hello.writeUInt32LE(challenge.timestamp, 3);
    hello.writeUInt8(challenge.random, 7);
    socket.write(checksumFrame(hello));
    const mine = (frame: FrameWriter) => write(encryptedFrame(frame.payload(), key!));
    socket.once('close', () => { if (push === mine) push = null; });
    onFrames(socket, (frame) => {
      const body = verifiedBody(frame);
      if (!body) return void socket.destroy();
      if (key) {
        const payload = decryptBody(body, key);
        if (!payload?.length) return;
        if (payload[0] === 0x14) return void socket.end();
        return receive(payload);
      }
      const reader = new Reader(body);
      reader.bytes(5); // opcode, system, version
      key = readRsaBlock(reader)?.key ?? null;
      if (!key) return void socket.destroy();
      push = mine;
      enterGame();
    });
  }

  const sockets = new Set<net.Socket>();
  const login = net.createServer({ noDelay: true }, (socket) => onFrames(socket, frame => handleLogin(socket, frame, ports.game)));
  const game = net.createServer({ noDelay: true }, session);
  for (const s of [login, game]) s.on('connection', socket => { sockets.add(socket); socket.once('close', () => sockets.delete(socket)); });
  const listen = (s: net.Server, port: number) => new Promise<void>((done, fail) => { s.once('error', fail).listen(port, '127.0.0.1', done); });
  await Promise.all([listen(login, ports.login), listen(game, ports.game)]);
  return server;
}
