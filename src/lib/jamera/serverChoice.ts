import type { ServerChoice } from './proxyUrl';

export interface ServerOption {
  /** Shown on the login screen. */
  label: string;
  /** What `?server=` says to choose it. */
  key: string;
}

/**
 * The servers the login screen's button goes through, the current one first;
 * a single one when there is nothing to choose. `own` names the page's server
 * where it is not one of live and local.
 */
export function serverOptions(server: ServerChoice, own: string, second: { name: string; chosen: boolean } | null): ServerOption[] {
  const all: ServerOption[] = server.canSwitch
    ? [{ label: 'Live', key: 'live' }, { label: 'Local', key: 'local' }]
    : [{ label: own, key: 'first' }];
  if (second) all.push({ label: second.name, key: 'second' });
  const at = second?.chosen ? all.length - 1 : server.canSwitch && server.selected === 'local' ? 1 : 0;
  return [...all.slice(at), ...all.slice(0, at)];
}

/** The page address that selects a server. Reloading there re-reads everything that depends on it. */
export function serverPageUrl(href: string, key: string): string {
  const url = new URL(href);
  url.searchParams.set('server', key);
  // A development override belongs to the server it was opened with.
  url.searchParams.delete('version');
  return url.href;
}

/** 860 → "8.60", 761 → "7.61". */
export const versionName = (wireVersion: number): string => (wireVersion / 100).toFixed(2);
