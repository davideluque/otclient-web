// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { bindContainers } from '../lib/jamera/containerBinding';
import { GameProtocol } from '../lib/net/7.6/GameProtocol';
import type { GameClient } from '../lib/net/common/GameClient';
import { InputPacket } from '../lib/net/common/InputPacket';
import { resetItemWireFlags, setItemWireFlags } from '../lib/net/common/itemFlags';
import type { OutputPacket } from '../lib/net/common/OutputPacket';
import { PacketDispatcher } from '../lib/net/common/PacketDispatcher';

// On a phone a finger loots from one low row (#969). Bags, and everything with a mouse, keep their windows.

const BODY = 100, BAG = 200, SWORD = 300, SHIELD = 301, AXE = 302, MOVE = 0x78, CLOSE = 0x87, UP = 0x88;
let stop = () => {};
beforeEach(() => { vi.useFakeTimers(); setItemWireFlags({ items: [] }); });
afterEach(() => { stop(); vi.useRealTimers(); resetItemWireFlags(); document.body.replaceChildren(); });

function start(finger = true) {
  const protocol = new GameProtocol(), dispatcher = new PacketDispatcher(), sent: number[][] = [], onLost = vi.fn(), hand = { finger };
  const client = {
    getProtocol: () => protocol, getDispatcher: () => dispatcher,
    send: (packet: OutputPacket) => { sent.push([...packet.toUint8Array()]); },
  } as unknown as GameClient;
  const binding = bindContainers(client, document.body, { isBody: id => id === BODY, isContainer: id => id === BAG, byFinger: () => hand.finger, onLost });
  stop = binding.destroy;
  const says = (...bytes: number[]) => dispatcher.dispatch(new InputPacket(new Uint8Array(bytes).buffer));
  const shows = (id: number, kind: number, name: string, items: number[], inside = false) =>
    says(0x6e, id, kind & 255, kind >> 8, name.length, 0, ...Buffer.from(name), 20, Number(inside), items.length, ...items.flatMap(item => [item & 255, item >> 8]));
  return {
    ...binding, sent, says, shows, hand, onLost,
    /** The things that were taken, in the order the moves went out, and from which place. */
    taken: () => sent.filter(([opcode]) => opcode === MOVE).map(packet => [packet[6] | packet[7] << 8, packet[5]]),
    of: (opcode: number) => sent.filter(packet => packet[0] === opcode).map(packet => packet[1]),
  };
}
const row = () => document.querySelector<HTMLElement>('.body-row')!;
const names = (where: string) => [...document.querySelectorAll(`${where} .name`)].map(name => name.textContent);
const cells = () => [...row().querySelectorAll<HTMLElement>('.cell')];
const button = (name: string) => row().querySelector<HTMLButtonElement>(`[aria-label="${name}"]`);
const at = { pointerType: 'touch', pointerId: 5, isPrimary: true, bubbles: true, clientX: 10, clientY: 10 };
const down = (el: HTMLElement) => el.dispatchEvent(new PointerEvent('pointerdown', at));
const up = (el: HTMLElement) => { el.dispatchEvent(new PointerEvent('pointerup', at)); if (el.isConnected) el.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 })); };
const tap = (el: HTMLElement) => { down(el); up(el); };
const settle = () => vi.advanceTimersByTime(20);

it('shows bodies in the row and bags in their windows, and with a mouse everything in windows', () => {
  const t = start();
  expect(row().hidden).toBe(true);
  t.shows(0, BAG, 'Bag', [SWORD]);
  t.shows(1, BODY, 'Dead Rat', [SWORD]);
  expect([names('.body-row'), names('.container-pane')]).toEqual([['Dead Rat'], ['Bag']]);
  expect(document.documentElement.classList.contains('body-open')).toBe(true);
  t.hand.finger = false; // A mouse was plugged in.
  t.redraw();
  expect([names('.body-row'), names('.container-pane')]).toEqual([[], ['Bag', 'Dead Rat']]);
  expect([row().hidden, document.documentElement.classList.contains('body-open')]).toEqual([true, false]);
});

it('takes with a tap, and opens the menu when the finger stays', () => {
  const t = start();
  t.shows(0, BODY, 'Dead Rat', [SWORD, SHIELD]);
  tap(cells()[1]);
  expect(t.taken()).toEqual([[SHIELD, 1]]);
  down(cells()[0]);
  vi.advanceTimersByTime(500);
  expect([...document.querySelectorAll('.action-sheet button')].map(one => one.textContent)).toContain('Loot');
  up(cells()[0]);
  expect(t.taken()).toHaveLength(1);
});

it('loses no tap when an answer comes while the finger is down, and takes nothing twice', () => {
  const t = start();
  t.shows(0, BODY, 'Dead Rat', [SWORD, SHIELD, AXE]);
  const [sword, shield] = cells();
  tap(sword); tap(sword);
  down(shield);
  t.says(0x72, 0, 0); // The sword is gone, and the shield has moved up.
  expect(cells()).toHaveLength(3);
  up(shield);
  expect(cells()).toHaveLength(2);
  settle();
  expect(t.taken()).toEqual([[SWORD, 0], [SHIELD, 0]]);
  // A finger that swipes ends without a click: the row is up to date soon after.
  down(cells()[1]);
  t.says(0x72, 0, 0);
  window.dispatchEvent(new PointerEvent('pointercancel', at));
  vi.advanceTimersByTime(100);
  expect(cells()).toHaveLength(1);
  expect(t.onLost).not.toHaveBeenCalled();
});

it('keeps the thing under the finger while the other thumb leaves the joystick', () => {
  const t = start();
  t.shows(0, BODY, 'Dead Rat', [SWORD, SHIELD]);
  const [, shield] = cells();
  down(shield);
  t.says(0x72, 0, 0);
  document.body.dispatchEvent(new PointerEvent('pointerup', { ...at, pointerId: 6 }));
  vi.advanceTimersByTime(300);
  expect(shield.isConnected).toBe(true);
  up(shield);
  expect([t.taken(), cells().length]).toEqual([[[SHIELD, 0]], 1]);
});

it('opens no menu for a body that closed while the finger was down', () => {
  const t = start();
  t.shows(0, BODY, 'Dead Rat', [SWORD]);
  const [sword] = cells(), buttons = document.querySelectorAll('button').length;
  down(sword);
  t.says(0x6f, 0); // Walked away.
  vi.advanceTimersByTime(1000);
  expect(document.querySelectorAll('button')).toHaveLength(buttons);
  up(sword);
  settle();
  expect([row().hidden, t.taken()]).toEqual([true, []]);
});

it('ignores a tap on what went while the finger was down', () => {
  const t = start();
  t.shows(0, BODY, 'Dead Rat', [SWORD, SHIELD]);
  const [sword] = cells();
  down(sword);
  t.says(0x72, 0, 0); // Somebody else took it.
  up(sword);
  expect([t.taken(), t.onLost.mock.calls.length]).toEqual([[], 0]);
});

it('shows a bag in a body in its place, takes from it too, and leads back', () => {
  const t = start();
  t.shows(0, BODY, 'Dead Rat', [BAG]);
  expect(button('Up')).toBeNull();
  down(cells()[0]);
  vi.advanceTimersByTime(500);
  // Look into it, or take it as it is.
  const offered = [...document.querySelectorAll('button')].map(one => one.textContent);
  expect(offered).toEqual(expect.arrayContaining(['Open', 'Loot']));
  [...document.querySelectorAll('button')].find(one => one.textContent === 'Open')!.click();
  up(cells()[0]);
  t.shows(0, BAG, 'Bag', [SWORD], true);
  expect([names('.body-row'), names('.container-pane')]).toEqual([['Bag'], []]);
  tap(cells()[0]);
  vi.advanceTimersByTime(500); // A move waits a moment after a use, and the bag was just opened.
  expect(t.taken()).toEqual([[SWORD, 0]]);
  t.says(0x72, 0, 0);
  vi.advanceTimersByTime(5000);
  expect(t.of(CLOSE)).toEqual([]); // There can be more in the body around it.
  button('Up')!.click();
  expect(t.of(UP)).toEqual([0]);
  t.shows(0, BODY, 'Dead Rat', [BAG]);
  expect([names('.body-row'), button('Up')]).toEqual([['Dead Rat'], null]);
});

it('closes an empty body by itself after a moment, once, and never one that got something again', () => {
  const t = start();
  t.shows(0, BODY, 'Dead Rat', [SWORD]);
  t.shows(1, BODY, 'Dead Orc', []);
  t.says(0x72, 0, 0);
  t.says(0x70, 0, SWORD & 255, SWORD >> 8);
  expect(t.of(CLOSE)).toEqual([]);
  vi.advanceTimersByTime(5000);
  expect(t.of(CLOSE)).toEqual([1]);
  expect(names('.body-row')).toEqual(['Dead Rat']);
});

it('counts anew when an empty body got something and lost it again, and stops with the game', () => {
  const t = start();
  t.shows(0, BODY, 'Dead Rat', []);
  vi.advanceTimersByTime(600);
  t.says(0x70, 0, SWORD & 255, SWORD >> 8);
  t.says(0x72, 0, 0);
  vi.advanceTimersByTime(600);
  expect(t.of(CLOSE)).toEqual([]);
  vi.advanceTimersByTime(300);
  expect(t.of(CLOSE)).toEqual([0]);
  t.shows(1, BODY, 'Dead Orc', []);
  t.destroy();
  expect(vi.getTimerCount()).toBe(0);
});

it('leaves an empty body open with a mouse, as before', () => {
  const t = start(false);
  t.shows(0, BODY, 'Dead Rat', []);
  vi.advanceTimersByTime(5000);
  expect([t.of(CLOSE), names('.container-pane')]).toEqual([[], ['Dead Rat']]);
});

it('keeps two bodies in the order they were opened, and ✕ closes both', () => {
  const t = start();
  t.shows(1, BODY, 'Dead Rat', [SWORD]);
  t.shows(0, BODY, 'Dead Rat', [SHIELD]);
  expect(names('.body-row')).toEqual(['Dead Rat 2', 'Dead Rat 1']);
  tap(cells()[1]);
  expect(t.taken()).toEqual([[SHIELD, 0]]);
  button('Close')!.click();
  expect(t.of(CLOSE).sort()).toEqual([0, 1]);
  expect(row().hidden).toBe(true); // At once, not only with the answer.
});
