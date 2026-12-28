// @vitest-environment happy-dom
// #778: L2 + right stick from the raw pad to the packets that leave, one step per flick.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mountController } from '../lib/gamepad/runtime';
import { createWalkController, type WalkControllerHandle } from '../lib/jamera/walkController';
import type { CombatBindingHandle } from '../lib/jamera/combatBinding';
import { GameProtocol } from '../lib/net/7.6/GameProtocol';
import { ClientOp } from '../lib/net/7.6/opcodes';
import type { GameClient } from '../lib/net/common/GameClient';
import type { OutputPacket } from '../lib/net/common/OutputPacket';
import type { GameWorld } from '../lib/GameWorld';
import { showActionSheet } from '../lib/actionSheet';

const L2 = 6;
let controller: ReturnType<typeof mountController>, walker: WalkControllerHandle;
let frame: FrameRequestCallback;
const pad = { index: 0, id: 'Test', mapping: 'standard', connected: true, axes: [0, 0, 0, 0],
  buttons: Array.from({ length: 18 }, () => ({ pressed: false, value: 0 })) };
const cast = vi.fn();
let sent: number[];

const button = (index: number, down: boolean) => { pad.buttons[index] = { pressed: down, value: Number(down) }; };
const stick = (x: number, y: number) => { pad.axes[2] = x; pad.axes[3] = y; };
/** Shows the pad's state to one gamepad frame. */
const sample = () => frame(performance.now());
/** Time passes with a frame every 16 ms; the walk controller looks every 25 ms. */
function run(ms: number) {
  for (let t = 0; t < ms; t += 16) { sample(); vi.advanceTimersByTime(16); }
}

function mount(tv: boolean) {
  controller = mountController(tv, vi.fn(), vi.fn(), vi.fn(), vi.fn(), vi.fn());
  controller.enter({ cooldownUntil: () => 0, manaCost: () => 0, cast, attackNextMonster: vi.fn() } as unknown as CombatBindingHandle);
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'setInterval', 'clearTimeout', 'clearInterval', 'performance'] });
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => { frame = cb; return 1; });
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
  vi.stubGlobal('navigator', { getGamepads: () => [pad] });
  vi.spyOn(HTMLElement.prototype, 'getClientRects').mockImplementation(function (this: HTMLElement) {
    return (this.isConnected ? [this.getBoundingClientRect()] : []) as unknown as DOMRectList;
  });
  pad.axes.fill(0);
  pad.buttons.forEach((_, i) => button(i, false));
  sent = [];
  cast.mockClear();
  mount(false);
  const world = { playerX: 100, playerY: 100, playerZ: 7, selfSteps: 0 };
  const client = { getState: () => 'in_game', getProtocol: () => new GameProtocol(),
    send: (packet: OutputPacket) => sent.push(packet.toUint8Array()[0]) };
  walker = createWalkController({ client: client as unknown as GameClient, world: world as unknown as GameWorld,
    getHeldDirection: () => controller.blocksMovement ? null : controller.heldDirection,
    takeTaps: () => controller.takeTaps(), canRepeat: dir => controller.stillHolding(dir), stepMs: () => 300,
    onStepSent: () => { setTimeout(() => { world.selfSteps++; }, 30); } });
  button(4, true); run(16); button(4, false); run(32); // The first press connects the pad.
});
afterEach(() => {
  walker.destroy();
  controller.destroy();
  localStorage.clear();
  document.body.replaceChildren();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

// Seen first in the browser tests: with 60 pictures a second about every third press of one frame was lost.
describe('a short press of the D-pad', () => {
  const RIGHT = 15, DOWN = 13;
  /** One gamepad frame between two looks of the walk controller. */
  const glimpse = () => { sample(); vi.advanceTimersByTime(5); };
  beforeEach(() => { run(400); vi.advanceTimersToNextTimer(); });

  it('between two looks of the walk controller is one step', () => {
    button(RIGHT, true); glimpse();
    button(RIGHT, false); glimpse();
    expect(sent).toEqual([]);
    run(2000);
    expect(sent).toEqual([ClientOp.MoveEast]);
  });

  it('that a TV also sends as an arrow key leaves the step to the key', () => {
    controller.destroy(); mount(true);
    button(4, true); run(16); button(4, false); run(400); vi.advanceTimersToNextTimer();
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    button(RIGHT, true); glimpse();
    button(RIGHT, false); glimpse();
    run(2000);
    expect(sent).toEqual([]); // Only the controller is connected to the walk here.
  });

  it('that only rolls through on the way to another direction adds no step', () => {
    button(RIGHT, true); glimpse();
    button(RIGHT, false); button(DOWN, true); run(100);
    button(DOWN, false); run(2000);
    expect(sent).toEqual([ClientOp.MoveSouth]);
  });
});

describe('L2 + right stick from the pad to the server', () => {
  it('a flick is exactly one step, and letting go of L2 adds nothing', () => {
    button(L2, true); run(64);
    stick(.7, -.7); run(120);
    stick(0, 0); run(64);
    button(L2, false); run(2000);
    expect(sent).toEqual([ClientOp.MoveNorthEast]);
    expect(cast).not.toHaveBeenCalled();
  });

  it('a flick seen by one frame between two looks of the walk controller still counts once', () => {
    button(L2, true); run(400);
    vi.advanceTimersToNextTimer(); // Right after a look: the next one is 25 ms away.
    stick(-.7, .7); sample(); vi.advanceTimersByTime(10);
    stick(0, 0); sample(); vi.advanceTimersByTime(10);
    expect(sent).toEqual([]);
    run(2000);
    expect(sent).toEqual([ClientOp.MoveSouthWest]);
  });

  it('holding keeps walking', () => {
    button(L2, true); run(64);
    stick(.7, .7); run(2000);
    expect(sent.length).toBeGreaterThanOrEqual(3);
    expect(new Set(sent)).toEqual(new Set([ClientOp.MoveSouthEast]));
  });

  it('a flick during a left-stick walk is one diagonal step, then the walk goes on', () => {
    pad.axes[1] = -1; run(800);
    button(L2, true); stick(.7, -.7); run(100);
    stick(0, 0); button(L2, false); run(1500);
    expect(sent.filter(op => op === ClientOp.MoveNorthEast)).toHaveLength(1);
    expect(sent[sent.length - 1]).toBe(ClientOp.MoveNorth);
  });

  it('without L2 the right stick does not bend a walk', () => {
    pad.axes[1] = -1; stick(1, 0); run(1000);
    expect(new Set(sent)).toEqual(new Set([ClientOp.MoveNorth]));
  });

  it('does not walk while a menu is open, nor owe a step when it closes', async () => {
    const sheet = showActionSheet({ title: 'Tile actions', actions: [{ label: 'Open', onSelect: vi.fn() }] });
    await vi.waitFor(() => expect(controller.blocksMovement).toBe(true));
    button(L2, true); run(64);
    stick(.7, -.7); run(100);
    sheet.el.querySelector('button')!.click();
    await vi.waitFor(() => expect(controller.blocksMovement).toBe(false));
    run(1000);
    expect(sent).toEqual([]);
    stick(0, 0); run(32);
    stick(.7, -.7); run(32); stick(0, 0); run(1000);
    expect(sent).toEqual([ClientOp.MoveNorthEast]);
  });
});
