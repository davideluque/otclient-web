/**
 * A page can offer a second game server next to its own, with another
 * protocol profile: VITE_SECOND_SERVER="Name|profile|port". Its bridge runs
 * on the page's own host, so neither a link nor this setting can send a
 * password anywhere else. The device remembers the choice; before one is made,
 * "|first" at the end opens the page on this server.
 */
import { debugConsole } from './debugConsole';
import { isKnownProfileVersion } from './net/profiles';

export interface SecondServer {
  readonly name: string;
  /** Key of net/profiles.ts. */
  readonly profile: string;
  readonly proxyPort: number;
  /** The page opens on it until the player chooses. */
  readonly first: boolean;
}

type Store = Pick<Storage, 'getItem' | 'setItem'>;
const KEY = 'otclient.secondServer';

export function parseSecondServer(raw: string | undefined): SecondServer | null {
  if (!raw?.trim()) return null;
  const [name, profile, port, first] = raw.split('|').map(part => part.trim());
  const proxyPort = Number(port);
  if (name && isKnownProfileVersion(profile) && Number.isInteger(proxyPort) && proxyPort > 0 && proxyPort < 65536) {
    return { name, profile, proxyPort, first: first === 'first' };
  }
  debugConsole?.warn('Ignoring a VITE_SECOND_SERVER that is not "Name|profile|port".');
  return null;
}

/** `?server=` decides and is remembered; without it, the choice made last on this device, or else `first`. */
export function secondServerChosen(search: string, storage: Store | null, first = false): boolean {
  const asked = new URLSearchParams(search).get('server');
  try {
    if (asked) storage?.setItem(KEY, asked === 'second' ? '1' : '0');
    else return (storage?.getItem(KEY) ?? (first ? '1' : '0')) === '1';
  } catch { /* The address bar still carries the choice. */ }
  return asked ? asked === 'second' : first;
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
  return secondServerChosen(window.location.search, storage, secondServer.first) ? secondServer : null;
}

/** The second server when this page plays on it. Decided once: another tab may change the remembered choice. */
export const chosenSecondServer: SecondServer | null = choose();
