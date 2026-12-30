// @vitest-environment happy-dom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { mountLoginScreen, parseLoginAccount } from '../lib/jamera/loginScreen';
import { GameClient } from '../lib/net/common/GameClient';
import type { Channel } from '../lib/chat/ChatManager';
import { describeClose, type ConnectionFailure } from '../lib/net/common/reconnect';
import { GAME_NAME } from '../lib/gameName';
import { draftsFor, forgetSent } from '../lib/chat/drafts';

describe('parseLoginAccount', () => {
  it('accepts positive U32 account numbers', () => {
    expect(parseLoginAccount('1')).toEqual({ ok: true, account: '1' });
    expect(parseLoginAccount('4294967295')).toEqual({ ok: true, account: '4294967295' });
  });

  it('rejects values that cannot round-trip through the login packet account field', () => {
    for (const raw of ['0', '-1', '1.5', '4294967296', 'not a number']) {
      const parsed = parseLoginAccount(raw);
      expect(parsed.ok).toBe(false);
      if (!parsed.ok) expect(parsed.message).toContain('4294967295');
    }
  });
});

describe('parseLoginAccount for name-kind accounts', () => {
  it('accepts letters and trims', () => {
    expect(parseLoginAccount(' Gurz ', 'name')).toEqual({ ok: true, account: 'Gurz' });
    expect(parseLoginAccount('some_account-1', 'name')).toEqual({ ok: true, account: 'some_account-1' });
  });

  it('rejects empty, control and overlong names', () => {
    for (const raw of ['', '   ', 'a\nb', 'x'.repeat(33), 'bad/name']) {
      expect(parseLoginAccount(raw, 'name').ok).toBe(false);
    }
  });

  it('still rejects letters for number-kind accounts', () => {
    expect(parseLoginAccount('Gurz').ok).toBe(false);
  });
});

/**
 * These tests exercise the login screen as a black box — they don't open
 * real WebSockets; the GameClient sits idle in `disconnected` state until
 * the user clicks Log in, at which point `Connection.connect` reaches for
 * a real `WebSocket` and fails fast inside happy-dom. We assert against
 * the rendered DOM only.
 */
describe('mountLoginScreen', () => {
  let root: HTMLElement;
  let mounted: ReturnType<typeof mountLoginScreen>;

  beforeEach(() => {
    root = document.createElement('div');
    document.body.appendChild(root);
    mounted = mountLoginScreen(root);
  });

  afterEach(() => {
    mounted.unmount();
    root.remove();
  });

  it('renders an account + password form and nothing to report', () => {
    expect(root.querySelector('input[name="account"]')).toBeTruthy();
    expect(root.querySelector('input[name="password"]')).toBeTruthy();
    expect(root.querySelector('button[type="submit"]')).toBeTruthy();
    const status = root.querySelector('[data-role="status"]');
    expect(status?.textContent).toBe('');
  });

  it('has a neutral heading and no server button unless one is offered', () => {
    expect(root.querySelector('h1')?.textContent).toBe(GAME_NAME);
    expect(root.querySelector<HTMLButtonElement>('[data-role="server"]')!.hidden).toBe(true);
    // @ts-expect-error reaching into private events
    mounted.client.events.onStateChange?.('disconnected');
    expect(root.querySelector<HTMLButtonElement>('[data-role="server"]')!.hidden).toBe(true);
  });

  it('offers the server button where the player chooses, not while the page is busy', () => {
    const other = document.createElement('div');
    const change = vi.fn();
    const screen = mountLoginScreen(other, { server: { label: 'Live', change } });
    const button = other.querySelector<HTMLButtonElement>('[data-role="server"]')!;
    expect(button.textContent).toBe('Server: Live');
    const corner = other.querySelector<HTMLElement>('[data-role="corner"]')!;
    expect([button.hidden, corner.hidden]).toEqual([false, false]);
    for (const [state, hidden] of [['logging_in', true], ['character_list', false], ['queued', true], ['entering_game', true], ['disconnected', false]] as const) {
      // @ts-expect-error reaching into private events
      screen.client.events.onStateChange?.(state);
      expect(corner.hidden).toBe(hidden);
    }
    button.click();
    expect(change).toHaveBeenCalledOnce();
    screen.unmount();
  });

  it('brings the character back into the game after a death, wherever the way to the characters is', async () => {
    const { client } = mounted, events = (client as unknown as { events: { onStateChange(state: string): void; onCharacterList(list: object[], days: number): void } }).events;
    let state = 'disconnected';
    const go = (next: string) => { state = next; events.onStateChange(next); };
    vi.spyOn(client, 'getState').mockImplementation(() => state as ReturnType<typeof client.getState>);
    vi.spyOn(client, 'login').mockImplementation(async () => { go('logging_in'); });
    vi.spyOn(client, 'disconnect').mockImplementation(() => { if (state !== 'disconnected') go('disconnected'); });
    const enter = vi.spyOn(client, 'selectCharacter').mockImplementation(async () => {});
    const list = () => { go('character_list'); events.onCharacterList(['Ann', 'Bob'].map(name => ({ name, worldName: 'World', worldIp: '127.0.0.1', worldPort: 7172 })), 0); };
    root.querySelector<HTMLInputElement>('input[name="account"]')!.value = '1';
    root.querySelector<HTMLInputElement>('input[name="password"]')!.value = 'mock';
    const entered = async () => { await new Promise(done => setTimeout(done)); return enter.mock.calls.splice(0).map(([c]) => c.name); };

    go('in_game'); // The server has not closed the game yet.
    mounted.playAgain({ name: 'Bob' });
    list();
    expect(await entered()).toEqual(['Bob']);

    go('in_game');
    go('disconnected'); // The server closed it, and the characters are asked for.
    await entered();
    mounted.playAgain({ name: 'Bob' });
    list();
    expect(await entered()).toEqual(['Bob']);

    go('in_game');
    go('disconnected');
    await entered();
    list(); // They are there already.
    expect(await entered()).toEqual([]);
    mounted.playAgain({ name: 'Bob' });
    expect(await entered()).toEqual(['Bob']);

    go('in_game'); // And without it nobody is chosen.
    go('disconnected');
    await entered();
    list();
    expect(await entered()).toEqual([]);
    vi.restoreAllMocks();
  });

  it('returns a GameClient and disconnects it on unmount', () => {
    expect(mounted.client.getState()).toBe('disconnected');
  });

  it('shows a validation error when the account input is non-positive', async () => {
    const account = root.querySelector('input[name="account"]') as HTMLInputElement;
    const password = root.querySelector('input[name="password"]') as HTMLInputElement;
    const form = root.querySelector('form') as HTMLFormElement;

    account.value = '0';
    password.value = 'hunter2';
    form.dispatchEvent(new Event('submit'));

    // Submit handler is async but the validation branch is synchronous.
    await Promise.resolve();
    const err = root.querySelector('[data-role="error"]');
    expect(err?.textContent).toMatch(/account/i);
    // Client should not have advanced past disconnected.
    expect(mounted.client.getState()).toBe('disconnected');
  });

  it('rejects fractional account numbers (would be U32-truncated on the wire)', async () => {
    const account = root.querySelector('input[name="account"]') as HTMLInputElement;
    const password = root.querySelector('input[name="password"]') as HTMLInputElement;
    const form = root.querySelector('form') as HTMLFormElement;

    account.value = '1.5';
    password.value = 'hunter2';
    form.dispatchEvent(new Event('submit'));

    await Promise.resolve();
    const err = root.querySelector('[data-role="error"]');
    expect(err?.textContent).toMatch(/integer/i);
    expect(mounted.client.getState()).toBe('disconnected');
  });

  it('rejects account numbers above the U32 range (would wrap on the wire)', async () => {
    const account = root.querySelector('input[name="account"]') as HTMLInputElement;
    const password = root.querySelector('input[name="password"]') as HTMLInputElement;
    const form = root.querySelector('form') as HTMLFormElement;

    // 2^32 — one past the U32 max. Without the upper-bound check this
    // would serialise to 0 on the wire and silently land the user on a
    // different account.
    account.value = '4294967296';
    password.value = 'hunter2';
    form.dispatchEvent(new Event('submit'));

    await Promise.resolve();
    const err = root.querySelector('[data-role="error"]');
    expect(err?.textContent).toMatch(/4294967295/);
    expect(mounted.client.getState()).toBe('disconnected');
  });

  it('disables the form once the client transitions out of disconnected', () => {
    const form = root.querySelector('form') as HTMLFormElement;
    const account = form.querySelector('input[name="account"]') as HTMLInputElement;
    const button = form.querySelector('button[type="submit"]') as HTMLButtonElement;

    expect(account.disabled).toBe(false);
    expect(button.disabled).toBe(false);

    // Drive the onStateChange callback directly — we can't open a real
    // WebSocket here. The handler is attached via the events object the
    // GameClient was constructed with.
    // @ts-expect-error reaching into private state for the test
    mounted.client.events.onStateChange?.('logging_in');
    expect(button.disabled).toBe(true);
    expect(account.disabled).toBe(true);
  });

  it('keeps the login form disabled in character_list so a second submit cannot open a duplicate socket', () => {
    const form = root.querySelector('form') as HTMLFormElement;
    const account = form.querySelector('input[name="account"]') as HTMLInputElement;
    const button = form.querySelector('button[type="submit"]') as HTMLButtonElement;

    // @ts-expect-error reaching into private events
    mounted.client.events.onStateChange?.('character_list');
    expect(button.disabled).toBe(true);
    expect(account.disabled).toBe(true);
  });

  it('renders the character list when the server sends one', () => {
    // @ts-expect-error reaching into private events
    mounted.client.events.onStateChange?.('character_list');
    // @ts-expect-error reaching into private events
    mounted.client.events.onCharacterList?.(
      [
        { name: 'GOD Bruno', worldName: 'Jamera', worldIp: '127.0.0.1', worldPort: 7172 },
        { name: 'Squirrel', worldName: 'Jamera', worldIp: '127.0.0.1', worldPort: 7172 },
      ],
      0,
      '12\nWelcome.',
    );

    const list = root.querySelector('[data-role="characters"]') as HTMLElement;
    expect(list.hidden).toBe(false);
    expect(list.getAttribute('data-character-count')).toBe('2');
    expect(list.textContent).toContain('GOD Bruno');
    expect(list.textContent).toContain('Squirrel');
    expect(list.querySelector('.motd')?.textContent).toBe('Welcome.');
  });

  it('surfaces login errors from the server', () => {
    // @ts-expect-error reaching into private events
    mounted.client.events.onLoginError?.('Account is banned.');
    const err = root.querySelector('[data-role="error"]');
    expect(err?.textContent).toBe('Account is banned.');
  });
});

describe('mountLoginScreen autoLogin', () => {
  const CHARS = [
    { name: 'Flash Ivan', worldName: 'Jamera', worldIp: '127.0.0.1', worldPort: 7172 },
    { name: 'Squirrel', worldName: 'Jamera', worldIp: '127.0.0.1', worldPort: 7172 },
  ];
  let root: HTMLElement;
  let loginSpy: ReturnType<typeof vi.spyOn>;
  let selectSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    root = document.createElement('div');
    document.body.appendChild(root);
    // No real sockets in happy-dom — intercept at the GameClient boundary.
    loginSpy = vi.spyOn(GameClient.prototype, 'login').mockResolvedValue(undefined);
    selectSpy = vi.spyOn(GameClient.prototype, 'selectCharacter').mockResolvedValue(undefined);
  });

  afterEach(() => {
    loginSpy.mockRestore();
    selectSpy.mockRestore();
    root.remove();
  });

  it('submits the credentials on mount and picks the first character once', async () => {
    const mounted = mountLoginScreen(root, { autoLogin: { account: 1, password: '1' } });
    await Promise.resolve();
    expect(loginSpy).toHaveBeenCalledWith('1', '1');

    // @ts-expect-error reaching into private events
    mounted.client.events.onCharacterList?.(CHARS, 0, 'Welcome.');
    await Promise.resolve();
    expect(selectSpy).toHaveBeenCalledTimes(1);
    expect(selectSpy).toHaveBeenCalledWith(CHARS[0]);

    // One-shot: a later character list (re-login after logout) must not
    // auto-pick — the user is back on the normal flow.
    // @ts-expect-error reaching into private events
    mounted.client.events.onCharacterList?.(CHARS, 0, 'Welcome.');
    await Promise.resolve();
    expect(selectSpy).toHaveBeenCalledTimes(1);
    mounted.unmount();
  });

  it('a drop back to disconnected (proxy offline) disarms the auto-pick', async () => {
    const mounted = mountLoginScreen(root, { autoLogin: { account: 1, password: '1' } });
    await Promise.resolve();
    // Connection failure path: no onLoginError fires, just a state
    // transition back to disconnected. A later manual login must not
    // be hijacked by the stale auto-pick.
    // @ts-expect-error reaching into private events
    mounted.client.events.onStateChange?.('logging_in');
    // @ts-expect-error reaching into private events
    mounted.client.events.onStateChange?.('disconnected');
    // @ts-expect-error reaching into private events
    mounted.client.events.onCharacterList?.(CHARS, 0, 'Welcome.');
    await Promise.resolve();
    expect(selectSpy).not.toHaveBeenCalled();
    mounted.unmount();
  });

  it('a login error disarms the auto-pick', async () => {
    const mounted = mountLoginScreen(root, { autoLogin: { account: 1, password: 'wrong' } });
    await Promise.resolve();
    // @ts-expect-error reaching into private events
    mounted.client.events.onLoginError?.('Wrong password.');
    // @ts-expect-error reaching into private events
    mounted.client.events.onCharacterList?.(CHARS, 0, 'Welcome.');
    await Promise.resolve();
    expect(selectSpy).not.toHaveBeenCalled();
    mounted.unmount();
  });

  it('an empty character list disarms the auto-pick', async () => {
    const mounted = mountLoginScreen(root, { autoLogin: { account: 1, password: '1' } });
    await Promise.resolve();
    // @ts-expect-error reaching into private events
    mounted.client.events.onCharacterList?.([], 0, 'Welcome.');
    // A later, populated list (manual re-login) must not be auto-picked.
    // @ts-expect-error reaching into private events
    mounted.client.events.onCharacterList?.(CHARS, 0, 'Welcome.');
    await Promise.resolve();
    expect(selectSpy).not.toHaveBeenCalled();
    mounted.unmount();
  });

  it('auto-login credentials failing form validation disarm the auto-pick', async () => {
    // Account 0 dies in the synchronous U32 validation: no state change,
    // no error event — only the in-handler disarm covers this path.
    const mounted = mountLoginScreen(root, { autoLogin: { account: 0, password: '1' } });
    await Promise.resolve();
    expect(loginSpy).not.toHaveBeenCalled();
    // @ts-expect-error reaching into private events
    mounted.client.events.onCharacterList?.(CHARS, 0, 'Welcome.');
    await Promise.resolve();
    expect(selectSpy).not.toHaveBeenCalled();
    mounted.unmount();
  });

  it('does not auto-anything without the option', async () => {
    const mounted = mountLoginScreen(root);
    await Promise.resolve();
    expect(loginSpy).not.toHaveBeenCalled();
    // @ts-expect-error reaching into private events
    mounted.client.events.onCharacterList?.(CHARS, 0, 'Welcome.');
    await Promise.resolve();
    expect(selectSpy).not.toHaveBeenCalled();
    mounted.unmount();
  });
});

describe('mountLoginScreen game-server refusal', () => {
  class FakeSocket {
    static all: FakeSocket[] = [];
    static readonly OPEN = 1;
    binaryType = 'blob';
    readyState = 0;
    onopen: (() => void) | null = null;
    onerror: (() => void) | null = null;
    onclose: (() => void) | null = null;
    onmessage: ((e: MessageEvent) => void) | null = null;
    readonly url: string;
    constructor(url: string) { this.url = url; FakeSocket.all.push(this); }
    open(): void { this.readyState = 1; this.onopen?.(); }
    close(): void { this.readyState = 3; }
    send(): void { /* captured nowhere: the server reply is scripted */ }
    receive(bytes: number[]): void {
      this.onmessage?.({ data: Uint8Array.of(bytes.length & 0xff, bytes.length >> 8, ...bytes).buffer } as MessageEvent);
    }
  }
  const str = (s: string): number[] => [s.length & 0xff, s.length >> 8, ...Array.from(s, (c) => c.charCodeAt(0))];
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

  let root: HTMLElement;

  beforeEach(() => {
    FakeSocket.all = [];
    vi.stubGlobal('WebSocket', FakeSocket);
    root = document.createElement('div');
    document.body.appendChild(root);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    root.remove();
  });

  it('shows the reason, never enters the world and re-enables the login form', async () => {
    const onEnterGame = vi.fn();
    const mounted = mountLoginScreen(root, { proxyUrl: 'ws://proxy', onEnterGame });
    (root.querySelector('input[name="account"]') as HTMLInputElement).value = '1';
    (root.querySelector('input[name="password"]') as HTMLInputElement).value = 'mock';
    root.querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true }));
    FakeSocket.all[0].open();
    await settle();
    // MOTD-less character list: one character, zero premium days.
    FakeSocket.all[0].receive([0x64, 1, ...str('Trinity'), ...str('Mock'), 127, 0, 0, 1, 0x1c, 0x1b, 0, 0]);
    (root.querySelector('[data-role="characters"] button') as HTMLButtonElement).click();
    await settle();
    const game = FakeSocket.all[1];
    expect(game.url).toBe('ws://proxy/game');
    game.open();
    await settle();

    const form = root.querySelector('form')!;
    const error = root.querySelector<HTMLElement>('[data-role="error"]')!;
    const scroll = vi.fn(() => !form.hidden);
    error.scrollIntoView = scroll;
    game.receive([0x14, ...str('Your account is banished!')]);

    expect(error.textContent).toBe('Your account is banished!');
    expect(scroll).toHaveLastReturnedWith(true);
    expect(onEnterGame).not.toHaveBeenCalled();
    expect(mounted.client.getState()).toBe('disconnected');
    expect((root.querySelector('.jamera-login') as HTMLElement).hidden).toBe(false);
    expect((root.querySelector('button[type="submit"]') as HTMLButtonElement).disabled).toBe(false);
    mounted.unmount();
  });

  it('reports the start of each login so the renderer can warm up', () => {
    const onLoginStart = vi.fn();
    const mounted = mountLoginScreen(root, { proxyUrl: 'ws://proxy', onLoginStart });
    expect(onLoginStart).not.toHaveBeenCalled();
    (root.querySelector('input[name="account"]') as HTMLInputElement).value = '1';
    (root.querySelector('input[name="password"]') as HTMLInputElement).value = 'mock';
    root.querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true }));
    expect(onLoginStart).toHaveBeenCalledTimes(1);
    mounted.unmount();
  });
});

describe('mountLoginScreen account kinds', () => {
  let root: HTMLElement;
  beforeEach(() => {
    root = document.createElement('div');
    document.body.appendChild(root);
  });
  afterEach(() => root.remove());

  it('keeps the numeric account field for the default Jamera profile', () => {
    const mounted = mountLoginScreen(root);
    const input = root.querySelector<HTMLInputElement>('input[name="account"]')!;
    expect(input.type).toBe('number');
    expect(input.getAttribute('aria-label')).toBe('Account number');
    expect(mounted.client.getProtocol().config.clientVersion).toBe(761);
    mounted.unmount();
  });

  it('asks for an account name with a text keyboard on the 8.60 profile', () => {
    const mounted = mountLoginScreen(root, { profileVersion: '860', rsaModulus: 12345n });
    const input = root.querySelector<HTMLInputElement>('input[name="account"]')!;
    expect(input.type).toBe('text');
    expect(input.inputMode).toBe('text');
    expect(input.getAttribute('aria-label')).toBe('Account name');
    expect(input.placeholder).toBe('Account name');
    const config = mounted.client.getProtocol().config;
    expect(config.clientVersion).toBe(860);
    expect(config.rsaModulus).toBe(12345n);
    mounted.unmount();
  });
});

describe('reconnect screen', () => {
  const CHAR = { name: 'Trinity', worldName: 'W', worldIp: '127.0.0.1', worldPort: 7172 };
  let root: HTMLElement;
  let mounted: ReturnType<typeof mountLoginScreen>;
  let interrupted: boolean;
  let login: ReturnType<typeof vi.spyOn>;
  let failure: { text: string; refusal?: 'later' | 'blocked' | 'final' } | null;
  const panel = () => root.querySelector<HTMLElement>('[data-role="reconnect-panel"]')!;
  const button = (role: string) => root.querySelector<HTMLButtonElement>(`[data-role="${role}"]`)!;
  function state(next: string) {
    // @ts-expect-error driving private state for the test
    mounted.client.state = next;
    // @ts-expect-error reaching into private events
    mounted.client.events.onStateChange?.(next);
  }
  function refuse(text: string, refusal?: 'later' | 'blocked' | 'final') {
    failure = { text, refusal };
    // @ts-expect-error reaching into private events
    mounted.client.events.onLoginError?.(text);
    state('disconnected');
  }
  async function play() {
    state('character_list');
    // @ts-expect-error reaching into private events
    mounted.client.events.onCharacterList?.([CHAR], 0, '');
    root.querySelector<HTMLButtonElement>('[data-role="characters"] button')?.click();
    await Promise.resolve();
    state('in_game');
  }
  beforeEach(async () => {
    vi.useFakeTimers();
    interrupted = true;
    failure = null;
    login = vi.spyOn(GameClient.prototype, 'login').mockImplementation(async () => { state('logging_in'); });
    vi.spyOn(GameClient.prototype, 'selectCharacter').mockResolvedValue();
    vi.spyOn(GameClient.prototype, 'isCurrentAccount').mockReturnValue(true);
    vi.spyOn(GameClient.prototype, 'failure', 'get').mockImplementation(() => failure);
    root = document.createElement('div');
    document.body.appendChild(root);
    mounted = mountLoginScreen(root, { allowReconnect: () => interrupted, onSessionOver: forgetSent }); // As in main.ts.
    root.querySelector<HTMLInputElement>('input[name="account"]')!.value = '1';
    root.querySelector<HTMLInputElement>('input[name="password"]')!.value = 'pw';
    await play();
  });
  afterEach(() => {
    mounted.unmount();
    root.remove();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  const note = () => document.querySelector('.back-soon')?.textContent ?? null;
  const overGame = () => root.querySelector('.jamera-login')!.classList.contains('over-game');
  const scene = () => root.querySelector('.login-backdrop') !== null;
  /** The game is lost and four tries fail in the first eight seconds: from here on the panel speaks. */
  const loseForLonger = () => {
    state('disconnected');
    for (const ms of [0, 1000, 2000, 4000]) { vi.advanceTimersByTime(ms); refuse('Busy', 'later'); }
    vi.advanceTimersByTime(1000);
  };

  it('leaves the game in view with a small line, and goes on in it (#1221)', async () => {
    expect(scene()).toBe(false);
    state('disconnected');
    expect([note(), panel().hidden, overGame(), scene()]).toEqual(['Back in a moment…', true, true, false]);
    vi.advanceTimersByTime(0);
    expect(login).toHaveBeenCalledExactlyOnceWith('1', 'pw');
    mounted.back(); // Pressed for the game.
    refuse('You are already logged in.', 'later');
    expect(note()).not.toBeNull();
    vi.advanceTimersByTime(1000);
    expect(login).toHaveBeenCalledTimes(2);
    await play();
    expect([note(), panel().hidden, overGame(), scene()]).toEqual([null, true, false, false]);
    vi.advanceTimersByTime(60_000);
    expect(panel().hidden).toBe(true);
  });

  it('shows the reason, the countdown and the ways out over the game once that has taken eight seconds', async () => {
    loseForLonger();
    expect([note(), panel().hidden, overGame(), scene()]).toEqual([null, false, true, false]);
    expect(panel().textContent).toContain('Busy');
    expect(panel().textContent).toContain('Reconnecting in 7 s (attempt 5)');
    expect(document.activeElement).toBe(button('try-now'));
    vi.advanceTimersByTime(7000);
    await play();
    expect([panel().hidden, overGame()]).toEqual([true, false]);
  });

  it('is a small line again when the player comes back from another app meanwhile', () => {
    loseForLonger();
    document.dispatchEvent(new Event('visibilitychange'));
    expect([note(), panel().hidden]).toEqual(['Back in a moment…', true]);
    expect(login).toHaveBeenCalledTimes(5);
    vi.advanceTimersByTime(8000);
    expect(panel().hidden).toBe(false);
  });

  it('says more when the first try hangs, and brings the login page when the player gives up', () => {
    failure = { text: 'The server stopped answering.' };
    state('disconnected');
    vi.advanceTimersByTime(7900);
    expect(panel().hidden).toBe(true);
    vi.advanceTimersByTime(200);
    expect(note()).toBeNull();
    expect(panel().textContent).toContain('The server stopped answering.');
    button('give-up').dispatchEvent(new MouseEvent('click', { detail: 1 }));
    expect([panel().hidden, overGame(), scene()]).toEqual([true, false, true]);
  });

  it('waits for the player when another device has the character now (#983)', () => {
    failure = { text: 'You are already connected through another client.', refusal: 'blocked' };
    state('disconnected');
    expect(panel().textContent).toContain('You are already connected through another client.');
    expect(panel().textContent).toContain('The game does not try again by itself.');
    vi.advanceTimersByTime(300_000);
    expect(login).not.toHaveBeenCalled();
    const onLine = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    window.dispatchEvent(new Event('offline'));
    expect(panel().textContent).toContain('no network connection');
    onLine.mockReturnValue(true);
    window.dispatchEvent(new Event('online'));
    expect(panel().textContent).toContain('You are already connected through another client.');
    expect(login).not.toHaveBeenCalled();
    failure = null;
    vi.advanceTimersByTime(2000);
    button('try-now').click();
    expect(login).toHaveBeenCalledTimes(1);
  });

  it('goes to the characters with the words of a server that ended the game, and stays there (#1268)', async () => {
    failure = { text: 'You are training now.', refusal: 'final' };
    state('disconnected');
    await Promise.resolve();
    expect(login).toHaveBeenCalledTimes(1);
    expect([panel().hidden, overGame()]).toEqual([true, false]);
    state('character_list');
    // @ts-expect-error reaching into private events
    mounted.client.events.onCharacterList?.([CHAR], 0, '');
    vi.advanceTimersByTime(300_000);
    expect(GameClient.prototype.selectCharacter).toHaveBeenCalledTimes(1); // The first time only, by the player.
    const said = root.querySelector('[data-role="error"]')!;
    expect([said.textContent, said.classList.contains('told')]).toEqual(['You are training now.', true]);
    root.querySelector<HTMLButtonElement>('[data-role="characters"] button')!.click();
    await Promise.resolve();
    state('in_game');
    failure = { text: 'The game is just going down.', refusal: 'later' };
    state('disconnected');
    expect(login).toHaveBeenCalledTimes(1);
    expect(overGame()).toBe(true);
  });

  it('stops at the form with the server text for a final refusal', () => {
    state('disconnected');
    vi.advanceTimersByTime(0);
    refuse('Account name or password is not correct.', 'final');
    expect(panel().hidden).toBe(true);
    expect(root.querySelector('[data-role="error"]')!.textContent).toBe('Account name or password is not correct.');
    vi.advanceTimersByTime(300_000);
    expect(login).toHaveBeenCalledTimes(1);
  });

  it('does not reconnect after a logout or a death', () => {
    interrupted = false;
    state('disconnected');
    vi.advanceTimersByTime(300_000);
    expect(panel().hidden).toBe(true);
    expect(login).not.toHaveBeenCalled();
  });

  it('ignores a press meant for the game, then lets Back return to the login form', () => {
    loseForLonger();
    mounted.back();
    expect(panel().hidden).toBe(false);
    vi.advanceTimersByTime(1600);
    mounted.back();
    expect(panel().hidden).toBe(true);
    vi.advanceTimersByTime(300_000);
    expect(login).toHaveBeenCalledTimes(4);
  });

  it('keeps the waiting list and its Cancel button through network changes', () => {
    state('disconnected');
    vi.advanceTimersByTime(0);
    state('queued');
    // @ts-expect-error reaching into private events
    mounted.client.events.onQueue?.({ message: 'You are at place 3.', seconds: 60 });
    for (const change of ['offline', 'online']) {
      window.dispatchEvent(new Event(change));
      expect(panel().hidden).toBe(true);
      expect(root.querySelector('.reconnecting')).toBeNull();
      expect(button('cancel-queue').hidden).toBe(false);
    }
    state('entering_game');
    expect(button('cancel-queue').hidden).toBe(true);
    expect(note()).not.toBeNull();
    expect(login).toHaveBeenCalledTimes(1);
  });

  describe('the messages sent in the chat (#1004)', () => {
    const channel = { id: 0, name: 'Default' } as Channel;
    const kept = () => draftsFor('Trinity').hasSent(channel);
    beforeEach(() => { draftsFor(null); draftsFor('Trinity').sent(channel, 'psst'); });
    /** The connection is lost and the first try fails. */
    const lose = () => { state('disconnected'); vi.advanceTimersByTime(0); refuse('Busy', 'later'); };

    it('are kept by a reconnect that works, also after failed tries', async () => {
      lose();
      vi.advanceTimersByTime(1000);
      await play();
      expect(kept()).toBe(true);
    });
    it.each<[string, () => void]>([
      ['a logout or a death', () => { interrupted = false; state('disconnected'); }],
      ['Return to login', () => { lose(); button('give-up').dispatchEvent(new MouseEvent('click', { detail: 1 })); }],
      ['Back', () => { loseForLonger(); vi.advanceTimersByTime(1600); mounted.back(); }],
      ['a final refusal', () => { state('disconnected'); vi.advanceTimersByTime(0); refuse('Wrong password.', 'final'); }],
      ['another account in the form', () => { lose(); root.querySelector('input[name="account"]')!.dispatchEvent(new Event('input', { bubbles: true })); }],
      ['Cancel in the waiting list', () => { state('disconnected'); vi.advanceTimersByTime(0); state('queued'); button('cancel-queue').click(); }],
      ['a character that is gone', () => {
        state('disconnected'); vi.advanceTimersByTime(0); state('character_list');
        // @ts-expect-error reaching into private events
        mounted.client.events.onCharacterList?.([{ ...CHAR, name: 'Neo' }], 0, '');
      }],
    ])('are forgotten after %s', (_, leave) => {
      expect(kept()).toBe(true);
      leave();
      expect(kept()).toBe(false);
    });
  });

  it('says when this device is offline and tries as soon as it is back', () => {
    loseForLonger();
    const onLine = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    window.dispatchEvent(new Event('offline'));
    expect(panel().textContent).toContain('no network connection');
    onLine.mockReturnValue(true);
    window.dispatchEvent(new Event('online'));
    expect(login).toHaveBeenCalledTimes(5);
  });
});

describe('coming back', () => {
  const char = (name: string) => ({ name, worldName: 'W', worldIp: '127.0.0.1', worldPort: 7172 });
  let root: HTMLElement;
  let mounted: ReturnType<typeof mountLoginScreen>;
  let login: ReturnType<typeof vi.spyOn>;
  let select: ReturnType<typeof vi.spyOn>;
  let failure: ConnectionFailure | null;
  const role = (name: string) => root.querySelector<HTMLElement>(`[data-role="${name}"]`)!;
  const field = (name: string) => root.querySelector<HTMLInputElement>(`input[name="${name}"]`)!;
  function state(next: string) {
    // @ts-expect-error driving private state for the test
    mounted.client.state = next;
    // @ts-expect-error reaching into private events
    mounted.client.events.onStateChange?.(next);
  }
  function list(...names: string[]) {
    state('character_list');
    // @ts-expect-error reaching into private events
    mounted.client.events.onCharacterList?.(names.map(char), 30, 'Hello');
  }
  const mount = (password = true) => { mounted = mountLoginScreen(root, { remember: { password } }); };
  beforeEach(() => {
    vi.useFakeTimers();
    localStorage.clear();
    failure = null;
    login = vi.spyOn(GameClient.prototype, 'login').mockImplementation(async () => { state('logging_in'); });
    select = vi.spyOn(GameClient.prototype, 'selectCharacter').mockResolvedValue();
    vi.spyOn(GameClient.prototype, 'isCurrentAccount').mockReturnValue(true);
    vi.spyOn(GameClient.prototype, 'failure', 'get').mockImplementation(() => failure);
    root = document.createElement('div');
    document.body.appendChild(root);
  });
  afterEach(() => {
    mounted.unmount();
    root.remove();
    localStorage.clear();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });
  async function firstTime(remember: boolean) {
    mount();
    field('account').value = '1';
    field('password').value = 'pw';
    if (remember) field('remember').click();
    root.querySelector<HTMLButtonElement>('button[type=submit]')!.click();
    list('Ada', 'Bo');
    root.querySelectorAll<HTMLButtonElement>('.characters button')[1].click();
    await Promise.resolve();
    state('in_game');
    mounted.characterSeen({ level: 12 });
  }

  /** Out of the game, to the list. */
  async function leaveGame() {
    state('disconnected');
    await Promise.resolve();
    list('Ada', 'Bo');
  }

  it('saves the login only when asked and only once it was right, and erases it at once', async () => {
    await firstTime(false);
    expect(JSON.stringify({ ...localStorage })).not.toContain('pw');
    mounted.unmount();
    mount();
    field('account').value = '1';
    field('password').value = 'wrong';
    field('remember').click();
    expect(role('remember-note').hidden).toBe(false);
    root.querySelector<HTMLButtonElement>('button[type=submit]')!.click();
    expect(localStorage.getItem('otclient.tv.password')).toBeNull();
    list('Ada');
    expect(localStorage.getItem('otclient.tv.password')).toBe('wrong');
    state('disconnected');
    field('remember').click();
    expect(localStorage.getItem('otclient.tv.password')).toBeNull();
    expect(localStorage.getItem('otclient.tv.account')).toBeNull();
  });

  it('never saves the password where only the account may be saved', () => {
    mount(false);
    field('account').value = '1';
    field('password').value = 'pw';
    field('remember').click();
    expect(role('remember-note').hidden).toBe(true);
    root.querySelector<HTMLButtonElement>('button[type=submit]')!.click();
    list('Ada');
    expect(localStorage.getItem('otclient.tv.account')).toBe('1');
    expect(localStorage.getItem('otclient.tv.password')).toBeNull();
  });

  it('goes straight to the characters with a saved login, the last one selected', async () => {
    await firstTime(true);
    mounted.unmount();
    mount();
    expect(login).toHaveBeenLastCalledWith('1', 'pw');
    list('Ada', 'Bo');
    expect(document.activeElement?.textContent).toBe('BoLevel 12Last played');
    (document.activeElement as HTMLElement).click();
    await Promise.resolve();
    expect(select).toHaveBeenLastCalledWith(char('Bo'));
  });

  it('has one button back to the character played last, for a page the phone threw away (#1083)', async () => {
    const back = () => role('back-to') as HTMLButtonElement;
    mount();
    expect(back().hidden).toBe(true);
    mounted.unmount();
    await firstTime(false);
    mounted.unmount();
    mount();
    expect([back().hidden, back().textContent]).toEqual([false, 'Back to Bo']);
    login.mockClear();
    select.mockClear();
    back().click(); // Nothing filled in: the browser points at the first empty field.
    expect(login).not.toHaveBeenCalled();
    field('account').value = '1';
    field('password').value = 'pw';
    back().click();
    expect(login).toHaveBeenCalledExactlyOnceWith('1', 'pw');
    list('Ada', 'Bo');
    await Promise.resolve();
    expect(select).toHaveBeenCalledExactlyOnceWith(char('Bo'));
  });

  it('goes to that character also when the network comes back a moment later, and shows the list for Log in', async () => {
    await firstTime(false);
    mounted.unmount();
    mount();
    select.mockClear();
    role('back-to').click(); // Nothing filled in, so it is forgotten.
    field('account').value = '1';
    field('password').value = 'pw';
    root.querySelector<HTMLButtonElement>('button[type=submit]')!.click();
    list('Ada', 'Bo');
    await Promise.resolve();
    expect(select).not.toHaveBeenCalled();
    mounted.unmount();
    mount();
    field('account').value = '1';
    field('password').value = 'pw';
    login.mockClear();
    role('back-to').click();
    failure = { text: 'Cannot reach the server.' };
    // @ts-expect-error reaching into private events
    mounted.client.events.onLoginError?.('Cannot reach the server.');
    state('disconnected');
    vi.advanceTimersByTime(1000);
    expect(login).toHaveBeenCalledTimes(2);
    list('Ada', 'Bo');
    await Promise.resolve();
    expect(select).toHaveBeenCalledExactlyOnceWith(char('Bo'));
  });

  it('forgets the name with the login', async () => {
    await firstTime(true);
    await leaveGame();
    role('forget').click();
    expect(role('back-to').hidden).toBe(true);
    expect(localStorage.getItem('otclient.characters')).toBe('[]');
  });

  it('shows the characters when the one played last is not among them', async () => {
    await firstTime(false);
    mounted.unmount();
    mount();
    select.mockClear();
    field('account').value = '2';
    field('password').value = 'pw';
    role('back-to').click();
    list('Neo');
    await Promise.resolve();
    expect(select).not.toHaveBeenCalled();
    expect(role('characters').hidden).toBe(false);
  });

  it('comes back to the characters after the game, also without a saved login', async () => {
    await firstTime(false);
    expect(login).toHaveBeenCalledTimes(1);
    state('disconnected');
    await Promise.resolve();
    expect(login).toHaveBeenCalledTimes(2);
    list('Ada', 'Bo');
    expect(document.activeElement?.textContent).toBe('BoLevel 12Last played');
    expect(role('characters').textContent).not.toMatch(/premium/i);
    expect(role('forget').hidden).toBe(true);
    expect(select).toHaveBeenCalledTimes(1);
  });

  it('does not log in again when the page goes away', async () => {
    await firstTime(true);
    mounted.unmount();
    await Promise.resolve();
    expect(login).toHaveBeenCalledTimes(1);
  });

  it('logs out to an empty form, and Back returns to the characters', async () => {
    await firstTime(true);
    await leaveGame();
    role('to-login').click();
    state('disconnected');
    expect(root.querySelector('form')!.hidden).toBe(false);
    expect([field('account').value, field('password').value]).toEqual(['', '']);
    expect(localStorage.getItem('otclient.tv.password')).toBe('pw');
    mounted.back();
    expect(login).toHaveBeenLastCalledWith('1', 'pw');
    expect(field('remember').checked).toBe(true);
  });

  it('does not start saving a password for someone who saved only the account name', () => {
    localStorage.setItem('otclient.tv.account', '1');
    mount();
    expect(field('account').value).toBe('1');
    expect(field('remember').checked).toBe(false);
    field('password').value = 'pw';
    root.querySelector<HTMLButtonElement>('button[type=submit]')!.click();
    list('Ada');
    expect(localStorage.getItem('otclient.tv.password')).toBeNull();
  });

  it('asks the next account anew whether to save its password', async () => {
    await firstTime(true);
    await leaveGame();
    role('to-login').click();
    state('disconnected');
    expect(field('remember').checked).toBe(false);
    expect(role('remember-note').hidden).toBe(true);
    field('account').value = '2';
    field('password').value = 'second';
    root.querySelector<HTMLButtonElement>('button[type=submit]')!.click();
    list('Cy');
    expect(JSON.stringify({ ...localStorage })).not.toContain('second');
    expect(localStorage.getItem('otclient.tv.password')).toBe('pw');
  });

  it('tries again when the game server does not answer, with the same character', async () => {
    await firstTime(true);
    await leaveGame();
    root.querySelectorAll<HTMLButtonElement>('.characters button')[0].click();
    await Promise.resolve();
    state('entering_game');
    failure = { text: 'The server cannot be reached.' };
    state('disconnected');
    expect(role('reconnect-panel').hidden).toBe(false);
    failure = null;
    await vi.advanceTimersByTimeAsync(20_000);
    list('Ada', 'Bo');
    await Promise.resolve();
    expect(select).toHaveBeenLastCalledWith(char('Ada'));
  });

  it('leaves the keys to the death notice', async () => {
    await firstTime(true);
    const notice = document.createElement('div');
    notice.dataset.padDialog = '';
    const button = notice.appendChild(document.createElement('button'));
    document.body.appendChild(notice);
    button.focus();
    await leaveGame();
    expect(role('characters').hidden).toBe(false);
    expect(document.activeElement).toBe(button);
    notice.remove();
  });

  it('forgets the login from below the characters', async () => {
    await firstTime(true);
    await leaveGame();
    expect(role('forget').hidden).toBe(false);
    role('forget').click();
    state('disconnected');
    expect(JSON.stringify({ ...localStorage })).not.toContain('pw');
    expect([field('account').value, field('password').value, field('remember').checked]).toEqual(['', '', false]);
    mounted.unmount();
    mount();
    expect(root.querySelector('form')!.hidden).toBe(false);
    expect(login).toHaveBeenCalledTimes(2);
  });

  it('asks again when another account is typed over the saved one', async () => {
    mount();
    field('account').value = '1';
    field('password').value = 'pw';
    field('remember').click();
    root.querySelector<HTMLButtonElement>('button[type=submit]')!.click();
    list('Ada');
    state('disconnected');
    expect(field('remember').checked).toBe(true);
    field('account').value = '2';
    field('account').dispatchEvent(new Event('input', { bubbles: true }));
    expect(field('remember').checked).toBe(false);
  });

  it('knows nobody of another server', async () => {
    await firstTime(true);
    mounted.unmount();
    mounted = mountLoginScreen(root, { remember: { password: true }, proxyUrl: 'wss://other.example/ws' });
    list('Ada', 'Bo');
    expect(role('characters').textContent).not.toContain('Last played');
  });

  it('remembers how the character looked', async () => {
    const look = { lookType: 128, head: 1, body: 2, legs: 3, feet: 4 };
    await firstTime(true);
    mounted.characterSeen({ look });
    mounted.unmount();
    const paintOutfit = vi.fn();
    mounted = mountLoginScreen(root, { remember: { password: true }, paintOutfit });
    list('Ada', 'Bo');
    expect([...root.querySelectorAll('.characters .login-row')].map(row => row.textContent)).toEqual(['AdaNot played here yet', 'BoLevel 12Last played']);
    expect(paintOutfit).toHaveBeenCalledWith(root.querySelector('.last-played canvas'), look);
    // And once more for the town behind the page.
    expect(paintOutfit).toHaveBeenLastCalledWith(expect.any(HTMLCanvasElement), look, expect.any(Function));
    const old = root.querySelector('.last-played canvas');
    paintOutfit.mockClear();
    state('in_game');
    document.dispatchEvent(new Event('webOSRelaunch'));
    document.dispatchEvent(new Event('webOSRelaunch'));
    expect(paintOutfit).not.toHaveBeenCalled();
    await leaveGame();
    expect(paintOutfit.mock.calls.some(([canvas]) => canvas === old)).toBe(false);
    expect(paintOutfit).toHaveBeenCalledWith(root.querySelector('.last-played canvas'), look);
  });

  it('has a Back button for the mouse in the empty form', async () => {
    await firstTime(true);
    await leaveGame();
    expect(role('back').hidden).toBe(true);
    role('to-login').click();
    state('disconnected');
    expect(role('back').hidden).toBe(false);
    role('back').click();
    expect(login).toHaveBeenCalledTimes(3);
  });

  it('shows the form with the reason when the saved password is wrong now', async () => {
    await firstTime(true);
    state('disconnected');
    await Promise.resolve();
    failure = { text: 'Account name or password is not correct.', refusal: 'final' };
    // @ts-expect-error reaching into private events
    mounted.client.events.onLoginError?.(failure.text);
    state('disconnected');
    expect(root.querySelector('form')!.hidden).toBe(false);
    expect(role('error').textContent).toBe(failure.text);
    expect(field('account').value).toBe('1');
    expect(field('password').dataset.padStart).toBe('');
    vi.advanceTimersByTime(300_000);
    expect(login).toHaveBeenCalledTimes(2);
  });

  it('stops at the form when a try after the server was off is refused', async () => {
    await firstTime(true);
    state('disconnected');
    vi.advanceTimersByTime(0);
    vi.spyOn(GameClient.prototype, 'failure', 'get').mockReturnValue({ text: 'Too many failed logins.', refusal: 'blocked' });
    state('disconnected');
    expect(role('reconnect-panel').hidden).toBe(true);
    const tries = login.mock.calls.length;
    vi.advanceTimersByTime(300_000);
    expect(login).toHaveBeenCalledTimes(tries);
  });

  it('tries again by itself while the server is off, then shows the characters', async () => {
    await firstTime(true);
    state('disconnected');
    await Promise.resolve();
    state('disconnected');
    expect(role('reconnect-panel').hidden).toBe(false);
    expect(role('reconnect-panel').textContent).toContain('Cannot reach the server');
    vi.advanceTimersByTime(0);
    state('disconnected');
    expect(role('reconnect-progress').textContent).toBe('Trying again by itself in 1 s.');
    vi.advanceTimersByTime(1000);
    list('Ada', 'Bo');
    expect(role('characters').hidden).toBe(false);
    expect(role('reconnect-panel').hidden).toBe(true);
  });

  it.each([0, 1])('leaves a first login turned away at a limit to the player, after %i tries at a server that is off', async (tries) => {
    mount();
    field('account').value = '1';
    field('password').value = 'pw';
    root.querySelector<HTMLButtonElement>('button[type=submit]')!.click();
    if (tries) {
      state('disconnected');
      vi.advanceTimersByTime(0);
    }
    failure = describeClose(1013, 'too many logins, wait a minute')!;
    // @ts-expect-error reaching into private events
    mounted.client.events.onLoginError?.(failure.text);
    state('disconnected');
    expect(role('reconnect-panel').hidden).toBe(true);
    expect(root.querySelector('form')!.hidden).toBe(false);
    expect(role('error').textContent).toBe('Too many logins, wait a minute.');
    vi.advanceTimersByTime(300_000);
    expect(login).toHaveBeenCalledTimes(1 + tries);
  });

  it('leaves it to the player as well when a character was chosen but never got into the game', async () => {
    mount();
    field('account').value = '1';
    field('password').value = 'pw';
    root.querySelector<HTMLButtonElement>('button[type=submit]')!.click();
    list('Ada', 'Bo');
    role('characters').querySelector<HTMLButtonElement>('button')!.click();
    state('entering_game');
    state('disconnected'); // The connection broke before the game opened.
    expect(role('reconnect-panel').hidden).toBe(false);
    vi.advanceTimersByTime(0);
    const tries = login.mock.calls.length;
    failure = describeClose(1013, 'too many logins, wait a minute')!;
    // @ts-expect-error reaching into private events
    mounted.client.events.onLoginError?.(failure.text);
    state('disconnected');
    expect(role('reconnect-panel').hidden).toBe(true);
    expect(role('error').textContent).toBe('Too many logins, wait a minute.');
    vi.advanceTimersByTime(300_000);
    expect(login).toHaveBeenCalledTimes(tries);
  });

  it('stops trying when the player cancels', async () => {
    mount();
    field('account').value = '1';
    field('password').value = 'pw';
    root.querySelector<HTMLButtonElement>('button[type=submit]')!.click();
    expect(document.activeElement).toBe(role('cancel'));
    mounted.back();
    expect(root.querySelector('form')!.hidden).toBe(false);
    vi.advanceTimersByTime(300_000);
    expect(login).toHaveBeenCalledTimes(1);
  });
});
