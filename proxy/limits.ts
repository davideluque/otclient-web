// Connection limits. The game server sees every player as the proxy's own
// address, so its per-IP protections hit everyone at once. These limits stop
// one abuser before the server blocks the proxy.
import type { ProxyConfig } from './config';

const WINDOW_MS = 60_000;
/** Idle addresses remembered. With all their timestamps this is a few MB at most. */
const MAX_IDLE_ENTRIES = 10_000;

interface Entry {
  active: number;
  /** Times of admitted connections in the last minute, oldest first. */
  connects: number[];
  logins: number[];
}

type Limits = Pick<
  ProxyConfig,
  'maxConnections' | 'maxConnectionsPerIp' | 'connectsPerIpPerMinute' | 'loginsPerIpPerMinute'
>;

export class ConnectionLimits {
  private total = 0;
  /** Least recently used first, so eviction starts at the front. */
  private readonly entries = new Map<string, Entry>();
  private readonly limits: Limits;
  private readonly maxEntries: number;

  constructor(limits: Limits, maxIdleEntries = MAX_IDLE_ENTRIES) {
    this.limits = limits;
    this.maxEntries = maxIdleEntries;
  }

  get size(): number {
    return this.entries.size;
  }

  /** Counts the connection and returns null, or returns why it is refused. */
  admit(key: string, isLogin: boolean, now: number): string | null {
    const { maxConnections, maxConnectionsPerIp, connectsPerIpPerMinute, loginsPerIpPerMinute } = this.limits;
    if (maxConnections && this.total >= maxConnections) return 'server full, try again soon';

    const entry = this.entries.get(key) ?? { active: 0, connects: [], logins: [] };
    this.entries.delete(key);
    this.entries.set(key, entry);
    this.evict(key);
    expire(entry.connects, now);
    expire(entry.logins, now);

    if (maxConnectionsPerIp && entry.active >= maxConnectionsPerIp) return 'too many connections from your network';
    // Refused attempts are not counted, so a player who waits always gets back in.
    if (connectsPerIpPerMinute && entry.connects.length >= connectsPerIpPerMinute) return 'too many connections, wait a minute';
    if (isLogin && loginsPerIpPerMinute && entry.logins.length >= loginsPerIpPerMinute) return 'too many logins, wait a minute';

    this.total++;
    entry.active++;
    if (connectsPerIpPerMinute) entry.connects.push(now);
    if (isLogin && loginsPerIpPerMinute) entry.logins.push(now);
    return null;
  }

  /**
   * Call once for every admitted connection that ended. A login that never reached the game server guessed no
   * password: it does not count, so players in one home do not lock each other out during a restart. As a connection it counts.
   */
  release(key: string, unreachedLogin = false): void {
    this.total--;
    const entry = this.entries.get(key);
    if (!entry) return;
    entry.active--;
    if (unreachedLogin) entry.logins.pop();
    if (!entry.active && !entry.connects.length && !entry.logins.length) this.entries.delete(key);
  }

  private evict(current: string): void {
    if (this.entries.size <= this.maxEntries) return;
    // Entries with open connections must stay; maxConnections bounds those.
    for (const [key, entry] of this.entries) {
      if (entry.active || key === current) continue;
      this.entries.delete(key);
      return;
    }
  }
}

function expire(times: number[], now: number): void {
  let old = 0;
  while (old < times.length && now - times[old] >= WINDOW_MS) old++;
  if (old) times.splice(0, old);
}
