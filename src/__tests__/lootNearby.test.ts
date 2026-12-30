// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest';
import { GameWorld } from '../lib/GameWorld';
import { showCombatButtons } from '../lib/combatButtons';
import { bindCombatModes } from '../lib/jamera/combatModesBinding';
import { openLootPage } from '../lib/loot/page';
import { GameClient } from '../lib/net/common/GameClient';
import { InputPacket } from '../lib/net/common/InputPacket';
import { resetItemWireFlags, setItemWireFlags } from '../lib/net/common/itemFlags';
import { OutputPacket } from '../lib/net/common/OutputPacket';
import { resolveProtocolProfile } from '../lib/net/createProtocol';
import { hidePopup } from '../lib/ui/popup';

const query = [0x32, 70, 3, 0, 103, 101, 116], loot = [0x8f, 2];
const capability = 'can loot-nearby';

afterEach(() => {
  hidePopup();
  localStorage.clear();
  document.body.replaceChildren();
  resetItemWireFlags();
});

function game(profile = '860') {
  const protocol = resolveProtocolProfile(profile).createGameProtocol();
  const client = new GameClient('', {}, protocol), dispatcher = client.getDispatcher();
  const send = vi.spyOn(client, 'send').mockReturnValue(true);
  const sent = () => send.mock.calls.map(([packet]) => [...packet.toUint8Array()]);
  function enter() {
    protocol.registerWireSkips(dispatcher);
    return bindCombatModes(client);
  }
  function receive(write: (out: OutputPacket) => void) {
    const out = new OutputPacket();
    write(out);
    dispatcher.dispatch(new InputPacket(out.toArrayBuffer()));
  }
  const reply = (...lines: string[]) => receive(out => {
    for (const text of lines) { out.addU8(0x32); out.addU8(70); out.addString(text); }
  });
  return { protocol, dispatcher, send, sent, enter, receive, reply };
}

it.each(['860', '860-canary'])('asks once per login on %s and forgets the answer on reconnect', profile => {
  const t = game(profile), first = t.enter();
  expect(t.send.mock.calls[1][1]).toBe(false);
  t.reply('part 1', 'food bread', 'can loot-nearby ', 'can loot-nearby later');
  expect(first.canLootNearby).toBe(false);
  t.reply('vocation knight', capability);
  t.reply('end 2', 'unknown', capability);
  expect(first.canLootNearby).toBe(true);
  expect(t.sent()).toEqual([[0xa0, 2, 0, 1], query]);
  const again = t.enter();
  expect(again.canLootNearby).toBe(false);
  t.reply(capability, 'end 1');
  again.lootNearby();
  again.lootNearby();
  expect(t.sent()).toEqual([[0xa0, 2, 0, 1], query, [0xa0, 2, 0, 1], query, loot, loot]);
});

it('consumes other channels and later messages whole, also before the binding takes over', () => {
  const t = game(), next = vi.fn();
  t.protocol.registerWireSkips(t.dispatcher);
  t.dispatcher.on(5, next);
  const frame = () => t.receive(out => {
    out.addU8(0x32); out.addU8(0); out.addString(capability);
    out.addU8(0x32); out.addU8(70); out.addU16(3); out.addBytes(Uint8Array.of(0xff, 5, 0x32));
    out.addU8(5);
  });
  frame();
  const modes = t.enter();
  frame();
  expect(modes.canLootNearby).toBe(false);
  t.reply(capability);
  frame();
  expect(modes.canLootNearby).toBe(true);
  expect(next).toHaveBeenCalledTimes(3);
});

it.each(['760', '761', '860'])('never loots without a reply on %s', profile => {
  const t = game(profile), modes = t.enter();
  modes.lootNearby();
  expect(document.querySelector('.gp-popup')?.textContent).toBe('This server cannot loot nearby bodies.');
  expect(t.sent()).toEqual(profile === '860' ? [[0xa0, 2, 0, 1], query] : [[0xa0, 2, 0, 1]]);
});

it('shows the bag only for a body within one tile on this floor, including underfoot', () => {
  const t = game(), modes = t.enter();
  const world = Object.assign(new GameWorld(t.protocol), { playerX: 100, playerY: 100, playerZ: 7 });
  world.registerHandlers(t.dispatcher);
  const body = 118, bag = 106;
  setItemWireFlags({ items: [] });
  const buttons = showCombatButtons(modes, world, position =>
    (world.getTile(position.x, position.y, position.z)?.items ?? []).map((item, stackPos) =>
      ({ position, stackPos, item, thingId: item.id })), id => id === body);
  const take = document.querySelector<HTMLButtonElement>('.combat-buttons [aria-label="Loot nearby"]')!;
  const visible = () => { buttons.updateLoot(); return !take.hidden; };
  const tile = (op: number, item: number) => t.receive(out => {
    out.addU8(op); out.addPosition(101, 101, 7); out.addU8(0); out.addU16(item);
  });
  tile(0x6a, body);
  expect(visible()).toBe(false);
  t.reply(capability);
  expect(visible()).toBe(true);
  expect(take.hasAttribute('aria-pressed')).toBe(false);
  take.click();
  expect(t.sent().slice(2)).toEqual([loot]);
  world.playerX--;
  expect(visible()).toBe(false);
  world.playerX = world.playerY = 101;
  expect(visible()).toBe(true);
  world.playerZ++;
  expect(visible()).toBe(false);
  world.playerZ--;
  tile(0x6b, bag);
  expect(visible()).toBe(false);
  tile(0x6a, body);
  expect(visible()).toBe(true);
  tile(0x6b, bag);
  expect(visible()).toBe(false);
  buttons.destroy();
  expect(take.isConnected).toBe(false);
});

it('asks for what is carried once the server offers it, and takes only whole lists (#1262)', () => {
  const { carriedItems } = resolveProtocolProfile('860').createGameProtocol();
  expect(['items 3031:87 7618:6', 'items', 'items-off'].map(text => carriedItems!.parse(text))).toEqual([
    { amounts: new Map([[3031, 87], [7618, 6]]) }, { amounts: new Map() }, { amounts: null },
  ]);
  expect(['items 3031', 'items 3031:x', 'items  3031:1', 'items-off now', 'food 9'].map(text => carriedItems!.parse(text))).toEqual(Array(5).fill(undefined));
  const t = game();
  t.enter();
  expect(t.sent()).toEqual([[0xa0, 2, 0, 1], query]);
  t.reply('can items');
  expect(t.sent().slice(2)).toEqual([[0x32, 70, 5, 0, ...[...'items'].map(c => c.charCodeAt(0))]]);
  expect(t.send.mock.lastCall![1]).toBe(false);
  expect(resolveProtocolProfile('760').createGameProtocol().carriedItems).toBeUndefined();
});

it('receives the saved loot list before its offer and starts fresh at each login', () => {
  const t = game(), first = t.enter().lootList!;
  t.reply('part loot 7 except never 12 only');
  expect(first.offered).toBe(false);
  t.reply('can loot-list', capability);
  expect(first.offered).toBe(true);
  expect(first.state.never).toEqual([12]);
  first.toggle(12);
  const packet = new InputPacket(t.send.mock.lastCall![0].toArrayBuffer());
  expect([packet.getU8(), packet.getU8(), packet.getString()]).toEqual([0x32, 70, 'put loot 7 except never only']);
  t.reply('saved loot 8');
  const next = t.enter().lootList!;
  expect(next.offered).toBe(false);
  t.reply('can loot-list');
  expect(next.state).toEqual({ choice: 'all', never: [], only: [] });
});

it('gates the page on the offer and redraws an open page on a conflict', () => {
  const t = game(), list = t.enter().lootList!, closed = vi.fn();
  const open = () => openLootPage(list, id => 'Item ' + id, () => document.createElement('canvas'), () => null, closed);
  t.reply('part loot 3 except never 12 only');
  expect(open()).toBeNull();
  t.reply('can loot-list');
  open();
  const page = document.querySelector<HTMLElement>('.loot-page')!;
  const press = (input: string) => page.dispatchEvent(new CustomEvent('pad-input', { detail: { input, repeat: false } }));
  expect(page.querySelector('.gp-label')?.textContent).toBe('Item 12');
  press('down');
  press('activate');
  expect(page.querySelector('.gp-empty')?.textContent).toContain('Never loot this');
  t.reply('part loot 4 only never only 8');
  expect(page.querySelector('[aria-pressed=true]')?.textContent).toBe('Only my list');
  expect(page.querySelector('.gp-label')?.textContent).toBe('Item 8');
  press('right');
  expect(page.querySelector('.gp-empty')?.textContent).toContain('takes everything');
  press('back');
  expect(closed).toHaveBeenCalledOnce();
  expect(page.isConnected).toBe(false);
});
