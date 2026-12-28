import type { ServerName } from './jamera/proxyUrl';
import type { CharacterInfo } from './net/common/types';

export function hotkeyOwnerId(server: ServerName | 'second', profile: string, character: Pick<CharacterInfo, 'worldName' | 'name'>): string {
  return server + ':' + [profile, character.worldName, character.name].join('/');
}
