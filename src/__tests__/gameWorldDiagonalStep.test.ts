import { describe, expect, it } from 'vitest';
import { GameWorld } from '../lib/GameWorld';
import { GameProtocol } from '../lib/net/7.6/GameProtocol';
import { PacketDispatcher } from '../lib/net/common/PacketDispatcher';
import { InputPacket } from '../lib/net/common/InputPacket';
import { OutputPacket } from '../lib/net/common/OutputPacket';
import type { MapCreature, MapTile, WalkDirection } from '../lib/net/common/types';
import { beginStep, confirmSelfMoves, createPrewalk, setConfirmStepObserver } from '../lib/render/motion/prewalk';

/**
 * A diagonal self step arrives as a north/south row slice followed by an
 * east/west column slice in ONE frame (Protocol76::sendMoveCreature, the
 * same in TFS 8.60). It is one step: the walk controller and the pre-walk
 * attribute confirmations by counting selfSteps.
 */

const ME = 7;

function setup() {
  const world = new GameWorld(new GameProtocol());
  const dispatcher = new PacketDispatcher();
  world.registerHandlers(dispatcher);
  world.playerCreatureId = ME;
  const creature = {
    id: ME, name: 'me', health: 100, direction: 2,
    outfit: { lookType: 128, head: 78, body: 69, legs: 58, feet: 95 },
    lightLevel: 0, lightColor: 0, speed: 220,
  } as unknown as MapCreature;
  for (const [x, y, creatures] of [[50, 50, [creature]], [50, 49, []], [51, 49, []]] as const) {
    const tile: MapTile = {
      x, y, z: 7, items: [], creatures: [...creatures],
      things: creatures.map((c) => ({ kind: 'creature' as const, creature: c })),
    };
    // @ts-expect-error reaching into private state for the test
    world.tiles.set(tile);
  }
  // @ts-expect-error private registry
  world.creatures.set(ME, { id: ME, name: 'me', x: 50, y: 50, z: 7, direction: 2, health: 100, speed: 220, outfit: creature.outfit });
  world.playerX = 50; world.playerY = 50; world.playerZ = 7;
  return { world, dispatcher };
}

/** Empty slices: 18 × 8 floors for a row, 14 × 8 floors for a column (skip markers cover 1 + count). */
function north(out: OutputPacket) { out.addU8(0x65); out.addU16(0xff8f); }
function east(out: OutputPacket) { out.addU8(0x66); out.addU16(0xff6f); }
function send(dispatcher: PacketDispatcher, ...parts: Array<(out: OutputPacket) => void>) {
  const out = new OutputPacket();
  for (const part of parts) part(out);
  dispatcher.dispatch(new InputPacket(out.toArrayBuffer()));
}

describe('GameWorld diagonal self step', () => {
  it('counts a row and a column slice in one frame as one diagonal step', () => {
    const { world, dispatcher } = setup();
    const before = world.selfSteps;
    send(dispatcher, north, east);
    expect([world.playerX, world.playerY]).toEqual([51, 49]);
    expect(world.selfSteps).toBe(before + 1);
    const self = world.getCreature(ME)!;
    // Glides from where the diagonal began and faces east, as Tibia does.
    expect([self.fromX, self.fromY]).toEqual([50, 50]);
    expect(self.direction).toBe(1);
    expect(world.getTile(51, 49, 7)?.creatures.map((c) => c.id)).toEqual([ME]);
    expect(world.getTile(50, 49, 7)?.creatures).toEqual([]);
  });

  it('counts a row and a column slice in separate frames as two steps', () => {
    const { world, dispatcher } = setup();
    const before = world.selfSteps;
    send(dispatcher, north);
    send(dispatcher, east);
    expect([world.playerX, world.playerY]).toEqual([51, 49]);
    expect(world.selfSteps).toBe(before + 2);
    const self = world.getCreature(ME)!;
    expect([self.fromX, self.fromY]).toEqual([50, 49]);
  });

  it('notifies once, after the column slice, so pre-walk reconciles the diagonal tile (#688)', () => {
    const { world, dispatcher } = setup();
    // The renderer's reconciliation, run on every world change.
    const pw = createPrewalk();
    beginStep(pw, { x: 50, y: 50, z: 7 }, 4 as WalkDirection, 0, 908);
    let seen = world.selfSteps;
    const changes: Array<[number, number, number]> = [];
    const results: string[] = [];
    setConfirmStepObserver((r) => results.push(r));
    world.onChange = () => {
      changes.push([world.playerX, world.playerY, world.selfSteps]);
      const delta = world.selfSteps - seen;
      seen = world.selfSteps;
      if (delta > 0) confirmSelfMoves(pw, delta, { x: world.playerX, y: world.playerY, z: 7 }, 60);
    };
    try {
      send(dispatcher, north, east);
    } finally { setConfirmStepObserver(null); }
    expect(changes).toEqual([[51, 49, 1]]);
    expect(results).toEqual(['match']);
  });
});
