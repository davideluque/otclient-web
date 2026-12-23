// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { bindShop as bindShopMaybe } from '../lib/jamera/shopBinding';
import { ShopManager } from '../lib/shop';
import { JameraGameProtocol as GameProtocol } from '../lib/net/7.6/jamera/JameraGameProtocol';
import { GameProtocol as Protocol76 } from '../lib/net/7.6/GameProtocol';
import { PacketDispatcher } from '../lib/net/common/PacketDispatcher';
import { InputPacket } from '../lib/net/common/InputPacket';
import { OutputPacket } from '../lib/net/common/OutputPacket';
import { registerWireSkips } from '../lib/net/7.6/wireSkips';
import type { GameProtocol as GameProtocolSpec } from '../lib/net/common/types';
import type { GameClient } from '../lib/net/common/GameClient';

function bindShop(...args: Parameters<typeof bindShopMaybe>) {
  const binding = bindShopMaybe(...args);
  if (!binding) throw new Error('expected the Jamera protocol to provide a shop');
  return binding;
}

function makeClient() {
  const protocol = new GameProtocol();
  const dispatcher = new PacketDispatcher();
  const send = vi.fn();
  const client = {
    getProtocol: () => protocol,
    getDispatcher: () => dispatcher,
    send,
  } as unknown as GameClient;
  return { client, dispatcher, protocol, send };
}

function shopOpenFrame(): OutputPacket {
  const out = new OutputPacket();
  out.addU8(0x7a);
  out.addString('Bashira');
  out.addU16(2);
  out.addU16(2120); out.addU16(3003); out.addU8(0);
  out.addString('rope'); out.addU32(50); out.addU32(8);
  out.addU16(2006); out.addU16(2874); out.addU8(11);
  out.addString('vial of oil'); out.addU32(100); out.addU32(0);
  return out;
}

function shopGoodsFrame(money: number, items: Array<[number, number]>): OutputPacket {
  const out = new OutputPacket();
  out.addU8(0x7b);
  out.addU32(money);
  out.addU8(items.length);
  for (const [serverId, count] of items) {
    out.addU16(serverId);
    out.addU16(count);
  }
  return out;
}

function packetBytes(packet: unknown): number[] {
  return [...new Uint8Array((packet as OutputPacket).toArrayBuffer())];
}

describe('bindShop', () => {
  it('binds nothing on the canonical 7.6 protocol, which has no shop', () => {
    const protocol = new Protocol76();
    const dispatcher = new PacketDispatcher();
    const client = { getProtocol: () => protocol, getDispatcher: () => dispatcher, send: vi.fn() } as unknown as GameClient;
    registerWireSkips(dispatcher, protocol);
    expect(bindShopMaybe(client)).toBeNull();
    expect((protocol as GameProtocolSpec).shop).toBeUndefined();
    expect(protocol.serverOpcodes.ShopOpen).toBeUndefined();
    expect(protocol.serverOpcodes.LoginQueue).toBeUndefined();
    expect(protocol.login.readQueue).toBeUndefined();
    expect('ShopBuy' in protocol.clientOpcodes).toBe(false);
  });


  it('overrides the wireSkips and mirrors open/goods/close', () => {
    const { client, dispatcher } = makeClient();
    registerWireSkips(dispatcher, client.getProtocol());
    const binding = bindShop(client);

    dispatcher.dispatch(new InputPacket(shopOpenFrame().toArrayBuffer()));
    expect(binding.manager.current?.npcName).toBe('Bashira');
    expect(binding.manager.current?.items).toHaveLength(2);

    dispatcher.dispatch(new InputPacket(shopGoodsFrame(750, [[2120, 4]]).toArrayBuffer()));
    expect(binding.manager.current?.money).toBe(750);
    expect(binding.manager.current?.goods.get(2120)).toBe(4);

    const close = new OutputPacket();
    close.addU8(0x7c);
    dispatcher.dispatch(new InputPacket(close.toArrayBuffer()));
    expect(binding.manager.current).toBeNull();
    binding.destroy();
  });

  it('destroy() unregisters the handlers and clears state', () => {
    const { client, dispatcher } = makeClient();
    registerWireSkips(dispatcher, client.getProtocol());
    const binding = bindShop(client);

    dispatcher.dispatch(new InputPacket(shopOpenFrame().toArrayBuffer()));
    expect(binding.manager.current).not.toBeNull();
    binding.destroy();
    expect(binding.manager.current).toBeNull();
  });

  it('renders the window, sends a buy request from the amount sheet, and closes', () => {
    const { client, dispatcher, send } = makeClient();
    registerWireSkips(dispatcher, client.getProtocol());
    const renderThumb = vi.fn(() => null);
    const binding = bindShop(client, document.body, { renderThumb });

    dispatcher.dispatch(new InputPacket(shopOpenFrame().toArrayBuffer()));
    dispatcher.dispatch(new InputPacket(shopGoodsFrame(1000, [[2120, 4]]).toArrayBuffer()));

    const pane = document.querySelector('.shop-pane') as HTMLElement;
    expect(pane).not.toBeNull();
    expect(pane.style.display).not.toBe('none');
    expect(pane.textContent).toContain('Bashira');
    expect(pane.textContent).toContain('1000 gp');

    // Buy tab lists both buyable entries; tap the fluid to check subtype echo.
    const rows = [...pane.querySelectorAll('.row')] as HTMLElement[];
    expect(rows.map((r) => r.textContent)).toEqual([
      expect.stringContaining('rope'),
      expect.stringContaining('vial of oil'),
    ]);
    expect(renderThumb).toHaveBeenCalledWith(2874, 11); // oil vial sprite and fluid subtype
    rows[1].click();

    const sheetActions = [...document.querySelectorAll('.action-sheet button')] as HTMLElement[];
    const buyFive = sheetActions.find((b) => b.textContent?.includes('Buy 5'));
    expect(buyFive?.textContent).toContain('500 gp'); // 5 × 100, display only
    buyFive!.click();
    // C->S 0x7A: u16 serverId 2006, u8 subType 11, u8 amount 5 — no price bytes.
    expect(packetBytes(send.mock.calls.at(-1)![0])).toEqual([0x7a, 0xd6, 0x07, 11, 5]);

    // ✕ sends the close request and drops the window locally.
    (pane.querySelector('.head button:last-child') as HTMLElement).click();
    expect(packetBytes(send.mock.calls.at(-1)![0])).toEqual([0x7c]);
    expect(binding.manager.current).toBeNull();
    expect(pane.style.display).toBe('none');
    binding.destroy();
  });

  it('continues dragging when a goods update refreshes the window', () => {
    const { client, dispatcher } = makeClient();
    const binding = bindShop(client, document.body);
    dispatcher.dispatch(new InputPacket(shopOpenFrame().toArrayBuffer()));
    const pane = document.querySelector<HTMLElement>('.shop-pane')!;
    pane.querySelector('.head')!.dispatchEvent(new PointerEvent('pointerdown', {
      pointerId: 1, isPrimary: true, button: 0, clientX: 10, clientY: 15, bubbles: true,
    }));
    dispatcher.dispatch(new InputPacket(shopGoodsFrame(750, []).toArrayBuffer()));
    window.dispatchEvent(new PointerEvent('pointermove', { pointerId: 1, clientX: 40, clientY: 55 }));
    expect(pane.style.left).toBe('30px');
    expect(pane.style.top).toBe('40px');
    expect(pane.querySelector('.money')?.textContent).toBe('750 gp');
    binding.destroy();
  });

  it('caps sell amounts by owned count and echoes the catalog identity', () => {
    const { client, dispatcher, send } = makeClient();
    registerWireSkips(dispatcher, client.getProtocol());
    const binding = bindShop(client, document.body);

    dispatcher.dispatch(new InputPacket(shopOpenFrame().toArrayBuffer()));
    dispatcher.dispatch(new InputPacket(shopGoodsFrame(1000, [[2120, 7]]).toArrayBuffer()));

    const pane = document.querySelector('.shop-pane') as HTMLElement;
    const sellTab = [...pane.querySelectorAll('.tabs button')].find((b) => b.textContent === 'Sell') as HTMLElement;
    sellTab.click();

    const rows = [...pane.querySelectorAll('.row')] as HTMLElement[];
    expect(rows).toHaveLength(1); // only rope is sellable
    expect(rows[0].textContent).toContain('×7');
    rows[0].click();

    const labels = [...document.querySelectorAll('.action-sheet button')]
      .map((b) => b.textContent ?? '')
      .filter((t) => t.startsWith('Sell'));
    // Offer the exact stack alongside preset quantities.
    expect(labels).toEqual(['Sell 1 — 8 gp', 'Sell 5 — 40 gp', 'Sell 7 — 56 gp']);

    (
      [...document.querySelectorAll('.action-sheet button')]
        .find((b) => b.textContent === 'Sell 7 — 56 gp') as HTMLElement
    ).click();
    expect(packetBytes(send.mock.calls.at(-1)![0])).toEqual([0x7b, 0x48, 0x08, 0, 7]);
    binding.destroy();
  });
});

describe('ShopManager', () => {
  it('ignores goods without an open window and keeps money across re-open', () => {
    const manager = new ShopManager();
    manager.setGoods({ money: 99, items: [] });
    expect(manager.current).toBeNull();

    manager.open({ npcName: 'A', items: [] });
    manager.setGoods({ money: 42, items: [{ serverId: 1, count: 2 }] });
    manager.open({ npcName: 'B', items: [] }); // superseding window keeps last money
    expect(manager.current?.npcName).toBe('B');
    expect(manager.current?.money).toBe(42);
  });
});

describe('bindShop with a held key (#720 review)', () => {
  const enter = (repeat: boolean) => new KeyboardEvent('keydown', { key: 'Enter', repeat, bubbles: true, cancelable: true });
  function openSheet() {
    const { client, dispatcher, send } = makeClient();
    const binding = bindShop(client, document.body);
    dispatcher.dispatch(new InputPacket(shopOpenFrame().toArrayBuffer()));
    dispatcher.dispatch(new InputPacket(shopGoodsFrame(1000, [[2120, 4]]).toArrayBuffer()));
    const row = document.querySelector<HTMLButtonElement>('.shop-pane .row')!;
    return { binding, send, row };
  }

  it('a repeated Enter never opens the amount sheet or confirms an amount', () => {
    const { binding, row } = openSheet();
    expect(row.dispatchEvent(enter(true))).toBe(false); // repeat on the row: no click
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    row.click(); // the first, real press opens the sheet while Enter is still down
    const buy = document.querySelector<HTMLButtonElement>('.action-sheet button')!;
    expect(buy.textContent).toContain('Buy 1');
    expect(buy.dispatchEvent(enter(true))).toBe(false);
    // Still the same press: a non-repeat keydown before any keyup is refused too.
    expect(buy.dispatchEvent(enter(false))).toBe(false);
    document.dispatchEvent(new KeyboardEvent('keyup', { key: 'Enter' }));
    expect(buy.dispatchEvent(enter(false))).toBe(true); // a fresh press may confirm
    binding.destroy();
    document.body.replaceChildren();
  });

  it('a sheet opened with nothing held accepts the next Enter', () => {
    const { binding, row } = openSheet();
    row.click();
    const buy = document.querySelector<HTMLButtonElement>('.action-sheet button')!;
    expect(buy.dispatchEvent(enter(false))).toBe(true);
    binding.destroy();
    document.body.replaceChildren();
  });

  it('close() sends the close request and drops the window and its sheet', () => {
    const { binding, send, row } = openSheet();
    row.click();
    send.mockClear();
    binding.close();
    expect(send).toHaveBeenCalledTimes(1);
    expect(binding.manager.current).toBeNull();
    expect(document.querySelector('.action-sheet')).toBeNull();
    binding.close(); // nothing open: nothing sent
    expect(send).toHaveBeenCalledTimes(1);
    binding.destroy();
    document.body.replaceChildren();
  });
});
