// The proxy's /ping path: a socket that only answers pings, for the client's
// worker (src/lib/net/common/lagMeter.ts). It opens no game connection.
//   Client → proxy: {"ping":<id>}
//   Proxy → client: {"pong":<id>,"loop":<ms>}   loop: the proxy's own longest wait lately
import type { WebSocket } from 'ws';
import type { LoopWatch } from './loopWatch';

/** Answers waiting to be read. A client this far behind gets no more of them. */
const MAX_WAITING_BYTES = 1024;

export function answerPings(ws: WebSocket, loop: LoopWatch): void {
  loop.start();
  ws.once('close', () => loop.stop());
  ws.on('message', (data, isBinary) => {
    const id = isBinary ? null : pingId(String(data));
    if (id === null) ws.close(1008, 'only pings');
    else if (ws.bufferedAmount < MAX_WAITING_BYTES) ws.send(JSON.stringify({ pong: id, loop: Math.round(loop.worst) }));
  });
}

function pingId(text: string): number | null {
  if (text.length > 64) return null;
  try {
    const id = (JSON.parse(text) as { ping?: unknown } | null)?.ping;
    return Number.isInteger(id) ? id as number : null;
  } catch {
    return null;
  }
}
