/**
 * Client → proxy stream of playtest measurements and verdicts. Same
 * fire-and-forget shape as the telemetry stream: a capped buffer, batched
 * POSTs every few seconds and on pagehide, failures swallowed after one
 * warning. Nothing here runs unless playtest mode is on (?playtest=1).
 *
 * Only labels, numbers, booleans and the player's own short verdict note
 * leave the page — never URLs, names, credentials or error text.
 */
import { debugConsole } from '../debugConsole';

export type PlaytestValue = number | boolean | string;
export type PlaytestData = Record<string, PlaytestValue>;

export interface PlaytestEvent {
  session: string;
  /** Client wall-clock ms. */
  t: number;
  check: string;
  kind: string;
  data: PlaytestData;
}

export interface PlaytestRecorder {
  readonly session: string;
  record(check: string, kind: string, data?: PlaytestData): void;
  /** Send whatever is buffered now (verdicts don't wait for the timer). */
  flush(): void;
  destroy(): void;
}

export const FLUSH_INTERVAL_MS = 3000;
const FLUSH_AT_EVENTS = 50;
const BUFFER_HARD_CAP = 300;
const LABEL_MAX = 32;
const NOTE_KEY = 'note';
const NOTE_MAX = 200;

/** The sink lives on the game proxy's host/port, over HTTP. */
export function playtestEndpoint(proxyUrl: string): string | null {
  try {
    const u = new URL(proxyUrl);
    u.protocol = u.protocol === 'wss:' ? 'https:' : 'http:';
    u.pathname = '/playtest';
    u.search = '';
    u.hash = '';
    return u.toString();
  } catch {
    return null;
  }
}

/** Drop anything that isn't a finite number, a boolean or a short label. */
export function sanitizeData(data: PlaytestData | undefined): PlaytestData {
  const out: PlaytestData = {};
  if (!data) return out;
  for (const [key, value] of Object.entries(data)) {
    if (typeof value === 'number') {
      if (Number.isFinite(value)) out[key] = Math.round(value * 100) / 100;
    } else if (typeof value === 'boolean') {
      out[key] = value;
    } else if (typeof value === 'string') {
      out[key] = value.slice(0, key === NOTE_KEY ? NOTE_MAX : LABEL_MAX);
    }
  }
  return out;
}

function newSessionId(): string {
  // getRandomValues works on plain http (randomUUID needs a secure context).
  return Array.from(crypto.getRandomValues(new Uint8Array(4)), (b) => b.toString(16).padStart(2, '0')).join('');
}

export interface RecorderOptions {
  fetchImpl?: typeof fetch;
  session?: string;
}

export function createPlaytestRecorder(endpoint: string, opts: RecorderOptions = {}): PlaytestRecorder {
  const doFetch = opts.fetchImpl ?? ((...args: Parameters<typeof fetch>) => fetch(...args));
  const session = opts.session ?? newSessionId();
  let buffer: PlaytestEvent[] = [];
  let warned = false;
  let destroyed = false;

  const flush = (): void => {
    if (buffer.length === 0) return;
    const batch = buffer;
    buffer = [];
    try {
      // text/plain keeps this a CORS "simple" request: no preflight, which
      // also lets the keepalive batch on pagehide go out on older TVs.
      doFetch(endpoint, {
        method: 'POST',
        headers: { 'content-type': 'text/plain;charset=UTF-8' },
        body: JSON.stringify(batch),
        keepalive: true,
      }).catch((err: unknown) => warn(err));
    } catch (err) {
      warn(err);
    }
  };
  const warn = (err: unknown): void => {
    if (warned) return;
    warned = true;
    debugConsole?.warn('[playtest] upload failed (suppressing further warnings):', err instanceof Error ? err.message : err);
  };

  const timer = setInterval(flush, FLUSH_INTERVAL_MS);
  window.addEventListener('pagehide', flush);

  return {
    session,
    record(check, kind, data) {
      if (destroyed) return;
      if (buffer.length >= BUFFER_HARD_CAP) buffer.shift();
      buffer.push({ session, t: Date.now(), check, kind, data: sanitizeData(data) });
      if (buffer.length >= FLUSH_AT_EVENTS) flush();
    },
    flush,
    destroy() {
      if (destroyed) return;
      flush();
      destroyed = true;
      clearInterval(timer);
      window.removeEventListener('pagehide', flush);
    },
  };
}
