import { describe, expect, it } from 'vitest';
import { GameWorld } from '../lib/GameWorld';
import { GameProtocol } from '../lib/net/7.6/GameProtocol';
import { PacketDispatcher } from '../lib/net/common/PacketDispatcher';
import { InputPacket } from '../lib/net/common/InputPacket';
import { OutputPacket } from '../lib/net/common/OutputPacket';
import type { MapCreature, MapTile } from '../lib/net/common/types';

/**
 * #690 batches GameWorld.onChange to one call per packet, but the renderer
 * samples positions and reconciles self steps on each call. Anything order
 * sensitive inside one packet must still reach it in order (#725 review).
 */

const ME = 7;
const RAT = 9;

function creature(id: number): MapCreature {
  return {
    id, name: `c${id}`, health: 100, direction: 2,
    outfit: { lookType: 128, head: 0, body: 0, legs: 0, feet: 0 },
    lightLevel: 0, lightColor: 0, speed: 220,
  } as unknown as MapCreature;
}

function setup() {
  const world = new GameWorld(new GameProtocol());
  const dispatcher = new PacketDispatcher();
  world.registerHandlers(dispatcher);
  world.playerCreatureId = ME;
  const occupants = new Map<string, MapCreature[]>([['50,50', [creature(ME)]], ['60,50', [creature(RAT)]]]);
  for (let x = 48; x <= 62; x++) {
    for (let y = 46; y <= 54; y++) {
      const ground = { id: 100 };
      const creatures = occupants.get(`${x},${y}`) ?? [];
      const tile: MapTile = {
        x, y, z: 7, items: [ground], creatures: [...creatures],
        things: [{ kind: 'item', item: ground }, ...creatures.map((c) => ({ kind: 'creature' as const, creature: c }))],
      };
      // @ts-expect-error reaching into private state for the test
      world.tiles.set(tile);
    }
  }
  for (const [id, x] of [[ME, 50], [RAT, 60]] as const) {
    // @ts-expect-error private registry
    world.creatures.set(id, { id, name: `c${id}`, x, y: 50, z: 7, direction: 2, health: 100, speed: 220, outfit: creature(id).outfit });
  }
  world.playerX = 50; world.playerY = 50; world.playerZ = 7;
  return { world, dispatcher };
}

/** Empty row slice: 18 × 8 floors of skipped cells. */
const north = (out: OutputPacket): void => { out.addU8(0x65); out.addU16(0xff8f); };
const cancelWalk = (out: OutputPacket): void => { out.addU8(0xb5); out.addU8(0); };
const ratStep = (fromY: number) => (out: OutputPacket): void => {
  out.addU8(0x6d); out.addPosition(60, fromY, 7); out.addU8(1); out.addPosition(60, fromY + 1, 7);
};
const effect = (out: OutputPacket): void => { out.addU8(0x83); out.addPosition(50, 50, 7); out.addU8(1); };
const NEW = 0x40000050;
const step = (fx: number, fy: number, stack: number, tx: number, ty: number) => (out: OutputPacket): void => {
  out.addU8(0x6d); out.addPosition(fx, fy, 7); out.addU8(stack); out.addPosition(tx, ty, 7);
};
/** 0x6A with a 0x61 (unknown) creature block, 7.6 layout. */
const appear = (id: number, x: number, y: number) => (out: OutputPacket): void => {
  out.addU8(0x6a); out.addPosition(x, y, 7);
  out.addU16(0x61); out.addU32(0); out.addU32(id); out.addString(`c${id}`);
  out.addU8(100); out.addU8(2); out.addU8(128); out.addU8(0); out.addU8(0); out.addU8(0); out.addU8(0);
  out.addU8(0); out.addU8(0); out.addU16(220); out.addU8(0); out.addU8(0);
};
const turn = (x: number, y: number, stack: number, id: number, dir: number) => (out: OutputPacket): void => {
  out.addU8(0x6b); out.addPosition(x, y, 7); out.addU8(stack); out.addU16(0x63); out.addU32(id); out.addU8(dir);
};
const health = (id: number, pct: number) => (out: OutputPacket): void => { out.addU8(0x8c); out.addU32(id); out.addU8(pct); };
const remove = (x: number, y: number, stack: number) => (out: OutputPacket): void => {
  out.addU8(0x6c); out.addPosition(x, y, 7); out.addU8(stack);
};
/** 0x64: a full 18 × 14 view on floors 7..0, every cell empty. */
const teleport = (x: number, y: number) => (out: OutputPacket): void => {
  out.addU8(0x64); out.addPosition(x, y, 7);
  for (let cells = 18 * 14 * 8; cells > 0; cells -= 256) { out.addU8(Math.min(cells, 256) - 1); out.addU8(0xff); }
};

function send(dispatcher: PacketDispatcher, ...parts: Array<(out: OutputPacket) => void>): void {
  const out = new OutputPacket();
  for (const part of parts) part(out);
  dispatcher.dispatch(new InputPacket(out.toArrayBuffer()));
}

describe('GameWorld change batching keeps order-sensitive events (#690)', () => {
  it('still notifies once for a packet of unrelated changes', () => {
    const { world, dispatcher } = setup();
    let changes = 0;
    world.onChange = () => { changes++; };
    send(dispatcher, ratStep(50), effect, effect);
    expect(changes).toBe(1);
  });

  it('shows each step when one creature moves twice in a packet', () => {
    const { world, dispatcher } = setup();
    const seen: number[] = [];
    world.onChange = () => { seen.push(world.getCreature(RAT)!.y); };
    send(dispatcher, ratStep(50), ratStep(51));
    expect(seen).toEqual([51, 52]);
  });

  it('shows each self step when the player moves twice in a packet', () => {
    const { world, dispatcher } = setup();
    const seen: Array<[number, number]> = [];
    world.onChange = () => { seen.push([world.playerY, world.selfSteps]); };
    send(dispatcher, north, north);
    expect(seen).toEqual([[49, 1], [48, 2]]);
  });

  it('reports a confirmed step before a cancel walk in the same packet', () => {
    const { world, dispatcher } = setup();
    const log: string[] = [];
    world.onChange = () => { log.push(`change ${world.selfSteps}`); };
    world.onCancelWalk = () => { log.push('cancel'); };
    send(dispatcher, north, cancelWalk);
    expect(log).toEqual(['change 1', 'cancel', 'change 1']);
  });

  it('shows a creature where it appeared before its first move in the same packet', () => {
    const { world, dispatcher } = setup();
    const seen: Array<[number, number] | null> = [];
    world.onChange = () => {
      const c = world.getCreature(NEW);
      seen.push(c ? [c.x, c.y] : null);
    };
    send(dispatcher, appear(NEW, 55, 50), step(55, 50, 1, 55, 51));
    expect(seen).toEqual([[55, 50], [55, 51]]);
  });

  it('gives each delivered move its own creature revision', () => {
    const { world, dispatcher } = setup();
    const revisions: number[] = [];
    world.onChange = () => { revisions.push(world.creatureRevision); };
    send(dispatcher, ratStep(50), ratStep(51));
    expect(revisions).toHaveLength(2);
    expect(revisions[1]).toBeGreaterThan(revisions[0]);
  });

  it('shows a teleport before a player step in the same packet', () => {
    const { world, dispatcher } = setup();
    const seen: Array<[number, number]> = [];
    world.onChange = () => { seen.push([world.playerX, world.playerY]); };
    send(dispatcher, teleport(80, 80), north);
    expect(seen).toEqual([[80, 80], [80, 79]]);
  });
});

// ── Property: batching shows every creature the same sequence of states ──

type Snapshot = Map<number, string>;

/** Each creature's visible state: position, facing, health. */
function snapshot(world: GameWorld): Snapshot {
  const out: Snapshot = new Map();
  for (const c of world.getAllCreatures()) out.set(c.id, `${c.x},${c.y},${c.z}:${c.direction}:${c.health}`);
  return out;
}

/** Per creature, the states it passed through (consecutive repeats dropped). */
function trajectories(samples: Snapshot[], ids: number[]): Map<number, string[]> {
  const out = new Map<number, string[]>();
  for (const id of ids) {
    const states: string[] = [];
    for (const s of samples) {
      const state = s.get(id) ?? 'gone';
      if (states[states.length - 1] !== state) states.push(state);
    }
    while (states[0] === 'gone') states.shift();
    out.set(id, states);
  }
  return out;
}

function rng(seed: number): () => number {
  let x = Math.imul(seed, 2654435761) >>> 0 || 1;
  const next = (): number => {
    x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0;
    return x / 0x100000000;
  };
  for (let i = 0; i < 8; i++) next(); // small seeds start with small outputs
  return next;
}

describe('GameWorld change batching (property, #690)', () => {
  it('matches one-notification-per-message for random packets of creature messages', () => {
    let messages = 0;
    for (let seed = 1; seed <= 300; seed++) {
      const random = rng(seed);
      const pick = (n: number): number => Math.floor(random() * n);
      // Reference: each message in its own packet (main's per-message onChange).
      const ref = setup();
      const refSamples: Snapshot[] = [snapshot(ref.world)];
      ref.world.onChange = () => { refSamples.push(snapshot(ref.world)); };
      const parts: Array<(out: OutputPacket) => void> = [];
      let nextId = 0x40001000;
      const count = 1 + pick(40);
      for (let i = 0; i < count; i++) {
        const ids = ref.world.getAllCreatures().map((c) => c.id).filter((id) => id !== ME);
        const kind = ids.length === 0 ? 0 : pick(5);
        let part: (out: OutputPacket) => void;
        if (kind === 0) {
          part = appear(nextId++, 52 + pick(9), 47 + pick(7));
        } else {
          const c = ref.world.getCreature(ids[pick(ids.length)])!;
          const stack = ref.world.getTile(c.x, c.y, c.z)!.things.findIndex((t) => t.kind === 'creature' && t.creature.id === c.id);
          if (kind === 1 || kind === 2) {
            const [dx, dy] = [[0, -1], [1, 0], [0, 1], [-1, 0]][pick(4)];
            const tx = Math.min(61, Math.max(49, c.x + dx));
            const ty = Math.min(53, Math.max(47, c.y + dy));
            part = step(c.x, c.y, stack, tx, ty);
          } else if (kind === 3) {
            part = pick(2) === 0 ? turn(c.x, c.y, stack, c.id, pick(4)) : health(c.id, pick(101));
          } else {
            part = remove(c.x, c.y, stack);
          }
        }
        send(ref.dispatcher, part);
        parts.push(part);
      }
      const batched = setup();
      const samples: Snapshot[] = [snapshot(batched.world)];
      batched.world.onChange = () => { samples.push(snapshot(batched.world)); };
      send(batched.dispatcher, ...parts);
      messages += parts.length;
      const ids = [...new Set(refSamples.flatMap((s) => [...s.keys()]))];
      expect(trajectories(samples, ids), `seed ${seed}`).toEqual(trajectories(refSamples, ids));
      expect(snapshot(batched.world)).toEqual(snapshot(ref.world));
    }
    expect(messages).toBeGreaterThan(300 * 15); // packets really are 1–40 messages
  });
});
