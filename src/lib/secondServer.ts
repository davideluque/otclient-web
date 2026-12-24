/**
 * A page can offer a second game server next to its own, with another
 * protocol profile: VITE_SECOND_SERVER="Name|profile|port". Its bridge runs
 * on the page's own host, so neither a link nor this setting can send a
 * password anywhere else. The device remembers the choice.
 */
import { debugConsole } from './debugConsole';
import { isKnownProfileVersion } from './net/profiles';

export interface SecondServer {
  readonly name: string;
  /** Key of net/profiles.ts. */
  readonly profile: string;
  readonly proxyPort: number;
}

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
const KEY = 'jamera.secondServer';

export function parseSecondServer(raw: string | undefined): SecondServer | null {
  if (!raw?.trim()) return null;
  const [name, profile, port] = raw.split('|').map(part => part.trim());
  const proxyPort = Number(port);
  if (name && isKnownProfileVersion(profile) && Number.isInteger(proxyPort) && proxyPort > 0 && proxyPort < 65536) {
    return { name, profile, proxyPort };
  }
  debugConsole?.warn('Ignoring a VITE_SECOND_SERVER that is not "Name|profile|port".');
  return null;
}

/** `?server=` decides and is remembered; without it, the choice made last on this device. */
export function secondServerChosen(search: string, storage: Store | null): boolean {
  const asked = new URLSearchParams(search).get('server');
  try {
    if (asked === 'second') storage?.setItem(KEY, '1');
    else if (asked) storage?.removeItem(KEY);
    else return storage?.getItem(KEY) === '1';
  } catch { /* The address bar still carries the choice. */ }
  return asked === 'second';
}

export function secondServerUrl(server: SecondServer, page: Pick<Location, 'protocol' | 'hostname'>): string {
  const host = page.hostname.includes(':') && !page.hostname.startsWith('[') ? `[${page.hostname}]` : page.hostname;
  return `${page.protocol === 'https:' ? 'wss' : 'ws'}://${host}:${server.proxyPort}`;
}

/** The second server when this build has one, chosen or not. */
export const secondServer = parseSecondServer(import.meta.env?.VITE_SECOND_SERVER as string | undefined);

function choose(): SecondServer | null {
  if (!secondServer || typeof window === 'undefined') return null;
  let storage: Store | null = null;
  try { storage = window.localStorage; } catch { /* Blocked: only the address can choose. */ }
  return secondServerChosen(window.location.search, storage) ? secondServer : null;
}

/** The second server when this page plays on it. Decided once: another tab may change the remembered choice. */
export const chosenSecondServer: SecondServer | null = choose();
