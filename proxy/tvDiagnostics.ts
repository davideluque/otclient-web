import { mkdir, rename, writeFile, appendFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { join } from 'node:path';

const EVENT_KINDS = new Set(['boot', 'renderer-ready', 'visible', 'hidden', 'startup-error', 'script-load-error',
  'unhandled-rejection', 'renderer-error']);
const ERROR_NAMES = new Set(['TypeError', 'ReferenceError', 'RangeError', 'SyntaxError', 'Error', 'Other']);
const BUILD_STAMP = /^[0-9a-f]{7,40}( · \d{4}-\d{2}-\d{2}T[\d:.]+Z)?$/;

/**
 * Keeps only known labels and finite numbers from a /tv/log event. Free text (messages, stacks, file names)
 * is never stored, whatever a client sends. Returns null when the event has no known kind.
 */
export function sanitizeTVEvent(data: Record<string, unknown>): Record<string, string | number> | null {
  if (typeof data.kind !== 'string' || !EVENT_KINDS.has(data.kind)) return null;
  const event: Record<string, string | number> = { kind: data.kind };
  if (typeof data.errorName === 'string' && ERROR_NAMES.has(data.errorName)) event.errorName = data.errorName;
  for (const key of ['line', 'column'] as const) {
    const value = data[key];
    if (typeof value === 'number' && Number.isFinite(value)) event[key] = value;
  }
  if (typeof data.build === 'string' && data.build.length <= 64 && BUILD_STAMP.test(data.build)) event.build = data.build;
  return event;
}

export async function handleTVReport(req: IncomingMessage, res: ServerResponse, allowed: string[]): Promise<void> {
  const origin = req.headers.origin;
  if (!origin || !allowed.includes(origin)) { res.writeHead(403).end(); return; }
  res.setHeader('Access-Control-Allow-Origin', origin);
  res.setHeader('Vary', 'Origin');
  if (req.method === 'OPTIONS') {
    res.setHeader('Access-Control-Allow-Methods','POST');
    res.setHeader('Access-Control-Allow-Headers','Content-Type');
    res.writeHead(204).end(); return;
  }
  if (req.method !== 'POST') { res.writeHead(405).end(); return; }
  const chunks: Buffer[] = [];
  let size = 0;
  try {
    for await (const chunk of req) {
      size += chunk.length;
      if (size > 65536) { res.writeHead(413).end(); return; }
      chunks.push(chunk);
    }
    const data = JSON.parse(Buffer.concat(chunks).toString());
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw Error();
    const dir = process.env.TV_REPORT_DIR || 'docs/tv';
    await mkdir(dir, { recursive: true });
    if (req.url === '/tv/report') {
      if (typeof data.userAgent !== 'string' || !Array.isArray(data.pads)) throw Error();
      const tmp = join(dir, randomUUID() + '.tmp');
      await writeFile(tmp, JSON.stringify(data, null, 2) + '\n');
      await rename(tmp, join(dir, 'device-report.json'));
    } else {
      const event = sanitizeTVEvent(data);
      if (!event) throw Error();
      await appendFile(join(dir, 'device-events.jsonl'), JSON.stringify({ received: Date.now(), event }) + '\n');
    }
    res.writeHead(204).end();
  } catch { res.writeHead(400).end(); }
}
