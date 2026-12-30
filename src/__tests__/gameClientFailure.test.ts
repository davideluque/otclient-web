import { diagnosticsCount } from '../lib/diagnostics';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resolveProtocolProfile } from '../lib/net/createProtocol';
import { InputPacket } from '../lib/net/common/InputPacket';
import { OutputPacket } from '../lib/net/common/OutputPacket';
import { GameClient } from '../lib/net/common/GameClient';
import { GameProtocol } from '../lib/net/7.6/GameProtocol';
import { JameraGameProtocol } from '../lib/net/7.6/jamera/JameraGameProtocol';
import { classifyRefusal } from '../lib/net/8.6/loginProtocol';
import { DEFAULT_86_CONFIG, GameProtocol as Protocol86 } from '../lib/net/8.6/GameProtocol';

class FakeSocket {
  static readonly OPEN = 1;
  static last: FakeSocket;
  binaryType = '';
  readyState = 1;
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: ArrayBuffer | string }) => void) | null = null;
  onerror: (() => void) | null = null;
  onclose: ((event: { code: number; reason: string }) => void) | null = null;
  constructor() { FakeSocket.last = this; }
  send(): void {}
  close(): void {}
  frame(...payload: number[]): void {
    this.onmessage?.({ data: Uint8Array.of(payload.length & 255, payload.length >> 8, ...payload).buffer });
  }
}
const text = (value: string) => [value.length & 255, value.length >> 8, ...Array.from(value, (c) => c.charCodeAt(0))];
const PING = 0x1e;

async function enter(protocol: GameProtocol) {
  const events = { onStateChange: vi.fn(), onDisconnect: vi.fn(), onLoginError: vi.fn() };
  const client = new GameClient('ws://proxy', events, protocol);
  return { client, socket: await select(client), events };
}
/** Into the game with this client, the first time or after a lost connection. */
async function select(client: GameClient) {
  // @ts-expect-error driving private state for the test
  client.state = 'character_list';
  // @ts-expect-error seeding the account login() would have stored
  client.account = '1';
  const selecting = client.selectCharacter({ name: 'Trinity', worldName: 'W', worldIp: '127.0.0.1', worldPort: 1 });
  const socket = FakeSocket.last;
  socket.onopen?.();
  await selecting;
  return socket;
}

beforeEach(() => { vi.useFakeTimers(); vi.stubGlobal('WebSocket', FakeSocket); });
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

describe('why the connection ended', () => {
  it('does not call a login it cannot send an outage', async () => {
    const protocol = new GameProtocol(), events = { onLoginError: vi.fn() };
    vi.spyOn(protocol.login, 'buildLoginRequest').mockImplementation(() => { throw new Error('too long'); });
    const client = new GameClient('ws://proxy', events, protocol);
    await client.login('1', 'x'.repeat(500));
    expect(client.getState()).toBe('disconnected');
    expect(client.failure).toMatchObject({ refusal: 'final' });
    expect(events.onLoginError).toHaveBeenCalledOnce();
  });

  it('keeps the proxy close code of a refused game login', async () => {
    const { client, socket, events } = await enter(new GameProtocol());
    socket.onclose?.({ code: 1013, reason: 'limit' });
    expect(client.failure).toMatchObject({ refusal: 'turnedAway' });
    expect(events.onLoginError).toHaveBeenCalledWith(client.failure!.text);
  });

  it('prefers the reason the server sent during play over the close that follows', async () => {
    const { client, socket } = await enter(new GameProtocol());
    socket.frame(PING);
    socket.frame(0x14, ...text('You are already logged in.'));
    socket.onclose?.({ code: 1006, reason: '' });
    expect(client.failure).toEqual({ text: 'You are already logged in.', refusal: 'final' });
  });

  it('classifies a refusal through the protocol and defaults to final', async () => {
    const jamera = await enter(new JameraGameProtocol());
    jamera.socket.frame(0x14, ...text('You are already logged in.'));
    expect(jamera.client.failure?.refusal).toBe('later');
    const plain = await enter(new GameProtocol());
    plain.socket.frame(0x14, ...text('You are already logged in.'));
    expect(plain.client.failure?.refusal).toBe('final');
  });
});

describe('too many tries', () => {
  async function refusedLogin(protocol: GameProtocol) {
    const events = { onLoginError: vi.fn() }, client = new GameClient('ws://proxy', events, protocol);
    const attempt = client.login('1', 'mock'), socket = FakeSocket.last;
    socket.onopen?.();
    await attempt;
    return { client, socket, events };
  }

  it('adds how long the block of the server lasts, which its message leaves out', async () => {
    const { client, socket, events } = await refusedLogin(new JameraGameProtocol());
    socket.frame(0x0a, ...text('Too many connections attempts from this IP. Try again later.'));
    expect(client.failure).toEqual({
      text: 'Too many connections attempts from this IP. Try again later. Wait about 1 minute.', refusal: 'blocked',
    });
    expect(events.onLoginError).toHaveBeenCalledWith(client.failure!.text);
    expect(new Protocol86().login.blockMinutes).toBe(5);
  });

  it('leaves every other refusal in the words of the server', async () => {
    const { client, socket } = await refusedLogin(new JameraGameProtocol());
    socket.frame(0x0a, ...text('Your IP is banished!'));
    expect(client.failure).toEqual({ text: 'Your IP is banished!', refusal: 'final' });
  });

  it('shows the wait the proxy names when it turns a login away', async () => {
    const { client, socket } = await refusedLogin(new GameProtocol());
    socket.onclose?.({ code: 1013, reason: 'too many logins, wait a minute' });
    expect(client.failure).toEqual({ text: 'Too many logins, wait a minute.', refusal: 'turnedAway' });
  });
});

describe('problem reports', () => {
  it.each([['Account name or password is not correct.', 0], ['Your IP address is banned.', 1]])('%s', async (message, reports) => {
    const client = new GameClient('ws://proxy', {}, new GameProtocol());
    const before = diagnosticsCount();
    const attempt = client.login('1', 'mock');
    const socket = FakeSocket.last;
    socket.onopen?.();
    await attempt;
    socket.frame(0x0a, ...text(message));
    expect(client.failure?.text).toBe(message);
    expect(diagnosticsCount() - before).toBe(reports);
  });
});

describe('8.6 refusals', () => {
  it.each([
    'You are already logging in.',
    'You are already logged in.',
    'Character data is still being saved. Please try again in a few seconds.',
    'Login timed out waiting for save to complete.',
    'The game is just going down.\nPlease try again later.',
    'Server is currently closed.\nPlease try again later.',
    'Gameworld is starting up. Please wait.',
    'Gameworld is under maintenance. Please re-connect in a while.', // The game server's text.
    'Gameworld is under maintenance.\nPlease re-connect in a while.', // The login server's.
    'You may only login with one character\nof your account at the same time.',
  ])('%s passes by itself', (message) => { expect(classifyRefusal(message)).toBe('later'); });

  it('stops for the login block and for everything else', () => {
    expect(classifyRefusal('Too many failed login attempts. Please try again later.')).toBe('blocked');
    expect(classifyRefusal('Account name or password is not correct.')).toBe('final');
    expect(classifyRefusal('Your account has been banned until tomorrow.')).toBe('final');
  });
});

describe('refusals of the Canary server', () => {
  const canary = resolveProtocolProfile('860-canary').createGameProtocol().login.classifyRefusal!;
  const TOO_OFTEN = 'Too many login attempts for this account. Please wait a few seconds and try again.';

  it('knows its limit for each account, which the other 8.60 server does not have', () => {
    expect(canary(TOO_OFTEN)).toBe('turnedAway');
    expect(classifyRefusal(TOO_OFTEN)).toBe('final');
  });
  it('shows that text from the login port and from the game port', async () => {
    const profile = () => resolveProtocolProfile('860-canary').createGameProtocol();
    const read = profile().login;
    const packet = (...bytes: number[]) => new InputPacket(new Uint8Array(bytes).buffer);
    const refused = read.parseLoginResponse(packet(0x0b, ...text(TOO_OFTEN)));
    expect(read.isLoginError(refused) && refused.message).toBe(TOO_OFTEN);
    expect(read.readGameLoginRefusal(packet(0x14, ...text(TOO_OFTEN)))).toBe(TOO_OFTEN);
  });
  it('knows that the lost character is still online, whatever number of characters it allows', () => {
    expect(canary('You may only login with 1 character\nof your account at the same time.')).toBe('later');
    expect(canary('You may only login with 2 characters\nof your account at the same time.')).toBe('later');
  });
  it('does not take a character back that another device has now (#983)', async () => {
    const { client, socket } = await enter(Object.assign(new GameProtocol(), { login: { ...new GameProtocol().login, classifyRefusal: canary } }));
    socket.frame(PING);
    const taken = 'You are already connected through another client. Please use only one client at a time!';
    socket.frame(0x14, ...text(taken));
    socket.onclose?.({ code: 1006, reason: '' });
    expect(client.failure).toEqual({ text: taken, refusal: 'blocked' });
  });
  it('leaves it to the player when another kind of client has the character', () => {
    expect(canary('This character is already online using client version 13.40. Please log out from that client before switching to version 8.60.')).toBe('final');
  });
  it('sorts everything else as 8.60 does', () => {
    expect(canary('The game is just going down.\nPlease try again later.')).toBe('later');
    expect(canary('Your character has been namelocked.')).toBe('final');
    expect(canary('You can only have one character from your account outside of a protection zone.')).toBe('final');
  });
});

describe('a login that is never answered (#1024)', () => {
  it('ends after 15 seconds when the character list does not come', async () => {
    const events = { onLoginError: vi.fn() }, client = new GameClient('ws://proxy', events, new GameProtocol());
    const login = client.login('1', 'secret');
    FakeSocket.last.onopen?.();
    await login;
    vi.advanceTimersByTime(14_999);
    expect(client.getState()).toBe('logging_in');
    vi.advanceTimersByTime(1);
    expect(client.getState()).toBe('disconnected');
    expect(client.failure).toEqual({ text: 'The server does not answer.', refusal: 'later' });
    expect(events.onLoginError).toHaveBeenCalledOnce();
  });

  it('ends after 15 seconds when the line does not even open', () => {
    const client = new GameClient('ws://proxy', {}, new GameProtocol());
    void client.login('1', 'secret');
    vi.advanceTimersByTime(15_000);
    expect(client.failure?.refusal).toBe('later');
  });

  it('ends after 15 seconds without a first picture of the game, and not once it is there', async () => {
    const waiting = await enter(new GameProtocol());
    vi.advanceTimersByTime(15_000);
    expect(waiting.client.failure).toEqual({ text: 'The server does not answer.', refusal: 'later' });
    const playing = await enter(new GameProtocol());
    playing.socket.frame(0x0a);
    vi.advanceTimersByTime(60_000);
    expect(playing.client.getState()).toBe('in_game');
  });
});

describe('silent connections', () => {
  const quick = () => new GameProtocol({ silenceTimeoutMs: 15_000 });

  it('is on for 8.6 and off for 7.6', () => {
    expect(DEFAULT_86_CONFIG.silenceTimeoutMs).toBe(15_000);
    expect(new GameProtocol().config.silenceTimeoutMs).toBeUndefined();
  });

  it('ends a session whose pings stop', async () => {
    const { client, socket, events } = await enter(quick());
    for (let i = 0; i < 12; i++) { socket.frame(PING); vi.advanceTimersByTime(5000); }
    expect(client.getState()).toBe('in_game');
    vi.advanceTimersByTime(15_000);
    expect(client.getState()).toBe('disconnected');
    expect(client.failure?.text).toContain('stopped answering');
    expect(events.onDisconnect).toHaveBeenCalledTimes(1);
  });

  it('does not count the proxy latency replies as the server answering', async () => {
    const { client, socket } = await enter(quick());
    socket.frame(PING);
    for (let i = 0; i < 7; i++) {
      vi.advanceTimersByTime(3000);
      socket.onmessage?.({ data: '{"pong":1}' });
    }
    expect(client.getState()).toBe('disconnected');
  });

  it('notices a line that dies before the first ping of the first session (#1024)', async () => {
    const { client, socket } = await enter(quick());
    socket.frame(0x0a);
    vi.advanceTimersByTime(18_000);
    expect(client.getState()).toBe('disconnected');
    expect(client.failure?.text).toContain('stopped answering');
  });

  it('notices a connection that dies right after a reconnect, before its first ping', async () => {
    const { client, socket } = await enter(quick());
    socket.frame(PING);
    socket.onclose?.({ code: 1006, reason: '' });
    expect(client.getState()).toBe('disconnected');
    (await select(client)).frame(0x0a);
    expect(client.getState()).toBe('in_game');
    vi.advanceTimersByTime(18_000);
    expect(client.getState()).toBe('disconnected');
    expect(client.failure?.text).toContain('stopped answering');
  });

  it('survives a device that slept: one late check is not a silence', async () => {
    const { client, socket } = await enter(quick());
    socket.frame(PING);
    vi.setSystemTime(Date.now() + 3_600_000);
    vi.advanceTimersByTime(3000);
    expect(client.getState()).toBe('in_game');
  });

  it('keepalives are not player actions', async () => {
    const { client, socket } = await enter(quick());
    socket.frame(PING);
    client.ping();
    client.send(client.getProtocol().actions.buildFightModes(2, false, true), false);
    expect(client.lastActionAt).toBe(0);
    client.send(client.getProtocol().actions.buildLogout());
    expect(client.lastActionAt).toBe(Date.now());
  });
});

describe('asking whether the line still lives (#1221)', () => {
  const ASK = 0x1d;
  async function back(config: ConstructorParameters<typeof GameProtocol>[0]) {
    const game = await enter(new GameProtocol(config));
    game.socket.frame(PING);
    const send = vi.spyOn(game.socket, 'send'), waiting = vi.fn();
    game.client.checkLine(waiting);
    return { ...game, send, waiting };
  }

  it('asks once and goes on when the server answers', async () => {
    const { client, socket, send, waiting } = await back({ pingRequest: ASK });
    vi.advanceTimersByTime(250);
    expect(send).toHaveBeenCalledOnce();
    vi.advanceTimersByTime(300);
    socket.frame(PING);
    vi.advanceTimersByTime(60_000);
    expect(client.getState()).toBe('in_game');
    expect(waiting).not.toHaveBeenCalledWith(true);
  });

  it('ends a dead line within five seconds, whatever had still been under way to the page', async () => {
    const { client, socket, waiting } = await back({ pingRequest: ASK });
    vi.advanceTimersByTime(100);
    socket.frame(PING); // From before the pause.
    vi.advanceTimersByTime(1000);
    expect(waiting).toHaveBeenLastCalledWith(true);
    vi.advanceTimersByTime(4000);
    expect(client.getState()).toBe('disconnected');
    expect(client.failure?.text).toBe('The server stopped answering.');
    expect(waiting).toHaveBeenLastCalledWith(false);
  });

  it('waits for the next ping of a server that takes no question', async () => {
    const { client, socket, send } = await back({});
    vi.advanceTimersByTime(8000);
    expect(send).not.toHaveBeenCalled();
    expect(client.getState()).toBe('in_game');
    socket.frame(PING);
    vi.advanceTimersByTime(60_000);
    expect(client.getState()).toBe('in_game');
  });

  it('sends nothing for the windows of the last session', async () => {
    const { client, socket } = await back({ pingRequest: ASK });
    const send = vi.spyOn(socket, 'send');
    send.mockClear();
    let sent = true;
    client.quietly(() => { sent = client.send(new OutputPacket()); });
    expect(sent).toBe(false);
    expect(send).not.toHaveBeenCalled();
  });

  it('starts anew after another pause, and leaves a session alone that is over', async () => {
    const { client, socket, waiting } = await back({ pingRequest: ASK });
    vi.advanceTimersByTime(3500);
    client.checkLine(waiting);
    vi.advanceTimersByTime(3500);
    expect(client.getState()).toBe('in_game');
    socket.onclose?.({ code: 1006, reason: '' });
    waiting.mockClear();
    client.checkLine(waiting);
    vi.advanceTimersByTime(60_000);
    expect(waiting).not.toHaveBeenCalled();
  });
});
