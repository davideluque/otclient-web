import { describe, expect, it } from 'vitest';
import { ConnectionLimits } from './limits';

const limits = (over: object = {}, idle?: number): ConnectionLimits => new ConnectionLimits(
  { maxConnections: 0, maxConnectionsPerIp: 0, connectsPerIpPerMinute: 0, loginsPerIpPerMinute: 0, ...over }, idle);

describe('ConnectionLimits', () => {
  it('caps the total and frees a slot on release', () => {
    const l = limits({ maxConnections: 2 });
    expect(l.admit('a', false, 0)).toBeNull();
    expect(l.admit('b', false, 0)).toBeNull();
    expect(l.admit('c', false, 0)).toMatch(/server full/);
    l.release('a');
    expect(l.admit('c', false, 0)).toBeNull();
  });

  it('caps one address without touching the others', () => {
    const l = limits({ maxConnectionsPerIp: 1 });
    expect(l.admit('a', false, 0)).toBeNull();
    expect(l.admit('a', false, 0)).toMatch(/your network/);
    expect(l.admit('b', false, 0)).toBeNull();
    l.release('a');
    expect(l.admit('a', false, 0)).toBeNull();
  });

  it('never admits more than the limit in any minute, and refusals do not extend the wait', () => {
    const l = limits({ connectsPerIpPerMinute: 3 });
    for (const t of [0, 10_000, 20_000]) { expect(l.admit('a', false, t)).toBeNull(); l.release('a'); }
    for (let t = 21_000; t < 60_000; t += 1000) expect(l.admit('a', false, t)).toMatch(/wait a minute/);
    expect(l.admit('a', false, 60_000)).toBeNull();
    expect(l.admit('a', false, 60_001)).toMatch(/wait a minute/);
  });

  it('does not count a login that never reached the game server, but still counts the connection', () => {
    const l = limits({ connectsPerIpPerMinute: 4, loginsPerIpPerMinute: 1 });
    for (const t of [0, 1, 2]) { expect(l.admit('a', true, t)).toBeNull(); l.release('a', true); }
    expect(l.admit('a', true, 3)).toBeNull();
    l.release('a');
    expect(l.admit('a', true, 4)).toMatch(/too many connections/);
  });

  it('limits logins more strictly than game connections', () => {
    const l = limits({ connectsPerIpPerMinute: 5, loginsPerIpPerMinute: 1 });
    expect(l.admit('a', true, 0)).toBeNull();
    expect(l.admit('a', true, 1)).toMatch(/too many logins/);
    expect(l.admit('a', false, 2)).toBeNull();
  });

  it('remembers a bounded number of idle addresses and never forgets connected ones', () => {
    const l = limits({ maxConnectionsPerIp: 1, connectsPerIpPerMinute: 9 }, 50);
    expect(l.admit('connected', false, 0)).toBeNull();
    for (let i = 0; i < 1000; i++) { l.admit(`ip${i}`, false, i); l.release(`ip${i}`); }
    expect(l.size).toBeLessThanOrEqual(50);
    expect(l.admit('connected', false, 1000)).toMatch(/your network/);
  });

  it('keeps counting a new address when every remembered one is active', () => {
    const limits = new ConnectionLimits(
      { maxConnections: 0, maxConnectionsPerIp: 1, connectsPerIpPerMinute: 0, loginsPerIpPerMinute: 0 }, 1);
    expect(limits.admit('a', false, 0)).toBeNull();
    expect(limits.admit('b', false, 0)).toBeNull();
    expect(limits.admit('b', false, 0)).toBe('too many connections from your network');
  });
});
