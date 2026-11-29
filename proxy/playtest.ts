// Playtest sink: the client (?playtest=1) POSTs batches of check
// measurements and the player's verdicts; each valid event is appended as
// one JSONL line to PLAYTEST_FILE for an engineer to read afterwards
// (npm run playtest:report). Same trust posture as /telemetry, plus the
// bridge's Origin allowlist when one is configured. Only a fixed shape is
// accepted: labels, numbers, booleans and a short player note — anything
// else (stack traces, URLs, free text in other fields) is dropped.
import { appendFile, mkdir, stat } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { dirname, resolve } from 'node:path';

export const PLAYTEST_MAX_BODY = 64 * 1024;
/** The proxy may be internet-facing: stop appending once the file is this big. */
export const PLAYTEST_MAX_FILE_BYTES = 20 * 1024 * 1024;
let fullWarned = false;

async function fileSize(file: string): Promise<number> {
  try {
    return (await stat(file)).size;
  } catch {
    return 0; // missing file
  }
}
const MAX_EVENTS = 200;
const MAX_KEYS = 24;
const NOTE_MAX = 200;

const SESSION_RE = /^[a-z0-9]{1,16}$/i;
const LABEL_RE = /^[a-z][a-z0-9_-]{0,23}$/i;
const KEY_RE = /^[a-z][a-z0-9_]{0,31}$/i;
// Short machine labels ('n', 'key', 'follow'): no slashes, colons or spaces,
// so nothing URL- or path-like slips through a label field.
const VALUE_LABEL_RE = /^[a-z0-9_.-]{0,32}$/i;

export function playtestFile(env: NodeJS.ProcessEnv = process.env, cwd = process.cwd()): string {
  return resolve(cwd, env['PLAYTEST_FILE'] || '.local/playtest/results.jsonl');
}

export interface PlaytestLine {
  received: number;
  session: string;
  t: number;
  check: string;
  kind: string;
  data: Record<string, number | boolean | string>;
}

/** The stored line for a valid event, or null. */
export function validatePlaytestEvent(raw: unknown, received: number): PlaytestLine | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const e = raw as Record<string, unknown>;
  if (typeof e['session'] !== 'string' || !SESSION_RE.test(e['session'])) return null;
  if (typeof e['t'] !== 'number' || !Number.isFinite(e['t'])) return null;
  if (typeof e['check'] !== 'string' || !LABEL_RE.test(e['check'])) return null;
  if (typeof e['kind'] !== 'string' || !LABEL_RE.test(e['kind'])) return null;
  const rawData = e['data'] ?? {};
  if (!rawData || typeof rawData !== 'object' || Array.isArray(rawData)) return null;
  const entries = Object.entries(rawData as Record<string, unknown>);
  if (entries.length > MAX_KEYS) return null;
  const data: PlaytestLine['data'] = {};
  for (const [key, value] of entries) {
    if (!KEY_RE.test(key)) return null;
    if (typeof value === 'number') {
      if (!Number.isFinite(value)) return null;
      data[key] = value;
    } else if (typeof value === 'boolean') {
      data[key] = value;
    } else if (typeof value === 'string') {
      if (key === 'note') {
        if (e['kind'] !== 'verdict' || value.length > NOTE_MAX) return null;
        // eslint-disable-next-line no-control-regex
        data[key] = value.replace(/[\u0000-\u001f\u007f]/g, ' ');
      } else if (VALUE_LABEL_RE.test(value)) {
        data[key] = value;
      } else {
        return null;
      }
    } else {
      return null;
    }
  }
  return { received, session: e['session'], t: e['t'], check: e['check'], kind: e['kind'], data };
}

/** Valid lines from a POSTed batch; null when the body isn't a JSON array. */
export function parsePlaytestBatch(body: string, received: number): PlaytestLine[] | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return null;
  }
  if (!Array.isArray(parsed)) return null;
  return parsed.slice(0, MAX_EVENTS).flatMap((raw) => {
    const line = validatePlaytestEvent(raw, received);
    return line ? [line] : [];
  });
}

export async function handlePlaytest(
  req: IncomingMessage,
  res: ServerResponse,
  allowed: string[],
  file: string,
  maxFileBytes = PLAYTEST_MAX_FILE_BYTES,
): Promise<void> {
  const origin = req.headers.origin;
  if (allowed.length && (!origin || !allowed.includes(origin))) {
    res.writeHead(403).end();
    return;
  }
  const cors = {
    'Access-Control-Allow-Origin': origin && allowed.length ? origin : '*',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'content-type',
    Vary: 'Origin',
  };
  if (req.method === 'OPTIONS') {
    res.writeHead(204, cors).end();
    return;
  }
  if (req.method !== 'POST') {
    res.writeHead(405, cors).end();
    return;
  }
  const chunks: Buffer[] = [];
  let size = 0;
  // Oversized bodies are drained, not buffered, so the client still gets
  // its 413 instead of a reset socket.
  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size <= PLAYTEST_MAX_BODY) chunks.push(chunk);
  }
  if (size > PLAYTEST_MAX_BODY) {
    res.writeHead(413, cors).end();
    return;
  }
  const lines = parsePlaytestBatch(Buffer.concat(chunks).toString('utf8'), Date.now());
  if (!lines) {
    res.writeHead(400, cors).end();
    return;
  }
  if (lines.length && await fileSize(file) >= maxFileBytes) {
    if (!fullWarned) {
      fullWarned = true;
      console.warn(`playtest file ${file} is over ${maxFileBytes} bytes; refusing further results (move it away to resume)`);
    }
    res.writeHead(507, cors).end();
    return;
  }
  if (lines.length) {
    try {
      await mkdir(dirname(file), { recursive: true });
      await appendFile(file, lines.map((l) => JSON.stringify(l)).join('\n') + '\n');
    } catch (err) {
      console.warn('playtest write failed:', err instanceof Error ? err.message : err);
      res.writeHead(500, cors).end();
      return;
    }
  }
  res.writeHead(204, cors).end();
}
