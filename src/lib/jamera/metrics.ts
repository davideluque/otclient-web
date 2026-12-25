/**
 * Lightweight metrics bus for the lag investigation: producers
 * (walkController, renderer) report timings unconditionally — a null
 * check when no sink is attached — and the metrics overlay registers
 * itself as the sink while visible. Keeps instrumentation out of every
 * constructor signature.
 */

export type MetricName =
  /** buildMove sent → server step confirmation observed (network + server). */
  | 'step'
  /** One renderer rebuild of the visible region (phone CPU). */
  | 'repaint'
  /** A walk sent from rest → its confirmation: the step's round trip, no tile wait. */
  | 'stepRest'
  /** Client ↔ proxy round trip, timed in a worker: a busy page does not count. */
  | 'proxyRtt'
  /** The same over the game socket, where the worker cannot: a busy page counts too. */
  | 'proxyRttRough'
  /** Proxy ↔ game server round trip of a ping the server answered. */
  | 'serverTurn'
  /** The same for servers without such an answer (net/common/proxyProbe.ts, serverPart). */
  | 'serverRough'
  /** How long the page's main thread left a message waiting in the last second: the longest wait, then the usual one. */
  | 'busyWorst'
  | 'busy'
  /** The proxy's own longest wait lately. */
  | 'proxyBusy'
  /** First sprite wanted → no picture on screen missing, once per session (sprites on demand). */
  | 'firstPicture';

export interface MetricsSink {
  report(name: MetricName, ms: number): void;
}

import { telemetry } from './telemetry';

let sink: MetricsSink | null = null;
const observers = new Set<MetricsSink>();

export function setMetricsSink(next: MetricsSink | null): void {
  sink = next;
}

/** Extra listener next to the overlay's sink (the playtest recorder). Returns its remover. */
export function observeMetrics(observer: MetricsSink): () => void {
  observers.add(observer);
  return () => observers.delete(observer);
}

export function reportMetric(name: MetricName, ms: number): void {
  sink?.report(name, ms);
  for (const o of observers) o.report(name, ms);
  // Every metric also lands in the telemetry stream (no-op when the
  // stream is off) so on-device numbers are analyzable offline.
  telemetry(name, { ms: Math.round(ms) });
}
