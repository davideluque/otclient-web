import type { MetricName } from './metrics';
import { RecentValues, showMs } from './recentValues';

/** Collects what the measuring reports and puts it in words, for both readouts. */
export interface LagReadout {
  report(name: MetricName, ms: number): void;
  /** The whole way to the game server and back. "~" marks an estimate. */
  ping(): string;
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

  /** The exact measurement where there is one, else the estimate. */
  const part = (exact: RecentValues, rough: RecentValues): { ms: number; worst: number; about: string } | null => {
    for (const values of [exact, rough]) {
      const ms = values.usual();
      if (ms !== null) return { ms, worst: Math.max(ms, values.worst() ?? ms), about: values === rough ? '~' : '' };
    }
    return null;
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
      return (proxy.about || server.about) + showMs(Math.max(1, proxy.ms + server.ms), proxy.worst + server.worst);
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
