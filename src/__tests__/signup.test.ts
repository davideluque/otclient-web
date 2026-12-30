// @vitest-environment happy-dom
// #972: a friend makes an account and the first character on the login page.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mountLoginScreen } from '../lib/jamera/loginScreen';
import { defaultProxyUrl, onPageHost } from '../lib/jamera/proxyUrl';
import { rememberPlayed } from '../lib/jamera/loginMemory';
import { GameClient } from '../lib/net/common/GameClient';

const RULES = { open: true, password_min: 10, password_max: 29 };
let mounted: ReturnType<typeof mountLoginScreen> | undefined, root: HTMLElement;
const login = vi.fn(async () => {});
const asked = vi.fn<(body: unknown) => [number, unknown] | null>();
beforeEach(() => {
  root = document.body.appendChild(document.createElement('div'));
  vi.spyOn(GameClient.prototype, 'login').mockImplementation(login);
  login.mockClear();
  asked.mockReset();
});
afterEach(() => { mounted?.unmount(); mounted = undefined; root.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const settle = () => new Promise(done => setTimeout(done));
const answer = (status: number, body: unknown) => ({ status, json: async () => { if (body === 'page') throw new SyntaxError('<!DOCTYPE'); return body; } });
async function open(rules: [number, unknown] = [200, RULES], profileVersion = '860-canary', server?: { label: string; change: () => void }) {
  vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit) => {
    if (init.method !== 'POST') return answer(...rules);
    const got = asked(JSON.parse(String(init.body)));
    if (!got) throw new TypeError('network');
    return answer(...got);
  }));
  mounted = mountLoginScreen(root, { signupUrl: '/signup', profileVersion, server });
  await settle();
}
const at = <T extends HTMLElement>(selector: string) => root.querySelector<T>(selector)!;
const offer = () => at('[data-role=to-signup]');
const form = () => at<HTMLFormElement>('.login-signup');
const say = () => form().querySelector('.error')?.textContent ?? '';
function fill(values: Record<string, string> = {}) {
  for (const [name, value] of Object.entries({ account: 'ben', password: 'a long password', again: 'a long password', character: 'Ben Friend', ...values })) {
    at<HTMLInputElement>('#signup-' + name).value = value;
  }
}
async function send() { form().dispatchEvent(new Event('submit', { cancelable: true })); await settle(); }

describe('making an account', () => {
  it('offers a full button until a character is known on this server', async () => {
    const { host, pathname } = new URL(defaultProxyUrl());
    const played = { name: 'Trinity', world: 'World' };
    try {
      rememberPlayed({ ...played, server: 'other.example/' });
      await open();
      expect(offer().className).toBe('gp-button');
      mounted!.unmount();
      rememberPlayed({ ...played, server: host + pathname });
      await open();
      expect(offer().className).toBe('login-row');
    } finally { localStorage.removeItem('otclient.characters'); }
  });

  it.each([['switched off', [200, { open: false }]], ['no service', [404, {}]], ['a page instead of an answer', [200, 'page']]] as [string, [number, unknown]][])(
    'offers nothing: %s', async (_, rules) => {
      await open(rules);
      expect(offer().hidden).toBe(true);
      expect(form()).toBeNull();
    });
  it('offers nothing where accounts are numbers', async () => {
    await open([200, RULES], '760');
    expect(offer().hidden).toBe(true);
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each([['wss://game.example', true], ['ws://game.example:8090', true], ['wss://other.example', false], ['ws://localhost:8090', false]])(
    'belongs to the page\'s own server: %s %s', (url, own) => {
      expect(onPageHost(url, { hostname: 'game.example' })).toBe(own);
    });

  it('makes it and logs in with it', async () => {
    await open();
    expect(form().hidden).toBe(true);
    offer().click();
    expect([at('form').hidden, form().hidden, offer().hidden]).toEqual([true, false, true]);
    fill({ account: ' Ben ' });
    at<HTMLButtonElement>('.login-sex button:last-child').click();
    asked.mockReturnValue([201, { ok: true, account: 'ben', character: 'Ben Friend' }]);
    await send();
    expect(asked).toHaveBeenCalledExactlyOnceWith({ account: 'Ben', password: 'a long password', character: 'Ben Friend', sex: 'female' });
    expect(login).toHaveBeenCalledExactlyOnceWith('ben', 'a long password');
    expect(at<HTMLInputElement>('#signup-password').value).toBe('');
    // The password goes to this page's server and nowhere else.
    expect(fetch).toHaveBeenLastCalledWith('/signup', expect.objectContaining({ mode: 'same-origin', redirect: 'error' }));
  });

  it.each([
    [['First character', 'Ben Friend'], 'Ben Friend'],
    [['Somebody else'], undefined],
    [['Ben Friend', 'Ben Friend'], undefined],
  ])('enters with the new character and no other: %j', async (names, entered) => {
    const select = vi.spyOn(GameClient.prototype, 'selectCharacter').mockResolvedValue();
    await open();
    offer().click();
    fill();
    asked.mockReturnValue([201, { ok: true, account: 'ben', character: 'Ben Friend' }]);
    await send();
    const client = vi.mocked(GameClient.prototype.login).mock.contexts[0] as GameClient;
    client['events'].onCharacterList?.(names.map((name, i) => ({ name, worldName: 'World ' + i, worldIp: '127.0.0.1', worldPort: 7172 })), 0, '');
    await settle();
    expect(select.mock.calls.map(([character]) => character.name)).toEqual(entered ? [entered] : []);
  });

  it.each([
    ['account', { account: ' ' }, 'Choose an account name.'],
    ['password', { password: 'short', again: 'short' }, 'at least 10 characters'],
    ['password', { password: 'x'.repeat(30), again: 'x'.repeat(30) }, '29 characters at most'],
    ['again', { again: 'another password' }, 'not the same'],
    ['character', { character: '' }, 'Choose a name for your character.'],
  ])('says beside the field what is missing: %s %j', async (name, values, text) => {
    await open();
    offer().click();
    fill(values);
    await send();
    expect(say()).toContain(text);
    expect(at('#signup-' + name).nextElementSibling?.className).toBe('error');
    expect(at('#signup-' + name).getAttribute('aria-invalid')).toBe('true');
    expect(asked).not.toHaveBeenCalled();
  });

  it('says it only as long as it is wrong', async () => {
    await open();
    offer().click();
    fill({ password: 'short', again: 'short' });
    await send();
    const write = (name: string, value: string) => { fill({ password: at<HTMLInputElement>('#signup-password').value, again: 'short', [name]: value }); at('#signup-' + name).dispatchEvent(new Event('input', { bubbles: true })); };
    write('password', 'nearly 10');
    expect(say()).toContain('at least 10 characters');
    expect(at('.login-signup .login-note').hidden).toBe(true); // Not the same twice.
    write('password', 'long enough');
    expect(say()).toBe('');
    expect(at('.login-signup .login-note').hidden).toBe(false);
    expect(at('#signup-password').hasAttribute('aria-invalid')).toBe(false);
    await send();
    expect(say()).toContain('not the same');
    write('account', '');
    expect(say()).toContain('not the same');
    write('again', 'long enough');
    expect(say()).toBe('');
  });

  it.each([
    [[409, { ok: false, error: 'character_taken', field: 'character', message: 'This name is taken.' }], 'This name is taken.', 'signup-character'],
    [[403, { ok: false, error: 'full', message: 'No more accounts can be made now.' }], 'No more accounts can be made now.', ''],
    [[403, { ok: false, error: 'closed', message: 'Making accounts is switched off.' }], 'Making accounts is switched off.', ''],
    [[429, { ok: false, error: 'too_many_tries', retry_after: 130 }], 'Try again in 3 minutes.', ''],
    [[502, 'page'], 'try to log in', ''],
    [null, 'try to log in', ''],
  ] as [[number, unknown] | null, string, string][])('explains the refusal %j and keeps what was typed', async (reply, text, field) => {
    await open();
    offer().click();
    fill();
    asked.mockReturnValue(reply);
    await send();
    expect(say()).toContain(text);
    expect(form().querySelector('.error')!.previousElementSibling!.id).toBe(field);
    expect(at<HTMLInputElement>('#signup-password').value).toBe('a long password');
    expect(login).not.toHaveBeenCalled();
    // Typing on does not take away what only the server can judge.
    at('#signup-character').dispatchEvent(new Event('input', { bubbles: true }));
    expect(say()).toContain(text);
    // The next try starts without the old words.
    asked.mockReturnValue([201, { ok: true, account: 'ben' }]);
    await send();
    expect(login).toHaveBeenCalledOnce();
  });

  it('goes back to the login with Back, but not while the account is being made', async () => {
    await open();
    offer().click();
    fill();
    let done = (): void => {};
    vi.stubGlobal('fetch', vi.fn(() => new Promise(resolve => { done = () => resolve(answer(409, { ok: false, field: 'account', message: 'Taken.' })); })));
    await send();
    await send();
    expect(fetch).toHaveBeenCalledOnce();
    mounted!.back();
    expect(form().hidden).toBe(false);
    done();
    await settle();
    expect(say()).toBe('Taken.');
    at('[data-role=back]').click();
    expect([at('form').hidden, form().hidden, offer().hidden]).toEqual([false, true, false]);
    // Whoever opens the form next finds no password in it.
    expect(['password', 'again', 'account'].map(name => at<HTMLInputElement>('#signup-' + name).value)).toEqual(['', '', 'ben']);
  });

  it('leads to the choice when the server does not take it, and forgets that afterwards', async () => {
    await open();
    offer().click();
    fill();
    asked.mockReturnValue([422, { ok: false, error: 'sex_invalid', field: 'sex', message: 'Please choose.' }]);
    await send();
    expect(document.activeElement).toBe(at('.login-sex button'));
    expect(at('.login-sex').getAttribute('aria-invalid')).toBe('true');
    asked.mockReturnValue([409, { ok: false, field: 'account', message: 'Taken.' }]);
    await send();
    expect(at('.login-sex').hasAttribute('aria-invalid')).toBe(false);
  });

  it('offers no other server while an account is being made', async () => {
    await open([200, RULES], '860-canary', { label: 'Live', change: () => {} });
    const server = () => at<HTMLElement>('[data-role=server]').hidden;
    expect(server()).toBe(false);
    offer().click();
    expect(server()).toBe(true);
    at('[data-role=back]').click();
    expect(server()).toBe(false);
  });
});
