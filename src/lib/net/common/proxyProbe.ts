import { createServerPing } from './serverPing';

/**
 * Client half of the proxy latency probe (wire contract in
 * proxy/latencyProbe.ts). Once the proxy says hello on the game socket,
 * a text-frame ping goes out every few seconds; each pong yields the
 * client↔proxy round trip plus the proxy's rolling view of server
 * turnaround, so a lag report can say which hop costs the time.
 *
 * Only asks while a readout shows (`enabled`). An older proxy never says
 * hello, so nothing is ever sent to it.
 */

export interface ProxyLatencySample {
  /** Client → proxy → client over the game WebSocket (Wi-Fi + proxy event loop). */
  rttMs: number;
  /** Proxy → OT server → proxy turnaround, rolling median / p90 of `serverN` packets. */
  serverP50: number;
  serverP90: number;
  serverN: number;
  /** Proxy's TCP connect time to the OT server for this socket. */
  connectMs: number;
  /** The game server answers pings itself (`onServerPing`), so `serverPart` is not needed. */
  serverAnswers: boolean;
}

/**
 * An estimate of the game server's part of the way, for servers that do not
 * answer a ping. The proxy can time replies only in a protocol it can read; where it cannot (an
 * encrypted one, or before the first reply) the time its own connection to
 * the server took is the network's part of the same way.
 */
export const serverPart = (sample: ProxyLatencySample): number => sample.serverN > 0 ? sample.serverP50 : sample.connectMs;

/** What GameClient drives: one attach per game socket. */
export interface ProxyProbePort {
  /** `askServer` sends the game's own ping, where the server answers one. */
  attach(send: (text: string) => boolean, askServer?: () => boolean): void;
  receive(text: string): void;
  /** The game server's ping message arrived; its last byte was number `position` of the stream. */
  heardPing(position: number): void;
  detach(): void;
}

export interface ProxyProbe extends ProxyProbePort {
  /**
   * Ping now instead of waiting out the interval, for a listener that just
   * started (the metrics overlay mounts after the hello's first sample was
   * already reported). A no-op until the proxy has said hello.
   */
  sampleNow(): void;
  destroy(): void;
}

export const PROBE_INTERVAL_MS = 5000;
/** How long the server may take to show that it answers: it pings every 5 to 6 seconds, and the question follows. */
const FIRST_ANSWER_MS = 15_000;
const NEXT_ANSWER_MS = 30_000;

export interface ProxyProbeOptions {
  onSample(sample: ProxyLatencySample): void;
  /** Proxy → game server → proxy, from a ping the server answered. */
  onServerPing?(ms: number): void;
  /** Whether anybody looks at the numbers now; no ping goes out otherwise. */
  enabled?: () => boolean;
  intervalMs?: number;
  now?: () => number;
}

export function createProxyProbe(opts: ProxyProbeOptions): ProxyProbe {
  const now = opts.now ?? (() => performance.now());
  const intervalMs = opts.intervalMs ?? PROBE_INTERVAL_MS;
  let send: ((text: string) => boolean) | null = null;
  let timer: ReturnType<typeof setInterval> | null = null;
  let connectMs = 0;
  let nextId = 1;
  let pending: { id: number; at: number } | null = null;
  let askServer: (() => boolean) | null = null;
  /** The proxy can time an answer of the game server. */
  let timesAnswers = false;
  /** Until then no answer is only a late one. */
  let trustUntil = -Infinity;

  const serverPing = createServerPing({
    now,
    enabled: () => timesAnswers && askServer !== null && (opts.enabled?.() ?? true),
    // The proxy times the game message that follows this text.
    ask: (id) => (send?.(JSON.stringify({ ask: id })) ?? false) && (askServer?.() ?? false),
    answered: (id, position) => send?.(JSON.stringify({ answered: id, at: position })),
  });
  const trust = (ms: number): void => { trustUntil = Math.max(trustUntil, now() + ms); };

  const ping = (): void => {
    if (opts.enabled && !opts.enabled()) return;
    const id = nextId++;
    // An unanswered ping is simply replaced: the next pong tells the truth.
    if (send?.(JSON.stringify({ ping: id }))) pending = { id, at: now() };
  };
  const stop = (): void => {
    if (timer !== null) clearInterval(timer);
    timer = null;
    serverPing.stop();
    timesAnswers = false;
    trustUntil = -Infinity;
  };

  return {
    attach(next, nextAskServer) {
      stop();
      send = next;
      askServer = nextAskServer ?? null;
      pending = null;
    },
    receive(text) {
      let msg: Record<string, unknown>;
      try {
        const parsed: unknown = JSON.parse(text);
        if (!parsed || typeof parsed !== 'object') return;
        msg = parsed as Record<string, unknown>;
      } catch {
        return;
      }
      if (msg['probe'] === 1) {
        connectMs = typeof msg['connectMs'] === 'number' ? msg['connectMs'] : 0;
        stop();
        timesAnswers = msg['timesAnswers'] === true;
        trust(FIRST_ANSWER_MS);
        ping();
        timer = setInterval(ping, intervalMs);
        return;
      }
      if (typeof msg['answer'] === 'number' && typeof msg['ms'] === 'number') {
        trust(NEXT_ANSWER_MS);
        opts.onServerPing?.(msg['ms']);
        return;
      }
      if (pending && msg['pong'] === pending.id) {
        const num = (k: string): number => (typeof msg[k] === 'number' ? msg[k] : 0);
        opts.onSample({
          rttMs: now() - pending.at,
          serverP50: num('srvP50'),
          serverP90: num('srvP90'),
          serverN: num('srvN'),
          connectMs,
          serverAnswers: timesAnswers && askServer !== null && now() < trustUntil,
        });
        pending = null;
      }
    },
    heardPing: (position) => serverPing.heard(position),
    sampleNow() {
      if (timer === null) return;
      trust(FIRST_ANSWER_MS);
      ping();
      serverPing.soon();
    },
    detach() {
      stop();
      send = null;
      askServer = null;
      pending = null;
    },
    destroy() {
      this.detach();
    },
  };
}
