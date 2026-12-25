import { describe, expect, it } from 'vitest';
// @ts-expect-error plain script without types
import { browserPage } from '../../scripts/tv-lan-serving.mjs';
// @ts-expect-error plain script without types
import { pageOrigins } from '../../scripts/tv-servers.mjs';

describe('the plain address in a browser (npm run play)', () => {
  it('opens the game with this computer’s proxy, on Canary when there is one', () => {
    expect(browserPage('/', 'localhost:8180', {})).toBe('/jamera.html?proxy=ws%3A%2F%2Flocalhost%3A8090');
    expect(browserPage('/?x=1', '192.0.2.5:8180', { WS_PORT: '9000', OT2_HOST: '127.0.0.1' }))
      .toBe('/jamera.html?proxy=ws%3A%2F%2F192.0.2.5%3A9000&server=second');
  });
  it('leaves every other path alone', () => {
    expect(browserPage('/jamera.html?tv=1', 'localhost:8180', {})).toBeNull();
    expect(browserPage('/assets/860/manifest.json', 'localhost:8180', {})).toBeNull();
  });
  it('the proxy lets the TV and this computer in, once each', () => {
    expect(pageOrigins({ HOST_IP: '192.0.2.5' })).toEqual(['http://192.0.2.5:8180', 'http://localhost:8180', 'http://127.0.0.1:8180']);
    expect(pageOrigins({ HOST_IP: '127.0.0.1', TV_PORT: '81' })).toEqual(['http://127.0.0.1:81', 'http://localhost:81']);
    expect(pageOrigins({ HOST_IP: '127.0.0.1', TV_PORT: '80' })).toEqual(['http://127.0.0.1', 'http://localhost']);
  });
});
