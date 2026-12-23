// Whose connection is this? Behind nginx every socket comes from loopback, so
// the player's address is in a header, and a header is only worth reading when
// a proxy we trust wrote it.
import * as net from 'node:net';
import type { IncomingMessage } from 'node:http';

/** Canonical text form, IPv4-mapped IPv6 as plain IPv4. Null if it is not an address. */
export function normalizeIp(text: string): string | null {
  const family = net.isIP(text);
  if (family === 4) return text;
  // Zone ids (fe80::1%eth0) only mean something on the machine itself.
  if (family !== 6 || text.includes('%')) return null;
  const ip = new URL(`http://[${text}]`).hostname.slice(1, -1);
  const mapped = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(ip);
  if (!mapped) return ip;
  const [high, low] = [parseInt(mapped[1], 16), parseInt(mapped[2], 16)];
  return `${high >> 8}.${high & 255}.${low >> 8}.${low & 255}`;
}

function isTrusted(ip: string, trusted: net.BlockList): boolean {
  return trusted.check(ip, net.isIP(ip) === 6 ? 'ipv6' : 'ipv4');
}

/** The player's address: a trusted proxy's word for it, else the socket peer. */
export function clientIp(req: Pick<IncomingMessage, 'headers' | 'socket'>, trusted: net.BlockList): string {
  const peer = normalizeIp((req.socket?.remoteAddress ?? '').split('%')[0]);
  if (!peer) return 'unknown';
  if (!isTrusted(peer, trusted)) return peer;

  const real = normalizeIp(String(req.headers['x-real-ip'] ?? '').trim());
  if (real) return real;

  // Each hop appends the address it saw, so only the right-hand end is
  // trustworthy: walk left past our own proxies and stop at the first other.
  const hops = String(req.headers['x-forwarded-for'] ?? '').split(',');
  for (const hop of hops.reverse()) {
    const ip = normalizeIp(hop.trim());
    if (!ip) break;
    if (!isTrusted(ip, trusted)) return ip;
  }
  return peer;
}

/**
 * What per-IP limits count by. An IPv6 customer usually owns a whole /64, so
 * counting single addresses would limit nobody.
 */
export function limitKey(ip: string): string {
  if (net.isIP(ip) !== 6) return ip;
  const [head, tail] = ip.split('::');
  const left = head ? head.split(':') : [];
  const right = tail ? tail.split(':') : [];
  const groups = tail === undefined
    ? left
    : [...left, ...Array<string>(8 - left.length - right.length).fill('0'), ...right];
  return groups.slice(0, 4).join(':') + '::/64';
}

/** Client-supplied text for a log line: printable ASCII only, and short. */
export function logSafe(text: string, max = 80): string {
  const clean = text.slice(0, max).replace(/[^\x21-\x7e]/g, '?');
  return text.length > max ? `${clean}...` : clean;
}
