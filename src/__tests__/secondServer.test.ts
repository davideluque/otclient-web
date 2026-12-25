// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { serverOptions, serverPageUrl, versionName } from '../lib/jamera/serverChoice';
import { forgetLogin, loadLogin, saveLogin } from '../lib/jamera/loginMemory';
import { parseSecondServer, secondServerChosen, secondServerUrl } from '../lib/secondServer';

const canary = { name: 'Canary', profile: '860-canary', proxyPort: 8095, first: false };
afterEach(() => { vi.unstubAllEnvs(); vi.resetModules(); localStorage.clear(); window.history.replaceState(null, '', '/'); });

describe('the second server of a page', () => {
  it('is read from the build and refused when it is not complete', () => {
    expect(parseSecondServer(' Canary | 860-canary | 8095 ')).toEqual(canary);
    expect(parseSecondServer('Canary|860-canary|8095|first')).toEqual({ ...canary, first: true });
    for (const bad of [undefined, '', 'Canary', 'Canary|860-canary', 'Canary|999|8095', 'Canary|860-canary|0', '|860-canary|8095']) {
      expect(parseSecondServer(bad)).toBeNull();
    }
  });

  it('is always on the host of the page', () => {
    expect(secondServerUrl(canary, { protocol: 'http:', hostname: '192.0.2.7' })).toBe('ws://192.0.2.7:8095');
    expect(secondServerUrl(canary, { protocol: 'https:', hostname: '2001:db8::1' })).toBe('wss://[2001:db8::1]:8095');
  });

  it('is chosen by the address, and the device remembers it until another one is chosen', () => {
    const chosen = (search: string) => secondServerChosen(search, localStorage);
    expect(chosen('')).toBe(false);
    expect(chosen('?server=second')).toBe(true);
    expect(chosen('?tv=1&proxy=ws://192.0.2.7:8090')).toBe(true); // The TV app always names the first one.
    expect(chosen('?server=first')).toBe(false);
    expect(chosen('')).toBe(false);
    expect(secondServerChosen('?server=second', null)).toBe(true);
  });

  it('can be the one a new device opens', () => {
    const chosen = (search: string) => secondServerChosen(search, localStorage, true);
    expect(chosen('')).toBe(true);
    expect(chosen('?server=first')).toBe(false);
    expect(chosen('')).toBe(false);
    expect(secondServerChosen('', null, true)).toBe(true);
  });

  it('brings its own profile', async () => {
    vi.stubEnv('VITE_CLIENT_VERSION', '860');
    vi.stubEnv('VITE_SECOND_SERVER', 'Canary|860-canary|8095');
    const profile = async (search: string) => {
      window.history.replaceState(null, '', '/' + search);
      vi.resetModules();
      const { ownProfileVersion, resolveClientVersion } = await import('../lib/clientVersion');
      return [resolveClientVersion().profileVersion, ownProfileVersion()];
    };
    expect(await profile('?server=second')).toEqual(['860-canary', '860']);
    expect(await profile('?server=first')).toEqual(['860', '860']);
  });

  it('keeps its own saved login', () => {
    saveLogin({ account: 'one', password: 'a' });
    saveLogin({ account: 'two', password: 'b' }, 'Canary');
    expect([loadLogin()?.account, loadLogin('Canary')?.password]).toEqual(['one', 'b']);
    forgetLogin('Canary');
    expect([loadLogin()?.account, loadLogin('Canary')]).toEqual(['one', null]);
  });
});

describe('the server button', () => {
  const own = (selected: 'live' | 'local', canSwitch: boolean) => ({ url: 'ws://x', selected, canSwitch });
  const labels = (...args: Parameters<typeof serverOptions>) => serverOptions(...args).map(option => option.label);

  it('goes through every server, starting with the current one', () => {
    expect(labels(own('local', false), '8.60', null)).toEqual(['8.60']);
    expect(labels(own('local', false), '8.60', { name: 'Canary', chosen: false })).toEqual(['8.60', 'Canary']);
    expect(labels(own('local', false), '8.60', { name: 'Canary', chosen: true })).toEqual(['Canary', '8.60']);
    expect(labels(own('live', true), '8.60', null)).toEqual(['Live', 'Local']);
    expect(labels(own('local', true), '8.60', { name: 'Canary', chosen: false })).toEqual(['Local', 'Canary', 'Live']);
  });

  it('selects one by its address and keeps the rest of the address', () => {
    expect(serverPageUrl('http://localhost:5173/jamera.html?gamepad=1&version=860&server=second', 'first'))
      .toBe('http://localhost:5173/jamera.html?gamepad=1&server=first');
  });

  it('names a server by its version', () => {
    expect([860, 760, 761].map(versionName)).toEqual(['8.60', '7.60', '7.61']);
  });
});
