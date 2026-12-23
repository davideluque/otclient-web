import { debugConsole } from '../debugConsole';

const ALLOWED_PROXY_PROTOCOLS = new Set(['ws:', 'wss:']);

/**
 * Default WebSocket bridge URL when no `?proxy=` override is given.
 *
 * Dev builds talk to a bridge on :8090 of the page's own host — localhost on
 * your machine, or the LAN IP when a phone loads the Vite `--host` server, so
 * LAN testing needs no `?proxy=` override. Production defaults to the SAME
 * ORIGIN as the page (wss:// on an https page) so no deployment host is ever
 * baked into the shipped bundle — the reverse proxy in front of the page
 * forwards `/login` and `/game` on the same host. `isDev` is a parameter (not
 * read inline) so the behaviour is unit-testable.
 */
export function defaultProxyUrl(
  pageLocation: Pick<Location, 'protocol' | 'host' | 'hostname'> = window.location,
  isDev: boolean = import.meta.env.DEV,
): string {
  if (isDev) return `ws://${urlHost(pageLocation.hostname)}:8090`;
  const scheme = pageLocation.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${scheme}//${pageLocation.host}`;
}

/** URL.host requires IPv6 literals to retain their square brackets. */
function urlHost(hostname: string): string {
  if (hostname.startsWith('[') && hostname.endsWith(']')) return hostname;
  return hostname.includes(':') ? `[${hostname}]` : hostname;
}

/**
 * Query-string proxy overrides are useful for local/manual testing, but a
 * remote override would silently send account passwords through an
 * attacker-controlled WebSocket bridge. Only trust loopback proxies or a
 * proxy hosted on the same hostname as the page itself.
 */
export function resolveProxyOverride(
  raw: string | null,
  pageLocation: Pick<Location, 'hostname'> = window.location,
): string | undefined {
  if (raw === null || raw.trim() === '') return undefined;

  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    warnRejected(raw, 'not a valid URL');
    return undefined;
  }

  if (!ALLOWED_PROXY_PROTOCOLS.has(url.protocol)) {
    warnRejected(raw, 'only ws:// and wss:// proxies are allowed');
    return undefined;
  }
  if (isLoopbackHost(url.hostname) || isSamePageHost(url.hostname, pageLocation.hostname)) {
    return url.href.replace(/\/$/, '');
  }
  warnRejected(raw, 'host must be loopback or match the page hostname');
  return undefined;
}

// Loud fallback: a dev with a typo'd ?proxy= should learn why they're
// suddenly talking to the default proxy instead of their own.
function warnRejected(raw: string, reason: string): void {
  debugConsole?.warn(`Ignoring ?proxy=${raw} (${reason}); using the default proxy.`);
}

function isSamePageHost(proxyHost: string, pageHost: string): boolean {
  return pageHost !== '' && proxyHost.toLowerCase() === pageHost.toLowerCase();
}

function isLoopbackHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  if (host === 'localhost' || host === '[::1]' || host === '::1') return true;
  const octets = host.split('.');
  if (octets.length !== 4) return false;
  const [first, ...rest] = octets;
  return first === '127' && rest.every((part) => /^\d+$/.test(part) && Number(part) >= 0 && Number(part) <= 255);
}

export type ServerName = 'live' | 'local';

/** Which server this page talks to, and whether the player may change it. */
export interface ServerChoice {
  /** WebSocket bridge of the selected server. */
  readonly url: string;
  readonly selected: ServerName;
  /** Offer the "Server: Live / Local" button on the login screen. */
  readonly canSwitch: boolean;
}

export interface ServerSources {
  /** location.search */
  search: string;
  location: Pick<Location, 'protocol' | 'host' | 'hostname'>;
  isDev: boolean;
  /** VITE_LIVE_SERVER / VITE_LOCAL_SERVER: the only places another host may come from. */
  liveServer?: string;
  localServer?: string;
  /** The device's remembered choice; null when storage is unavailable. */
  storage: Pick<Storage, 'getItem' | 'setItem'> | null;
}

const SERVER_KEY = 'jamera.server';
const LOCAL_BRIDGE = 'ws://localhost:8090';

/**
 * Pick the server: a valid `?proxy=`, else `?server=`, else the choice
 * remembered on this device, else live when there is one.
 *
 * Live is VITE_LIVE_SERVER, or in a production build the page's own origin.
 * `?server=` only names one of the configured addresses, so a link can never
 * send a password to another host.
 *
 * Players on a deployed page have no use for a local server, so production
 * shows the switch only on a device that has opened `?server=local` once
 * (the remembered choice doubles as that mark).
 */
export function resolveServer(sources: ServerSources): ServerChoice {
  const { location, isDev } = sources;
  const params = new URLSearchParams(sources.search);
  const fallback = defaultProxyUrl(location, isDev);
  const live = configuredServer(sources.liveServer) ?? (isDev ? undefined : fallback);
  const local = configuredServer(sources.localServer) ?? (isDev ? fallback : LOCAL_BRIDGE);

  const override = resolveProxyOverride(params.get('proxy'), location);
  if (override !== undefined) {
    // Development conveniences (auto-login) must stay off however live was reached.
    return { url: override, selected: live !== undefined && sameHost(override, live) ? 'live' : 'local', canSwitch: false };
  }
  if (live === undefined) return { url: local, selected: 'local', canSwitch: false };

  const asked = serverName(params.get('server'));
  const remembered = readServer(sources.storage);
  const canSwitch = isDev || asked === 'local' || remembered !== null;
  const selected = asked ?? remembered ?? 'live';
  if (asked && canSwitch) {
    try { sources.storage?.setItem(SERVER_KEY, asked); } catch { /* The address bar still carries the choice. */ }
  }
  return { url: selected === 'live' ? live : local, selected, canSwitch };
}

/** The page address that selects the other server. Reloading there re-reads everything that depends on it. */
export function switchedServerUrl(href: string, current: ServerName): string {
  const url = new URL(href);
  url.searchParams.set('server', current === 'live' ? 'local' : 'live');
  return url.href;
}

/** An address from the build's environment. Mistakes are reported and ignored. */
function configuredServer(raw: string | undefined): string | undefined {
  const text = raw?.trim();
  if (!text) return undefined;
  try {
    const url = new URL(text);
    if (ALLOWED_PROXY_PROTOCOLS.has(url.protocol) && !url.username && !url.password && !url.search && !url.hash) {
      return url.href.replace(/\/$/, '');
    }
  } catch { /* Reported below. */ }
  debugConsole?.warn('Ignoring a VITE_LIVE_SERVER or VITE_LOCAL_SERVER that is not a plain ws:// or wss:// address.');
  return undefined;
}

function serverName(raw: string | null): ServerName | null {
  return raw === 'live' || raw === 'local' ? raw : null;
}

function readServer(storage: ServerSources['storage']): ServerName | null {
  try { return serverName(storage?.getItem(SERVER_KEY) ?? null); } catch { return null; }
}

function sameHost(a: string, b: string): boolean {
  return new URL(a).host === new URL(b).host;
}
