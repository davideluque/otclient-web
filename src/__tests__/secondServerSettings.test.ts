import { expect, it } from 'vitest';
// @ts-expect-error plain JavaScript
import { secondProxyEnv, secondServer, secondServerForPage } from '../../scripts/second-server.mjs';

const canary = { name: 'Canary', profile: '860-canary', host: '127.0.0.1', loginPort: '7571', gamePort: '7575', proxyPort: '8095', first: true };

it('needs only the address of the second server', () => {
  expect(secondServer({})).toBeNull();
  expect(secondServer({ OT2_HOST: '' })).toBeNull();
  expect(secondServer({ OT2_HOST: '127.0.0.1' })).toEqual(canary);
});

it('tells the page its name, profile and port, never the address of the game server', () => {
  expect(secondServerForPage({ OT2_HOST: '192.0.2.9' })).toBe('Canary|860-canary|8095|first');
  expect(secondServerForPage({ OT2_HOST: '192.0.2.9', OT2_FIRST: '0' })).toBe('Canary|860-canary|8095');
  expect(secondServerForPage({})).toBe('');
});

it('gives its proxy the second server and keeps the other settings', () => {
  expect(secondProxyEnv({ OT_HOST: 'first', WS_PORT: '8090', WS_ALLOWED_ORIGINS: 'http://192.0.2.7:8180' }, canary)).toEqual({
    OT_HOST: '127.0.0.1', OT_LOGIN_PORT: '7571', OT_GAME_PORT: '7575', WS_PORT: '8095', WS_ALLOWED_ORIGINS: 'http://192.0.2.7:8180',
  });
});

it('refuses settings that cannot work', () => {
  expect(() => secondServer({ OT2_HOST: 'x', WS2_PORT: '8090' })).toThrow('WS2_PORT');
  expect(() => secondServer({ OT2_HOST: 'x', OT2_GAME_PORT: 'game' })).toThrow('OT2_GAME_PORT');
  expect(() => secondServer({ OT2_HOST: 'x', OT2_NAME: 'a|b' })).toThrow('OT2_NAME');
});
