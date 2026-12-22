// Latency probe on the game socket: lets a client (?metrics=1) split its lag
// into client↔proxy and proxy↔server time without touching game bytes.
//
// Wire contract (client side: src/lib/net/common/proxyProbe.ts):
// - Game bytes are always BINARY WebSocket frames. Control messages are
//   TEXT frames of small JSON, so the two can never be confused, and the
//   proxy never forwards a text frame to the OT server.
// - A client opts in by adding `?probe=1` to the socket URL. Older proxies
//   strip the query and never answer, so the client (which only pings after
//   the hello below) stays silent. Clients that don't opt in never receive
//   a text frame.
// - Proxy → client once TCP is up: {"probe":1,"connectMs":N}
// - Client → proxy:                 {"ping":<id>}
// - Proxy → client:                 {"pong":<id>,"srvN":n,"srvP50":ms,"srvP90":ms}
//
// srv* is the proxy's view of server turnaround: for each client packet
// sent while none is outstanding, the time until the server's next bytes.
// Packets that get no reply (a keepalive pong) pair with the next unrelated
// push, so this reads high in its tail; the median is the useful number.

export const PROBE_PARAM = 'probe';
/** Turnaround samples kept for the rolling median/p90. */
export const TURNAROUND_WINDOW = 64;
/** A pairing longer than this is an unanswered packet meeting a later push, not a turnaround. */
export const TURNAROUND_MAX_MS = 2000;

/** Whether the upgrade URL asks for the probe. */
export function wantsProbe(url: string | undefined): boolean {
  const query = (url ?? '').split('?')[1];
  return query !== undefined && new URLSearchParams(query).get(PROBE_PARAM) === '1';
}

export function helloMessage(connectMs: number): string {
  return JSON.stringify({ probe: 1, connectMs: Math.round(connectMs) });
}

/** Rolling proxy↔server turnaround: two timestamps per client packet, a sort per pong. */
export class TurnaroundTracker {
  private samples: number[] = [];
  private next = 0;
  private pendingAt: number | null = null;

  /** A client packet was written to the server. */
  sent(now: number): void {
    if (this.pendingAt === null) this.pendingAt = now;
  }

  /** Server bytes arrived. */
  received(now: number): void {
    if (this.pendingAt === null) return;
    const ms = now - this.pendingAt;
    this.pendingAt = null;
    if (ms < 0 || ms > TURNAROUND_MAX_MS) return;
    if (this.samples.length < TURNAROUND_WINDOW) this.samples.push(ms);
    else this.samples[this.next] = ms;
    this.next = (this.next + 1) % TURNAROUND_WINDOW;
  }

  stats(): { n: number; p50: number; p90: number } {
    if (!this.samples.length) return { n: 0, p50: 0, p90: 0 };
    const sorted = [...this.samples].sort((a, b) => a - b);
    const at = (p: number): number =>
      Math.round(sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(p * sorted.length) - 1))] * 10) / 10;
    return { n: sorted.length, p50: at(0.5), p90: at(0.9) };
  }
}

/** The proxy's answer to a client text frame, or null to ignore it. */
export function controlReply(text: string, tracker: TurnaroundTracker): string | null {
  if (text.length > 64) return null;
  let msg: unknown;
  try {
    msg = JSON.parse(text);
  } catch {
    return null;
  }
  if (!msg || typeof msg !== 'object') return null;
  const id = (msg as Record<string, unknown>)['ping'];
  if (typeof id !== 'number' || !Number.isInteger(id)) return null;
  const s = tracker.stats();
  return JSON.stringify({ pong: id, srvN: s.n, srvP50: s.p50, srvP90: s.p90 });
}
