import type { LagReport } from './lagMeter';

export interface LagWatch {
  /** Whether the way to the proxy is measured here; otherwise the game socket's own ping has to do. */
  readonly timesProxy: boolean;
  destroy(): void;
}

/** Reports without a ping before the game socket takes over. */
const MISSED_REPORTS = 5;

/** The page's half of the lag worker. Null where the browser gives no worker. */
export function createLagWatch(makeWorker: () => Worker, proxyUrl: string, onReport: (report: LagReport) => void): LagWatch | null {
  let worker: Worker;
  try {
    worker = makeWorker();
  } catch {
    return null;
  }
  let missed = MISSED_REPORTS;
  worker.onmessage = (event: MessageEvent<LagReport | null>) => {
    if (!event.data) {
      worker.postMessage(null);
      return;
    }
    missed = event.data.rttMs === null ? missed + 1 : 0;
    onReport(event.data);
  };
  worker.postMessage(`${proxyUrl}/ping`);
  return {
    get timesProxy() { return missed < MISSED_REPORTS; },
    destroy: () => worker.terminate(),
  };
}
