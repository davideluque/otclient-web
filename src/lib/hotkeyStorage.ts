import type { ServerName } from './jamera/proxyUrl';
import type { CharacterInfo } from './net/common/types';

export function hotkeyOwnerId(server: ServerName | 'second', profile: string, character: Pick<CharacterInfo, 'worldName' | 'name'>): string {
  return server + ':' + [profile, character.worldName, character.name].join('/');
}

/** Before the server switch had its own settings, the key started with the profile. */
export function readHotkeySetting(base: string, id: string): string | null {
  const saved = localStorage.getItem(base + ':' + id);
  const separator = id.indexOf(':');
  if (saved || separator < 0) return saved;
  return localStorage.getItem(base + ':' + id.slice(separator + 1));
}
