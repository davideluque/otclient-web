// @vitest-environment happy-dom

import { afterEach, describe, expect, it, vi } from 'vitest';
import { createStatusBar, NAME_MS, StatusIcon } from '../lib/statusBar';
import { bindStatus } from '../lib/jamera/statusBinding';
import { GameProtocol } from '../lib/net/7.6/GameProtocol';
import { parsePlayerIcons } from '../lib/net/8.6/playerProtocol';
import { PacketDispatcher } from '../lib/net/common/PacketDispatcher';
import { InputPacket } from '../lib/net/common/InputPacket';
import { OutputPacket } from '../lib/net/common/OutputPacket';
import type { GameClient } from '../lib/net/common/GameClient';

afterEach(() => { document.body.replaceChildren(); localStorage.clear(); });

describe('createStatusBar', () => {
  it('shows exactly the chips in the mask and hides the bar when empty', () => {
    const bar = createStatusBar();
    const el = document.querySelector('.status-bar') as HTMLElement;

    bar.setIcons(StatusIcon.Poison | StatusIcon.Haste);
    const on = [...el.querySelectorAll('.chip.on')].map((c) => c.getAttribute('data-bit'));
    expect(on).toEqual([String(StatusIcon.Poison), String(StatusIcon.Haste)]);
    expect(el.style.display).toBe('flex');

    bar.setIcons(0);
    expect(el.style.display).toBe('none');
    bar.destroy();
  });
});

describe('8.60 icons (#820)', () => {
  it('knows each of the sixteen bits the server sends', () => {
    const bar = createStatusBar();
    for (let bit = 0; bit < 16; bit++) {
      const mask = parsePlayerIcons(new InputPacket(new Uint8Array([(1 << bit) & 0xff, (1 << bit) >> 8]).buffer));
      bar.setIcons(mask);
      expect(bar.el.querySelectorAll('.chip.on')).toHaveLength(1);
    }
    bar.setIcons(StatusIcon.ZoneBlocked | StatusIcon.ProtectionZone);
    expect([...bar.el.querySelectorAll('.chip.on b')].map(b => b.textContent)).toEqual(['No protection zone', 'Protection zone']);
    bar.destroy();
  });
});

describe('condition names', () => {
  it('name the protection zone only the first three times on this device, and every other one always (#954)', async () => {
    /** Loads the page anew, then the condition comes and goes. */
    const named = async (times: number, bit: number) => {
      vi.resetModules();
      const bar = (await import('../lib/statusBar')).createStatusBar(), seen: boolean[] = [];
      for (let i = 0; i < times; i++) {
        bar.setIcons(bit);
        const chip = bar.el.querySelector(`[data-bit="${bit}"]`)!;
        expect(chip.classList.contains('on')).toBe(true);
        seen.push(chip.classList.contains('named'));
        bar.setIcons(0);
      }
      bar.destroy();
      return seen;
    };
    expect(await named(2, StatusIcon.ProtectionZone)).toEqual([true, true]);
    expect(await named(3, StatusIcon.ProtectionZone)).toEqual([true, false, false]);
    expect(await named(5, StatusIcon.Poison)).toEqual([true, true, true, true, true]);
    expect(await named(5, StatusIcon.ZoneBlocked)).toEqual([true, true, true, true, true]);
    // A browser without room left reads the old number and keeps no new one.
    vi.stubGlobal('localStorage', { getItem: () => '1', setItem: () => { throw new Error('full'); }, clear: () => {} });
    expect(await named(4, StatusIcon.ProtectionZone)).toEqual([true, true, false, false]);
    vi.unstubAllGlobals();
  });

  it('show for about two seconds when a condition starts, and again when it returns', () => {
    vi.useFakeTimers();
    const bar = createStatusBar();
    const named = () => [...bar.el.querySelectorAll('.chip.named b')].map(b => b.textContent);
    bar.setIcons(StatusIcon.Poison);
    expect(named()).toEqual(['Poisoned']);
    vi.advanceTimersByTime(NAME_MS - 500);
    bar.setIcons(StatusIcon.Poison | StatusIcon.Haste); // The server repeats what is still on.
    expect(named()).toEqual(['Poisoned', 'Hasted']);
    vi.advanceTimersByTime(1000);
    expect(named()).toEqual(['Hasted']);
    vi.advanceTimersByTime(NAME_MS);
    expect(named()).toEqual([]);
    expect(bar.el.querySelectorAll('.chip.on')).toHaveLength(2);
    bar.setIcons(0);
    bar.setIcons(StatusIcon.Poison);
    expect(named()).toEqual(['Poisoned']);
    bar.destroy();
    vi.useRealTimers();
  });
});

describe('bindStatus', () => {
  it('shows Hungry when the food runs out, whatever the server sends meanwhile, and hides it after a meal (#954)', () => {
    vi.useFakeTimers();
    const protocol = new GameProtocol(), dispatcher = new PacketDispatcher();
    const binding = bindStatus({ getProtocol: () => protocol, getDispatcher: () => dispatcher } as unknown as GameClient);
    const on = () => [...binding.bar.el.querySelectorAll('.chip.on b')].map(b => b.textContent);
    expect(on()).toEqual([]); // A server that says nothing about food.
    binding.food(1210);
    vi.advanceTimersByTime(10_000);
    expect(on()).toEqual([]);
    vi.advanceTimersByTime(1000);
    expect(on()).toEqual(['Hungry']);
    dispatcher.dispatch(new InputPacket(new Uint8Array([0xa2, StatusIcon.Haste]).buffer));
    expect(on()).toEqual(['Hasted', 'Hungry']);
    binding.food(1800);
    expect(on()).toEqual(['Hasted']);
    binding.food(0);
    expect(on()).toEqual(['Hasted', 'Hungry']);
    binding.food(1201);
    binding.destroy();
    expect(vi.getTimerCount()).toBe(0);
    vi.useRealTimers();
  });

  it('renders 0xA2 bitmasks from the wire and unbinds on destroy', () => {
    const protocol = new GameProtocol();
    const dispatcher = new PacketDispatcher();
    const client = {
      getProtocol: () => protocol,
      getDispatcher: () => dispatcher,
    } as unknown as GameClient;

    const binding = bindStatus(client);
    const out = new OutputPacket();
    out.addU8(0xa2);
    out.addU8(StatusIcon.InFight | StatusIcon.ManaShield);
    dispatcher.dispatch(new InputPacket(out.toArrayBuffer()));

    const on = [...document.querySelectorAll('.chip.on')].map((c) => c.getAttribute('data-bit'));
    expect(on).toEqual([String(StatusIcon.ManaShield), String(StatusIcon.InFight)]);
    binding.destroy();
    expect(document.querySelector('.status-bar')).toBeNull();
  });
});
