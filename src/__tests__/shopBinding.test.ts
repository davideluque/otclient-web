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
    expect([binding.hasOpened('Bashira'), binding.hasOpened('Sam')]).toEqual([true, false]);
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

  it('renders the window, buys the chosen amount, and closes', () => {
    const { client, dispatcher, send } = makeClient();
    registerWireSkips(dispatcher, client.getProtocol());
    const renderThumb = vi.fn(() => null);
    const binding = bindShop(client, document.body, { renderThumb });

    dispatcher.dispatch(new InputPacket(shopOpenFrame().toArrayBuffer()));
    dispatcher.dispatch(new InputPacket(shopGoodsFrame(1000, [[2120, 4]]).toArrayBuffer()));

    const pane = document.querySelector('.shop-pane') as HTMLElement;
    expect(pane).not.toBeNull();
    expect(pane.hidden).toBe(false);
    expect(pane.textContent).toContain('Bashira');
    expect(pane.textContent).toContain('Gold 1,000');

    // Buy tab lists both buyable entries; tap the fluid to check subtype echo.
    const rows = [...pane.querySelectorAll('.row')] as HTMLElement[];
    expect(rows.map((r) => r.textContent)).toEqual([
      expect.stringContaining('Rope'),
      expect.stringContaining('Vial of oil'),
    ]);
    expect(renderThumb).toHaveBeenCalledWith(2874, 11); // oil vial sprite and fluid subtype
    rows[1].click();
    for (let i = 0; i < 4; i++) pane.querySelector<HTMLButtonElement>('[aria-label="More"]')!.click();
    expect(pane.querySelector('.sum')?.textContent).toBe('500 gold'); // 5 × 100, display only
    pane.querySelector<HTMLButtonElement>('.confirm')!.click();
    // C->S 0x7A: u16 serverId 2006, u8 subType 11, u8 amount 5 — no price bytes.
    expect(packetBytes(send.mock.calls.at(-1)![0])).toEqual([0x7a, 0xd6, 0x07, 11, 5]);

    // ✕ sends the close request and drops the window locally.
    pane.querySelector<HTMLButtonElement>('[aria-label="Close shop"]')!.click();
    expect(packetBytes(send.mock.calls.at(-1)![0])).toEqual([0x7c]);
    expect(binding.manager.current).toBeNull();
    expect(pane.hidden).toBe(true);
    binding.destroy();
  });

  it('continues dragging when a goods update refreshes the window', () => {
    document.documentElement.classList.add('tv-layout'); // Only a screen with room lets a window be moved.
    const { client, dispatcher } = makeClient();
    const binding = bindShop(client, document.body);
    dispatcher.dispatch(new InputPacket(shopOpenFrame().toArrayBuffer()));
    const pane = document.querySelector<HTMLElement>('.shop-pane')!;
    pane.querySelector('.gp-head')!.dispatchEvent(new PointerEvent('pointerdown', {
      pointerId: 1, isPrimary: true, button: 0, clientX: 10, clientY: 15, bubbles: true,
    }));
    dispatcher.dispatch(new InputPacket(shopGoodsFrame(750, []).toArrayBuffer()));
    window.dispatchEvent(new PointerEvent('pointermove', { pointerId: 1, clientX: 40, clientY: 55 }));
    expect(pane.style.left).toBe('30px');
    expect(pane.style.top).toBe('40px');
    expect(pane.querySelector('.money')?.textContent).toBe('Gold 750');
    binding.destroy();
  });

  it('caps sell amounts by owned count and echoes the catalog identity', () => {
    const { client, dispatcher, send } = makeClient();
    registerWireSkips(dispatcher, client.getProtocol());
    const binding = bindShop(client, document.body);

    dispatcher.dispatch(new InputPacket(shopOpenFrame().toArrayBuffer()));
    dispatcher.dispatch(new InputPacket(shopGoodsFrame(1000, [[2120, 7]]).toArrayBuffer()));

    const pane = document.querySelector('.shop-pane') as HTMLElement;
    const sellTab = [...pane.querySelectorAll('.gp-tabs button')].find((b) => b.textContent === 'Sell') as HTMLElement;
    sellTab.click();

    const rows = [...pane.querySelectorAll('.row')] as HTMLElement[];
    expect(rows).toHaveLength(1); // only rope is sellable
    expect(rows[0].textContent).toContain('×7');
    // From 1, one step back is everything the player has.
    pane.querySelector<HTMLButtonElement>('[aria-label="Less"]')!.click();
    expect(pane.querySelector('output')?.textContent).toBe('7');
    expect(pane.querySelector('.sum')?.textContent).toBe('56 gold');
    pane.querySelector<HTMLButtonElement>('.confirm')!.click();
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

describe('bindShop from a keyboard', () => {
  const key = (name: string, repeat = false) => new KeyboardEvent('keydown', { key: name, repeat, bubbles: true, cancelable: true });
  function openShop() {
    const { client, dispatcher, send } = makeClient();
    const binding = bindShop(client, document.body)!;
    dispatcher.dispatch(new InputPacket(shopOpenFrame().toArrayBuffer()));
    dispatcher.dispatch(new InputPacket(shopGoodsFrame(1000, [[2120, 4]]).toArrayBuffer()));
    return { binding, send, list: document.querySelector<HTMLElement>('.shop-pane [role=listbox]')! };
  }

  it('Enter buys the chosen amount once; holding it never buys again', () => {
    const { binding, send, list } = openShop();
    list.dispatchEvent(key('Enter', true));
    expect(send).not.toHaveBeenCalled();
    list.dispatchEvent(key('ArrowRight'));
    list.dispatchEvent(key('Enter'));
    list.dispatchEvent(key('Enter', true));
    expect(send).toHaveBeenCalledTimes(1);
    expect(packetBytes(send.mock.calls[0][0])).toEqual([0x7a, 0x48, 0x08, 0, 2]);
    binding.destroy();
  });

  it('close() sends the close request once and drops the window', () => {
    const { binding, send } = openShop();
    binding.close();
    expect(send).toHaveBeenCalledTimes(1);
    expect(binding.manager.current).toBeNull();
    binding.close(); // nothing open: nothing sent
    expect(send).toHaveBeenCalledTimes(1);
    binding.destroy();
  });
});
