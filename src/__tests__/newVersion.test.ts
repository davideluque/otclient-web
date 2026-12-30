// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { mountLoginScreen } from '../lib/jamera/loginScreen';
import { checkNewVersion } from '../lib/jamera/newVersion';

const page = '20261229-123456789abc', next = '20261230-abcdef123456';
const reload = vi.fn();
const answer = (stamp: string, ok = true) => ({ ok, text: async () => stamp });
const request = vi.fn<(url: string, init: RequestInit) => Promise<ReturnType<typeof answer>>>();
let mounted: ReturnType<typeof mountLoginScreen> | undefined;
const settle = () => vi.advanceTimersByTimeAsync(0);
function back() {
  window.dispatchEvent(new Event('pagehide'));
  window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true }));
}
const check = () => checkNewVersion(page, () => true);

beforeEach(() => {
  vi.useFakeTimers();
  sessionStorage.clear();
  reload.mockClear();
  request.mockReset().mockResolvedValue(answer(next));
  vi.stubGlobal('fetch', request);
  vi.stubGlobal('location', { href: 'https://game.example/', reload });
});
afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function open() {
  mounted = mountLoginScreen(document.body, { proxyUrl: 'wss://game.example', buildStamp: page });
  return mounted.client;
}

it('skips an empty stamp and leaves the same build alone', async () => {
  await checkNewVersion('', () => true);
  expect(request).not.toHaveBeenCalled();
  request.mockResolvedValueOnce(answer(page + '\n'));
  open();
  await settle();
  expect(request).toHaveBeenCalledExactlyOnceWith('/version.txt', expect.objectContaining({ cache: 'no-store' }));
  expect(reload).not.toHaveBeenCalled();
});

it('reloads at login just once per build in the tab, even if the old page comes back', async () => {
  open();
  await settle();
  expect(reload).toHaveBeenCalledOnce();
  mounted!.unmount();
  open();
  await settle();
  expect(reload).toHaveBeenCalledOnce();
  request.mockResolvedValueOnce(answer('20261231'));
  back();
  await settle();
  expect(reload).toHaveBeenCalledTimes(2);
  await check();
  expect(reload).toHaveBeenCalledTimes(2);
});

it.each(['logging_in', 'character_list', 'entering_game', 'queued', 'in_game'] as const)(
  'ignores a late answer during %s', async state => {
    const client = open();
    client['setState'](state);
    await settle();
    expect(reload).not.toHaveBeenCalled();
    if (state === 'in_game') {
      client['setState']('disconnected');
      await settle();
      expect(reload).toHaveBeenCalledOnce();
    }
  });

it('waits while a field has focus and checks again on return', async () => {
  open();
  const field = document.querySelector<HTMLInputElement>('#login-account')!;
  field.focus();
  await settle();
  expect(reload).not.toHaveBeenCalled();
  field.blur();
  back();
  await settle();
  expect(reload).toHaveBeenCalledOnce();
});

it.each(['login-account', 'login-password', 'signup-character'])('protects edits to %s even after clearing and leaving it', async id => {
  request.mockResolvedValueOnce(answer(page));
  vi.stubGlobal('fetch', (url: string, init: RequestInit) => url === '/signup'
    ? Promise.resolve({ status: 200, json: async () => ({ open: true, password_min: 10, password_max: 29 }) })
    : request(url, init));
  mounted = mountLoginScreen(document.body, { proxyUrl: 'wss://game.example', buildStamp: page,
    profileVersion: '860-canary', signupUrl: '/signup' });
  await settle();
  if (id === 'signup-character') {
    document.querySelector<HTMLButtonElement>('[data-role=to-signup]')!.click();
    back();
    await settle();
    expect(reload).not.toHaveBeenCalled();
  }
  const field = document.querySelector<HTMLInputElement>('#' + id)!;
  field.value = '123';
  field.dispatchEvent(new Event('input', { bubbles: true }));
  back();
  await settle();
  expect(reload).not.toHaveBeenCalled();
  field.value = '';
  mounted.back();
  back();
  await settle();
  expect(reload).not.toHaveBeenCalled();
});

it('ignores a failed request, a refusal and a broken body', async () => {
  request.mockRejectedValueOnce(Error('offline')).mockResolvedValueOnce(answer(next, false))
    .mockResolvedValueOnce({ ok: true, text: async () => { throw Error('interrupted'); } });
  await check();
  await check();
  await check();
  expect(reload).not.toHaveBeenCalled();
  expect(vi.getTimerCount()).toBe(0);
});

it.each(['<html>', '', '2026123', '20261230-abcdef', '20261230-ABCDEF123456'])('ignores an invalid stamp: %s', async text => {
  request.mockResolvedValueOnce(answer(text));
  await check();
  expect(reload).not.toHaveBeenCalled();
});

it('aborts a slow request and ignores a late answer', async () => {
  request.mockImplementationOnce(() => new Promise(resolve => setTimeout(() => resolve(answer(next)), 5100)));
  const pending = check();
  await vi.advanceTimersByTimeAsync(5000);
  expect(request.mock.calls[0][1].signal?.aborted).toBe(true);
  await vi.advanceTimersByTimeAsync(100);
  await pending;
  expect(reload).not.toHaveBeenCalled();
});

it('never reloads if the tab cannot remember it', async () => {
  vi.stubGlobal('sessionStorage', { getItem() { throw Error('blocked'); } });
  await check();
  vi.stubGlobal('sessionStorage', { getItem: () => null, setItem() { throw Error('full'); } });
  await check();
  vi.stubGlobal('sessionStorage', { getItem: () => null, setItem: vi.fn() });
  await check();
  expect(reload).not.toHaveBeenCalled();
});
