// Latency probe on the game socket: lets the client split its lag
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
// - Proxy → client once TCP is up: {"probe":1,"connectMs":N,"timesAnswers":true}
// - Client → proxy:                 {"ping":<id>}
// - Proxy → client:                 {"pong":<id>,"srvN":n,"srvP50":ms,"srvP90":ms}
//
// Where the game server answers a ping of its own (proxy/answerClock.ts):
// - Client → proxy:                 {"ask":<id>}, then the ping as the next game message
// - Client → proxy:                 {"answered":<id>,"at":<last byte of the answer in the server's stream>}
// - Proxy → client:                 {"answer":<id>,"ms":N}
//
// srv* is the proxy's view of server turnaround, timed only for requests the
// server answers directly, as told by a per-version ReplyProfile
// (proxy/turnaround76.ts), and for the answers above. A session with neither
// yields srvN 0.

import type { AnswerClock } from './answerClock';

export const PROBE_PARAM = 'probe';
/** Turnaround samples kept for the rolling median/p90. */
export const TURNAROUND_WINDOW = 64;
/** A reply later than this was never coming; whatever matches afterwards is something else. */
export const TURNAROUND_MAX_MS = 2000;

/** Whether the upgrade URL asks for the probe. */
export function wantsProbe(url: string | undefined): boolean {
  const query = (url ?? '').split('?')[1];
  return query !== undefined && new URLSearchParams(query).get(PROBE_PARAM) === '1';
}

export function helloMessage(connectMs: number): string {
  return JSON.stringify({ probe: 1, connectMs: Math.round(connectMs), timesAnswers: true });
}

/** What one client packet means for the pairing. */
export interface Expectation {
  /** Requests whose replies look alike share a key. */
  key: string;
  /** Whether a server frame answers it. Absent: this packet cannot be timed. */
  answers?(frame: Uint8Array): boolean;
}

/** A protocol version's request/reply knowledge, one instance per socket. */
export interface ReplyProfile {
  /** Whether a session opening with this client packet speaks this protocol in the clear. */
  recognizes(packet: Uint8Array): boolean;
  /** Null for packets the server does not answer directly. */
  request(packet: Uint8Array, now: number): Expectation | null;
  /** Every server frame, whether or not anything is pending. */
  observe(frame: Uint8Array, now: number): void;
}

/**
 * Rolling proxy↔server turnaround. Packets and frames here are OT payloads:
 * the U16 length prefix is stripped.
 */
export class TurnaroundTracker {
  private samples: number[] = [];
  private next = 0;
  private pending: { at: number; expect: Expectation } | null = null;
  private recognized: boolean | null = null;
  private buffer: Uint8Array = new Uint8Array(0);
  private readonly profile: ReplyProfile;

  constructor(profile: ReplyProfile) {
    this.profile = profile;
  }

  /** A client message (one length-prefixed packet) was written to the server. */
  sent(message: Uint8Array, now: number): void {
    const packet = message.subarray(2);
    this.recognized ??= this.profile.recognizes(packet);
    if (!this.recognized) return;
    const expect = this.profile.request(packet, now);
    if (!expect) return;
    if (this.pending && now - this.pending.at > TURNAROUND_MAX_MS) this.pending = null;
    // Two alike requests in flight: the next reply could be either's, so time neither.
    if (this.pending?.expect.key === expect.key) this.pending = null;
    else if (expect.answers) this.pending = { at: now, expect };
  }

  /** Server bytes arrived: any split of the frame stream. */
  received(chunk: Uint8Array, now: number): void {
    if (!this.recognized) return;
    let data = this.buffer.length ? Buffer.concat([this.buffer, chunk]) : chunk;
    while (data.length >= 2) {
      const end = 2 + (data[0] | (data[1] << 8));
      if (data.length < end) break;
      this.frame(data.subarray(2, end), now);
      data = data.subarray(end);
    }
    this.buffer = data;
  }

  private frame(frame: Uint8Array, now: number): void {
    this.profile.observe(frame, now);
    if (!this.pending?.expect.answers?.(frame)) return;
    const ms = now - this.pending.at;
    this.pending = null;
    if (ms >= 0 && ms <= TURNAROUND_MAX_MS) this.record(ms);
  }

  record(ms: number): void {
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

/** The proxy's answer to a client text frame, or null when there is none. */
export function controlReply(text: string, tracker: TurnaroundTracker, clock: AnswerClock): string | null {
  if (text.length > 64) return null;
  let msg: unknown;
  try {
    msg = JSON.parse(text);
  } catch {
    return null;
  }
  if (!msg || typeof msg !== 'object') return null;
  const { ping, ask, answered, at } = msg as Record<string, unknown>;
  if (isInteger(ping)) {
    const s = tracker.stats();
    return JSON.stringify({ pong: ping, srvN: s.n, srvP50: s.p50, srvP90: s.p90 });
  }
  if (isInteger(ask)) clock.arm(ask);
  if (!isInteger(answered) || !isInteger(at)) return null;
  const ms = clock.answered(answered, at);
  if (ms === null) return null;
  tracker.record(ms);
  return JSON.stringify({ answer: answered, ms: Math.round(ms * 10) / 10 });
}

const isInteger = (value: unknown): value is number => Number.isInteger(value);
