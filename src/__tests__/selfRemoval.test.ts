import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { GameWorld } from '../lib/GameWorld';
import { GameProtocol } from '../lib/net/7.6/GameProtocol';
import { PacketDispatcher } from '../lib/net/common/PacketDispatcher';
import { InputPacket } from '../lib/net/common/InputPacket';
import { OutputPacket } from '../lib/net/common/OutputPacket';
import { resetItemWireFlags, setItemWireFlags } from '../lib/net/common/itemFlags';
import { bindSelfRemoval, REAPPEAR_GRACE_MS } from '../lib/jamera/selfRemoval';
import type { DatFile } from '../lib/dat';

beforeAll(() => setItemWireFlags({
  signature: 0, itemCount: 0, creatureCount: 0, effectCount: 0, missileCount: 0,
  items: [], creatures: [], effects: [], missiles: [],
} as unknown as DatFile));
afterAll(() => resetItemWireFlags());
beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

const PLAYER = 0x10000001;
const OTHER = 0x40000002;

function send(dispatcher: PacketDispatcher, build: (out: OutputPacket) => void): void {
  const out = new OutputPacket();
  build(out);
  dispatcher.dispatch(new InputPacket(out.toArrayBuffer()));
}

function addCreatureBody(out: OutputPacket): void {
  out.addU8(100); out.addU8(2); // health + direction
  out.addU8(128); out.addU8(10); out.addU8(20); out.addU8(30); out.addU8(40); // outfit
  out.addU8(0); out.addU8(0); // light
  out.addU16(220); // speed
  out.addU8(0); out.addU8(0); // skull + shield
}

/** 0x69 tile at (x,50,7): ground + one named creature at stack position 1. */
function describeTile(dispatcher: PacketDispatcher, id: number, x: number): void {
  send(dispatcher, (out) => {
    out.addU8(0x69);
    out.addPosition(x, 50, 7);
    out.addU16(100); // ground
    out.addU16(0x0061); out.addU32(0); out.addU32(id); out.addString('Name');
    addCreatureBody(out);
    out.addU8(0); out.addU8(0xff);
  });
}

function removeAt(dispatcher: PacketDispatcher, x: number, stackPos = 1): void {
  send(dispatcher, (out) => { out.addU8(0x6c); out.addPosition(x, 50, 7); out.addU8(stackPos); });
}

/** 0x6A re-add of a creature the client already knows (KNOWN form). */
function readdKnown(dispatcher: PacketDispatcher, id: number, x: number): void {
  send(dispatcher, (out) => {
    out.addU8(0x6a);
    out.addPosition(x, 50, 7);
    out.addU16(0x0062); out.addU32(id);
    addCreatureBody(out);
  });
}

function setup() {
  const world = new GameWorld(new GameProtocol());
  const dispatcher = new PacketDispatcher();
  world.registerHandlers(dispatcher);
  world.playerCreatureId = PLAYER;
  describeTile(dispatcher, PLAYER, 50);
  describeTile(dispatcher, OTHER, 52);
  const endSession = vi.fn();
  const teardown = bindSelfRemoval(world, endSession);
  expect(world.getCreature(PLAYER)).toBeDefined();
  return { world, dispatcher, endSession, teardown };
}

describe('server removes the player creature (issue #474)', () => {
  it('ends the session when the player does not reappear', () => {
    const { world, dispatcher, endSession } = setup();
    removeAt(dispatcher, 50);
    expect(world.getCreature(PLAYER)).toBeUndefined();
    vi.advanceTimersByTime(REAPPEAR_GRACE_MS - 1);
    expect(endSession).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(endSession).toHaveBeenCalledOnce();
  });

  it('keeps the session through a teleport-style remove then re-add', () => {
    const { dispatcher, endSession } = setup();
    removeAt(dispatcher, 50);
    readdKnown(dispatcher, PLAYER, 60);
    vi.advanceTimersByTime(REAPPEAR_GRACE_MS * 3);
    expect(endSession).not.toHaveBeenCalled();
  });

  it('keeps the session when the re-add arrives late but inside the grace period', () => {
    const { dispatcher, endSession } = setup();
    removeAt(dispatcher, 50);
    vi.advanceTimersByTime(REAPPEAR_GRACE_MS - 100);
    readdKnown(dispatcher, PLAYER, 51);
    vi.advanceTimersByTime(REAPPEAR_GRACE_MS * 3);
    expect(endSession).not.toHaveBeenCalled();
  });

  it('still catches a lasting removal after an earlier floor change', () => {
    const { world, dispatcher, endSession } = setup();
    removeAt(dispatcher, 50);
    readdKnown(dispatcher, PLAYER, 50);
    vi.advanceTimersByTime(REAPPEAR_GRACE_MS * 2);
    expect(endSession).not.toHaveBeenCalled();
    // The empty test dat has no ground flag, so the re-added player sits
    // first on the stack; remove it at the position the client holds.
    const stackPos = world.getTile(50, 50, 7)!.things.findIndex((t) => t.kind === 'creature' && t.creature.id === PLAYER);
    removeAt(dispatcher, 50, stackPos);
    expect(world.getCreature(PLAYER)).toBeUndefined();
    vi.advanceTimersByTime(REAPPEAR_GRACE_MS);
    expect(endSession).toHaveBeenCalledOnce();
  });

  it('ignores the removal of other creatures', () => {
    const { world, dispatcher, endSession } = setup();
    removeAt(dispatcher, 52);
    expect(world.getCreature(OTHER)).toBeUndefined();
    vi.advanceTimersByTime(REAPPEAR_GRACE_MS * 2);
    expect(endSession).not.toHaveBeenCalled();
  });

  it('does nothing after teardown (the session already ended)', () => {
    const { world, dispatcher, endSession, teardown } = setup();
    removeAt(dispatcher, 50);
    teardown();
    vi.advanceTimersByTime(REAPPEAR_GRACE_MS * 2);
    expect(endSession).not.toHaveBeenCalled();
    expect(world.onSelfRemoved).toBeNull();
  });
});
