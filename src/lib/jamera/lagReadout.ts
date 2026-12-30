import type { MetricName } from './metrics';
import { RecentValues, shortMs, showMs } from './recentValues';

/** Collects what the measuring reports and puts it in words, for both readouts. */
export interface LagReadout {
  report(name: MetricName, ms: number): void;
  /** The whole way to the game server and back. "~" marks an estimate. */
  ping(): string;
  /** The same for the player: one steady number, the usual one of late, or "—". */
  steadyPing(): string;
  /** The longest the page left things waiting in the last seconds, or null. */
  worstBusy(): string | null;
  /** How long the page leaves things waiting; null where that is not measured. */
  busy(): string | null;
  /** The parts of the ping, for the diagnostics readout. */
  parts(): string;
}

export function createLagReadout(): LagReadout {
  const recent = {
    proxyRtt: new RecentValues(), proxyRttRough: new RecentValues(),
    serverTurn: new RecentValues(), serverRough: new RecentValues(),
    busy: new RecentValues(), proxyBusy: new RecentValues(),
  };
  let busyWorst = 0;

  /** From the measurement that reported last: the exact one and the estimate take turns, never both at once. */
  const part = (exact: RecentValues, rough: RecentValues): { ms: number; worst: number; about: string } | null => {
    const values = rough.lastAt > exact.lastAt ? rough : exact;
    const ms = values.usual();
    return ms === null ? null : { ms, worst: Math.max(ms, values.worst() ?? ms), about: values === rough ? '~' : '' };
  };
  const toProxy = () => part(recent.proxyRtt, recent.proxyRttRough);
  const toServer = () => part(recent.serverTurn, recent.serverRough);
  const oneWay = (way: ReturnType<typeof part>): string => way ? way.about + showMs(way.ms, way.worst) : '—';

  return {
    report(name, ms) {
      if (name === 'busyWorst') busyWorst = ms;
      else if (name === 'busy') recent.busy.push(ms, busyWorst);
      else if (Object.hasOwn(recent, name)) recent[name as keyof typeof recent].push(ms);
    },
    ping() {
      const proxy = toProxy(), server = toServer();
      if (!proxy || !server) return '—';
      // Spikes of the two parts need not come together, so they are not added up.
      const worst = Math.max(proxy.worst + server.ms, proxy.ms + server.worst);
      return (proxy.about || server.about) + showMs(Math.max(1, proxy.ms + server.ms), worst);
    },
    steadyPing() {
      const proxy = toProxy(), server = toServer();
      return proxy && server ? shortMs(Math.max(1, proxy.ms + server.ms)) : '—';
    },
    worstBusy() {
      const ms = recent.busy.worst() ?? recent.busy.usual();
      return ms === null ? null : shortMs(ms);
    },
    busy() {
      const ms = recent.busy.usual();
      return ms === null ? null : showMs(ms, recent.busy.worst() ?? ms);
    },
    parts() {
      const own = recent.proxyBusy.usual();
      return `to proxy ${oneWay(toProxy())} · proxy to server ${oneWay(toServer())}`
        + (own === null ? '' : ` · proxy busy ${showMs(own, recent.proxyBusy.worst() ?? own)}`);
    },
  };
}
