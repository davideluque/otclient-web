// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { bindContainers, type ContainerBindingOptions } from '../lib/jamera/containerBinding';
import { GameProtocol } from '../lib/net/7.6/GameProtocol';
import type { GameClient } from '../lib/net/common/GameClient';
import { InputPacket } from '../lib/net/common/InputPacket';
import { OutputPacket } from '../lib/net/common/OutputPacket';
import { PacketDispatcher } from '../lib/net/common/PacketDispatcher';
import { showActionSheet } from '../lib/actionSheet';

const BODY = 100, BAG = 200, SWORD = 300;
let sent: number[][];

beforeEach(() => { vi.useFakeTimers(); sent = []; });
afterEach(() => { vi.useRealTimers(); document.body.replaceChildren(); });

/** Windows 0 and up, each with one sword. */
function open(windows: number[], opts: ContainerBindingOptions = {}) {
  const protocol = new GameProtocol(), dispatcher = new PacketDispatcher();
  const client = {
    getProtocol: () => protocol, getDispatcher: () => dispatcher,
    send: (packet: OutputPacket) => { sent.push([...packet.toUint8Array()]); },
  } as unknown as GameClient;
  const binding = bindContainers(client, document.body, { isBody: id => id === BODY, ...opts });
  windows.forEach((kind, id) => {
    const out = new OutputPacket();
    out.addU8(0x6e); out.addU8(id); out.addU16(kind); out.addString(kind === BODY ? 'Dead Rat' : 'Bag'); out.addU8(8); out.addU8(0); out.addU8(1); out.addU16(SWORD);
    dispatcher.dispatch(new InputPacket(out.toArrayBuffer()));
  });
  return binding;
}
const cell = (window: number) => document.querySelector<HTMLElement>(`[data-container-id="${window}"] .cell.filled`)!;
const labels = () => [...document.querySelectorAll('.action-sheet button')].map(button => button.textContent);
const finger = (type: string, el: HTMLElement) => el.dispatchEvent(new PointerEvent(type, { pointerType: 'touch', pointerId: 5, isPrimary: true, bubbles: true, clientX: 10, clientY: 10 }));
const lift = (el: HTMLElement) => { finger('pointerup', el); el.dispatchEvent(new MouseEvent('click', { detail: 1, bubbles: true })); };
const taken = [[0x78, 0xff, 0xff, 0x40, 0, 0, SWORD & 255, SWORD >> 8, 0, 0xff, 0xff, 3, 0, 0, 1]];

it('takes from a body with one tap, and opens the menu in a bag', () => {
  open([BODY, BAG]);
  finger('pointerdown', cell(0)); lift(cell(0));
  expect(sent).toEqual(taken);
  expect(labels()).toEqual([]);
  finger('pointerdown', cell(1)); lift(cell(1));
  expect(sent).toEqual(taken);
  expect(labels()).toContain('To backpack');
});

it('opens the menu of a thing in a body when the finger stays, and takes nothing', () => {
  open([BODY, BAG]);
  finger('pointerdown', cell(0));
  vi.advanceTimersByTime(500);
  expect(labels()).toEqual(['Loot', 'Move to Bag', 'Look', 'Cancel']);
  lift(cell(0));
  expect(sent).toEqual([]);
  // The next tap takes again.
  finger('pointerdown', cell(0)); lift(cell(0));
  expect(sent).toEqual(taken);
});

it('opens it with the right mouse button too', () => {
  open([BODY]);
  const asked = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
  cell(0).dispatchEvent(asked);
  expect(asked.defaultPrevented).toBe(true);
  expect(labels()).toContain('Loot');
  expect(sent).toEqual([]);
});

it('does nothing when the bag was drawn again under the finger', () => {
  open([BODY]);
  finger('pointerdown', cell(0));
  document.querySelector('.container-pane')!.replaceChildren();
  vi.advanceTimersByTime(500);
  expect(labels()).toEqual([]);
});

it('keeps the menu where the files do not know what a body is', () => {
  open([BODY], { isBody: () => null });
  cell(0).click();
  expect(labels()).toContain('Loot');
  expect(document.querySelector('.container-pane .note')).toBeNull();
});

it('gives the tapped thing to the player chosen for a trade first', () => {
  const offerItem = vi.fn(() => true);
  open([BODY], { offerItem });
  cell(0).click();
  expect(offerItem).toHaveBeenCalledOnce();
  expect(sent).toEqual([]);
});

it('says how in the window of a body, and lists the bags a thing can go to', () => {
  const binding = open([BODY, BAG]);
  expect([...document.querySelectorAll('.container-pane .note')].map(note => note.textContent)).toEqual([expect.stringMatching(/to take/)]);
  expect(binding.bags()).toEqual([{ id: 1, name: 'Bag', here: false }]);
  expect(binding.bags(1)).toEqual([{ id: 1, name: 'Bag', here: true }]);
});

it('chooses a number between one and the most there is', () => {
  const changed = vi.fn();
  showActionSheet({ actions: [], amount: { value: 2, max: 3, changed } });
  const [less, more] = document.querySelectorAll<HTMLElement>('.action-sheet .amount button');
  more.click(); more.click();
  expect(changed).toHaveBeenLastCalledWith(3);
  less.click(); less.click(); less.click();
  expect(changed).toHaveBeenLastCalledWith(1);
  expect(document.querySelector('.amount output')!.textContent).toBe('1');
});
