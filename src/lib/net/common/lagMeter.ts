/**
 * What the lag worker does (lagWorker.ts), apart from the page: it times the
 * way to the proxy on a socket of its own, and how long the page's main
 * thread leaves a message waiting. A busy page can delay neither clock.
 */

/** Numbers of one second. Null: nothing measured in it. */
export interface LagReport {
  /** Client → proxy → client. */
  rttMs: number | null;
  /** The proxy's own longest wait of the last seconds. */
  proxyBusyMs: number | null;
  /** How long the page's main thread left messages waiting: the usual and the longest wait. */
  busyMs: number | null;
  busyWorstMs: number | null;
}

/** How often a message goes to the page. A block longer than this is always seen. */
export const BOUNCE_MS = 25;
export const REPORT_MS = 1000;
const RECONNECT_MS = 5000;
/** Before the first answer: the web server in front may not know the path at all. */
const FIRST_RETRY_MS = 60_000;
/** The proxy's close code for a path it does not know. */
const UNKNOWN_PATH = 1008;
/** A wait this long means that the device slept, or that the connection is gone. */
const GIVE_UP_MS = 10_000;

export interface LagMeterPort {
  /** Send the page a message that it returns at once: `bounced()`. */
  bounce(): void;
  report(report: LagReport): void;
}

export function createLagMeter(url: string, port: LagMeterPort): { bounced(): void } {
  const now = (): number => performance.now();
  let socket: WebSocket | null = null;
  let answersHere = false;
  let ping: { id: number; at: number } | null = null;
  let nextId = 1;
  let rttMs: number | null = null;
  let proxyBusyMs: number | null = null;
  let bouncedAt: number | null = null;
  let waits: number[] = [];

  const open = (): void => {
    const ws = new WebSocket(url);
    ws.onopen = () => { socket = ws; sendPing(); };
    ws.onmessage = (event) => {
      const at = now();
      const msg = JSON.parse(String(event.data)) as { pong?: number; loop?: number };
      if (!ping || msg.pong !== ping.id) return;
      answersHere = true;
      if (at - ping.at < GIVE_UP_MS) rttMs = at - ping.at;
      proxyBusyMs = msg.loop ?? null;
      ping = null;
    };
    ws.onclose = (event) => {
      socket = ping = null;
      if (event.code !== UNKNOWN_PATH) setTimeout(open, answersHere ? RECONNECT_MS : FIRST_RETRY_MS);
    };
  };

  const sendPing = (): void => {
    if (!socket) return;
    if (ping) {
      if (now() - ping.at >= GIVE_UP_MS) socket.close();
      return;
    }
    ping = { id: nextId++, at: now() };
    socket.send(JSON.stringify({ ping: ping.id }));
  };

  open();
  setInterval(() => {
    if (bouncedAt !== null) return;
    bouncedAt = now();
    port.bounce();
  }, BOUNCE_MS);
  setInterval(() => {
    waits.sort((a, b) => a - b);
    port.report({ rttMs, proxyBusyMs, busyMs: waits[waits.length >> 1] ?? null, busyWorstMs: waits[waits.length - 1] ?? null });
    rttMs = proxyBusyMs = null;
    waits = [];
    sendPing();
  }, REPORT_MS);

  return {
    bounced() {
      if (bouncedAt === null) return;
      const wait = now() - bouncedAt;
      bouncedAt = null;
      if (wait < GIVE_UP_MS) waits.push(wait);
    },
  };
}
