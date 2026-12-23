import type { IncomingMessage } from 'node:http';
import { describe, expect, it } from 'vitest';
import { clientIp, limitKey, logSafe, normalizeIp } from './clientIp';
import { readConfig } from './config';

const trusted = readConfig({}).trustedProxies;
const from = (remoteAddress: string | undefined, headers: Record<string, string> = {}): string =>
  clientIp({ headers, socket: { remoteAddress } } as unknown as IncomingMessage, trusted);

describe('clientIp', () => {
  it('uses X-Real-IP from a trusted proxy, over IPv4, IPv6 and mapped loopback', () => {
    for (const peer of ['127.0.0.1', '::1', '::ffff:127.0.0.1']) {
      expect(from(peer, { 'x-real-ip': '203.0.113.5', 'x-forwarded-for': '192.0.2.9' })).toBe('203.0.113.5');
    }
  });

  it('ignores the headers of any other peer', () => {
    expect(from('192.0.2.7', { 'x-real-ip': '203.0.113.5', 'x-forwarded-for': '203.0.113.5' })).toBe('192.0.2.7');
    expect(from('::ffff:192.0.2.7', { 'x-real-ip': '203.0.113.5' })).toBe('192.0.2.7');
  });

  it('falls back to the right-most untrusted X-Forwarded-For entry', () => {
    expect(from('127.0.0.1', { 'x-forwarded-for': '198.51.100.1, 203.0.113.5, 127.0.0.1' })).toBe('203.0.113.5');
    expect(from('127.0.0.1', { 'x-real-ip': 'nonsense', 'x-forwarded-for': '203.0.113.5' })).toBe('203.0.113.5');
  });

  it('falls back to the peer when no header holds an address', () => {
    expect(from('127.0.0.1')).toBe('127.0.0.1');
    expect(from('127.0.0.1', { 'x-real-ip': '1.2.3.4\nopen ip=evil', 'x-forwarded-for': '203.0.113.5, junk' })).toBe('127.0.0.1');
    expect(from(undefined)).toBe('unknown');
  });
});

it('normalizes addresses', () => {
  expect(normalizeIp('::ffff:203.0.113.5')).toBe('203.0.113.5');
  expect(normalizeIp('::ffff:cb00:7105')).toBe('203.0.113.5');
  expect(normalizeIp('2001:0DB8:0:0:0:0:0:1')).toBe('2001:db8::1');
  expect(normalizeIp('fe80::1%eth0')).toBeNull();
  expect(normalizeIp('203.0.113.5:80')).toBeNull();
});

it('counts IPv6 clients by /64', () => {
  expect(limitKey('203.0.113.5')).toBe('203.0.113.5');
  expect(limitKey('2001:db8:1:2:3:4:5:6')).toBe(limitKey('2001:db8:1:2:ffff::1'));
  expect(limitKey('2001:db8::1')).toBe('2001:db8:0:0::/64');
  expect(limitKey('2001:db8:1:2::1')).not.toBe(limitKey('2001:db8:1:3::1'));
  expect(limitKey('::1')).toBe('0:0:0:0::/64');
});

it('keeps client text on one short log line', () => {
  expect(logSafe('/a\r\nopen ip=1 \u001b[31mé')).toBe('/a??open?ip=1??[31m?');
  expect(logSafe('x'.repeat(200))).toBe('x'.repeat(80) + '...');
});
