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
});
