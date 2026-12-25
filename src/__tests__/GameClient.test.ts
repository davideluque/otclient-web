import { diagnosticsText } from '../lib/diagnostics';
import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import { GameClient } from '../lib/net/common/GameClient';
import { Connection } from '../lib/net/common/Connection';
import { GameProtocol } from '../lib/net/7.6/GameProtocol';
import { OutputPacket } from '../lib/net/common/OutputPacket';
import { InputPacket } from '../lib/net/common/InputPacket';
import { createFrameCodec, type FrameBytes } from '../lib/net/common/frameCodec';
import type { XteaKey } from '../lib/net/common/xtea';
import type { GameProtocol as GameProtocolSpec } from '../lib/net/common/types';

class MockWebSocket {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSED = 3;
  static instances: MockWebSocket[] = [];

  readonly url: string;
  binaryType: BinaryType = 'blob';
  readyState = MockWebSocket.CONNECTING;
  closeCount = 0;
  sent: unknown[] = [];
  onopen: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onclose: ((event: CloseEvent) => void) | null = null;
  onmessage: ((event: MessageEvent) => void) | null = null;

  constructor(url: string) {
    this.url = url;
    MockWebSocket.instances.push(this);
  }

  open(): void {
    this.readyState = MockWebSocket.OPEN;
    this.onopen?.();
  }

  close(): void {
    this.closeCount++;
    this.readyState = MockWebSocket.CLOSED;
  }

  emitClose(code = 1006, reason = ''): void {
    this.readyState = MockWebSocket.CLOSED;
    this.onclose?.({ code, reason } as CloseEvent);
  }

  send(data: unknown): void {
    this.sent.push(data);
  }
}

describe('GameClient.send', () => {
  it('throws when called before login (state: disconnected)', () => {
    const client = new GameClient('ws://test', {}, new GameProtocol());
    const packet = new OutputPacket();
    packet.addString('private message');
    expect(() => client.send(packet)).toThrow(/disconnected/);
    expect(JSON.parse(diagnosticsText()).at(-1)).toMatchObject({ level: 'error', message: 'Packet send failed' });
    expect(diagnosticsText()).not.toContain('private message');
  });

  it('throws when called during character_list (no gameConn yet)', () => {
    const client = new GameClient('ws://test', {}, new GameProtocol());
    // @ts-expect-error driving private state machine for the test
    client.state = 'character_list';
    expect(() => client.send(new OutputPacket())).toThrow(/character_list/);
  });
});

describe('Connection.connect', () => {
  beforeEach(() => {
    MockWebSocket.instances = [];
    vi.stubGlobal('WebSocket', MockWebSocket);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('replaces an existing socket without letting stale close events clear the new socket', async () => {
    const conn = new Connection('ws://proxy');

    const firstConnect = conn.connect('/login');
    const first = MockWebSocket.instances[0];
    first.open();
    await firstConnect;

    const secondConnect = conn.connect('/login');
    const second = MockWebSocket.instances[1];
    expect(first.closeCount).toBe(1);
    second.open();
    await secondConnect;

    first.emitClose();

    const packet = new OutputPacket();
    packet.addU8(0x1e);
    conn.send(packet);

    expect(first.sent).toHaveLength(0);
    expect(second.sent).toHaveLength(1);
  });
});

describe('Connection 7.6 framing is byte-identical to the pre-codec wire', () => {
  beforeEach(() => {
    MockWebSocket.instances = [];
    vi.stubGlobal('WebSocket', MockWebSocket);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  /** The framing Connection.send used before FrameCodec existed (encrypt = false). */
  function legacyFrame(payload: Uint8Array): Uint8Array {
    const frame = new Uint8Array(2 + payload.length);
    new DataView(frame.buffer).setUint16(0, payload.length, true);
    frame.set(payload, 2);
    return frame;
  }

  async function openConnection(protocol = new GameProtocol()) {
    const conn = new Connection('ws://proxy', protocol.config.framing);
    const connecting = conn.connect('/game');
    const socket = MockWebSocket.instances.at(-1)!;
    socket.open();
    await connecting;
    return { conn, socket };
  }

  it('sends the 7.6 game-login packet exactly as before', async () => {
    const protocol = new GameProtocol({ clientVersion: 761 });
    const { conn, socket } = await openConnection(protocol);
    const packet = protocol.login.buildGameLogin('123456', 'Trinity', 'secret');

    conn.send(packet);

    const sent = new Uint8Array(socket.sent[0] as ArrayBuffer);
    expect(sent).toEqual(legacyFrame(packet.toUint8Array()));
    // Pinned bytes, independent of any helper: opcode 0x0A, OS 2,
    // version 761, isGM 0, account, name, password.
    expect(Array.from(sent)).toEqual([
      0x1b, 0x00, // length 27
      0x0a, 0x02, 0x00, 0xf9, 0x02, 0x00,
      0x40, 0xe2, 0x01, 0x00,
      0x07, 0x00, ...Array.from('Trinity', (c) => c.charCodeAt(0)),
      0x06, 0x00, ...Array.from('secret', (c) => c.charCodeAt(0)),
    ]);
  });

  it('delivers incoming 8-byte-multiple frames verbatim', async () => {
    const { conn, socket } = await openConnection();
    const seen: number[][] = [];
    conn.setPacketHandler((p) => {
      const bytes: number[] = [];
      while (p.bytesLeft > 0) bytes.push(p.getU8());
      seen.push(bytes);
    });
    const payload = [0x0a, 1, 2, 3, 4, 5, 6, 7];
    socket.onmessage?.({ data: Uint8Array.of(8, 0, ...payload).buffer } as MessageEvent);
    expect(seen).toEqual([payload]);
  });
});

describe('GameClient xtea-checksum session', () => {
  const character = { name: 'Trinity', worldName: 'Jamera', worldIp: '127.0.0.1', worldPort: 7172 };

  beforeEach(() => {
    MockWebSocket.instances = [];
    vi.stubGlobal('WebSocket', MockWebSocket);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  /**
   * The 7.6 protocol with only the transport switched to xtea-checksum,
   * recording the key each login builder was handed. The 7.6 GameProtocol
   * itself refuses this framing, so the config is swapped on a copy.
   */
  function encryptingProtocol() {
    const base = new GameProtocol();
    const keys: { login?: XteaKey; game?: XteaKey } = {};
    const protocol: GameProtocolSpec = {
      ...base,
      registerWireSkips: () => {},
      config: { ...base.config, framing: 'xtea-checksum' },
      login: {
        ...base.login,
        buildLoginRequest: (account, password, xteaKey) => {
          keys.login = xteaKey;
          return base.login.buildLoginRequest(account, password);
        },
        buildGameLogin: (account, name, password, xteaKey) => {
          keys.game = xteaKey;
          return base.login.buildGameLogin(account, name, password);
        },
      },
    };
    return { base, protocol, keys };
  }

  function decodeSent(socket: MockWebSocket, index: number, key?: XteaKey): Uint8Array {
    const frame = new Uint8Array(socket.sent[index] as ArrayBuffer);
    const codec = createFrameCodec('xtea-checksum');
    if (key) codec.startEncryption(key);
    return codec.decode(frame.slice(2) as FrameBytes);
  }

  it('hands the game-login builder its key, sends that packet unencrypted, then encrypts', async () => {
    const { base, protocol, keys } = encryptingProtocol();
    const client = new GameClient('ws://proxy', {}, protocol);
    // @ts-expect-error driving private state for the test
    client.state = 'character_list';
    // @ts-expect-error seeding the retained credential for the test
    client.password = 'secret';
    // @ts-expect-error seeding the retained account for the test
    client.account = '42';
    const selecting = client.selectCharacter(character);
    const socket = MockWebSocket.instances.at(-1)!;
    socket.open();
    await selecting;

    expect(keys.game).toHaveLength(4);
    // Login packet: checksummed but plaintext (the key travels inside it).
    expect(decodeSent(socket, 0)).toEqual(base.login.buildGameLogin('42', 'Trinity', 'secret').toUint8Array());

    // Every later frame is encrypted with that same key.
    client.getDispatcher().dispatch(new InputPacket(Uint8Array.of(base.serverOpcodes.Ping).buffer));
    expect(decodeSent(socket, 1, keys.game)).toEqual(Uint8Array.of(base.clientOpcodes.Ping));
    // On the wire it is one XTEA block (U16 inner length + opcode + padding).
    expect(decodeSent(socket, 1)).toHaveLength(8);

    // Incoming frames are decrypted with it too.
    const server = createFrameCodec('xtea-checksum');
    server.startEncryption(keys.game!);
    const handled = vi.fn((p: InputPacket) => p.skip(p.bytesLeft));
    client.getDispatcher().on(0x0a, handled);
    socket.onmessage?.({ data: server.encode(Uint8Array.of(0x0a, 1, 2, 3)).buffer } as MessageEvent);
    expect(handled).toHaveBeenCalledTimes(1);
    expect(client.getState()).toBe('in_game');
  });

  it('drops an incoming frame whose checksum fails', async () => {
    const { protocol, keys } = encryptingProtocol();
    const client = new GameClient('ws://proxy', {}, protocol);
    // @ts-expect-error driving private state for the test
    client.state = 'character_list';
    // @ts-expect-error seeding the retained account for the test
    client.account = '42';
    const selecting = client.selectCharacter(character);
    const socket = MockWebSocket.instances.at(-1)!;
    socket.open();
    await selecting;

    const server = createFrameCodec('xtea-checksum');
    server.startEncryption(keys.game!);
    const bad = server.encode(Uint8Array.of(0x0a, 1, 2, 3));
    bad[2] ^= 0xff; // first checksum byte
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    socket.onmessage?.({ data: bad.buffer } as MessageEvent);
    warn.mockRestore();

    expect(client.getState()).toBe('entering_game');
    expect(JSON.parse(diagnosticsText()).at(-1)).toMatchObject({ message: 'Corrupt frame dropped' });
  });

  it('hands the login-request builder a key and encrypts the login socket after it', async () => {
    const { protocol, keys } = encryptingProtocol();
    const client = new GameClient('ws://proxy', {}, protocol);
    const logging = client.login('7', 'pw');
    const socket = MockWebSocket.instances.at(-1)!;
    socket.open();
    await logging;

    expect(keys.login).toHaveLength(4);
    expect(decodeSent(socket, 0)[0]).toBe(0x01);
    // @ts-expect-error reading private state for the test
    expect(client.loginConn.codec.encrypted).toBe(true);
  });

  it('passes no key to 7.6 builders and keeps the socket plain', async () => {
    const base = new GameProtocol();
    const buildGameLogin = vi.spyOn(base.login, 'buildGameLogin');
    const client = new GameClient('ws://proxy', {}, base);
    // @ts-expect-error driving private state for the test
    client.state = 'character_list';
    const selecting = client.selectCharacter(character);
    MockWebSocket.instances.at(-1)!.open();
    await selecting;

    expect(buildGameLogin.mock.calls[0][3]).toBeUndefined();
    // @ts-expect-error reading private state for the test
    expect(client.gameConn.codec.encrypted).toBe(false);
  });
});

describe('GameClient credential retention', () => {
  beforeEach(() => {
    MockWebSocket.instances = [];
    vi.stubGlobal('WebSocket', MockWebSocket);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('cancelling a connecting login discards its eventual socket-open event', async () => {
    const client = new GameClient('ws://proxy', {}, new GameProtocol());
    void client.login('1', 'mock');
    const pending = MockWebSocket.instances.at(-1)!;
    client.disconnect();
    pending.open();
    await Promise.resolve();
    expect(client.getState()).toBe('disconnected');
    expect(pending.sent).toEqual([]);
    expect(MockWebSocket.instances).toHaveLength(1);
  });

  it('ignores a failed game socket closing after the replacement login starts', async () => {
    const client = new GameClient('ws://proxy', {}, new GameProtocol());
    // @ts-expect-error drive a pending character selection
    client.state = 'character_list';
    const selecting = client.selectCharacter({name:'Trinity', worldName:'Mock', worldIp:'127.0.0.1', worldPort:7172});
    const old = MockWebSocket.instances.at(-1)!;
    old.open();
    await selecting;
    old.onmessage?.({data: Uint8Array.of(1,0,0x1e).buffer} as MessageEvent);
    old.onerror?.();
    expect(client.getState()).toBe('disconnected');
    void client.login('1', 'mock');
    old.emitClose();
    expect(client.getState()).toBe('logging_in');
  });

  it('drops the stored password once the game login packet is sent', async () => {
    const client = new GameClient('ws://proxy', {}, new GameProtocol());
    // @ts-expect-error driving private state for the test
    client.state = 'character_list';
    // @ts-expect-error seeding the account login() would have stored
    client.account = '1';
    // @ts-expect-error seeding the credentials login() would have stored
    client.password = 'hunter2';

    const selecting = client.selectCharacter({
      name: 'Trinity', worldName: 'Jamera', worldIp: '127.0.0.1', worldPort: 7172,
    });
    MockWebSocket.instances.at(-1)!.open();
    await selecting;

    expect(client.getState()).toBe('entering_game'); // the server may still queue the character
    MockWebSocket.instances.at(-1)!.onmessage?.({data: Uint8Array.of(1,0,0x1e).buffer} as MessageEvent);
    expect(client.getState()).toBe('in_game');
    // @ts-expect-error reading private state for the test
    expect(client.password).toBe('');
  });

  it('allows login retry if the socket closes before the list, and keeps a received list', async () => {
    const onLoginError = vi.fn();
    const client = new GameClient('ws://proxy', {onLoginError}, new GameProtocol());
    const attempt = client.login('1', 'mock');
    const socket = MockWebSocket.instances.at(-1)!;
    socket.open();
    await attempt;
    socket.emitClose();
    expect(client.getState()).toBe('disconnected');
    expect(onLoginError).toHaveBeenCalledOnce();
    expect(JSON.parse(diagnosticsText()).at(-1)?.message).toBe('Connection unavailable');

    const retry = client.login('1', 'mock');
    const second = MockWebSocket.instances.at(-1)!;
    second.open();
    await retry;
    // An empty character list with zero premium days is still a valid response.
    second.onmessage?.({data: Uint8Array.of(4,0,0x64,0,0,0).buffer} as MessageEvent);
    second.emitClose();
    expect(client.getState()).toBe('character_list');
    expect(onLoginError).toHaveBeenCalledOnce();
  });

  it('reports a disconnect reason after reaching disconnected, and none without one', () => {
    const order: string[] = [];
    const client = new GameClient('ws://proxy', {
      onStateChange: (state) => order.push(state),
      onLoginError: (msg) => order.push(msg),
    }, new GameProtocol());
    client.disconnect();
    client.disconnect('The server removed your character.');
    expect(order).toEqual(['disconnected', 'disconnected', 'The server removed your character.']);
  });

  it('drops the stored password on any transition to disconnected', () => {
    const client = new GameClient('ws://proxy', {}, new GameProtocol());
    // @ts-expect-error seeding private state for the test
    client.password = 'hunter2';

    client.disconnect();

    // @ts-expect-error reading private state for the test
    expect(client.password).toBe('');
  });
});

describe('GameClient.getProtocol', () => {
  it('returns the injected protocol instance', () => {
    const protocol = new GameProtocol();
    const client = new GameClient('ws://test', {}, protocol);
    expect(client.getProtocol()).toBe(protocol);
  });
});

describe('GameClient auto-pong', () => {
  it('responds to server Ping (0x1E) with a client Pong on the game socket', () => {
    const protocol = new GameProtocol();
    const client = new GameClient('ws://test', {}, protocol);

    // Stub the game socket with a send-capture mock; the real Connection
    // would require a live WS and isn't available in this env anyway.
    const send = vi.fn();
    // @ts-expect-error driving private state for the test
    client.gameConn = { send };

    // Server-sent Ping packet: one byte, the opcode itself.
    const pingFromServer = new InputPacket(new Uint8Array([protocol.serverOpcodes.Ping]).buffer);
    client.getDispatcher().dispatch(pingFromServer);

    expect(send).toHaveBeenCalledTimes(1);
    // Encryption is the connection's codec state, not a per-send flag.
    expect(send.mock.calls[0]).toHaveLength(1);
    const [packet] = send.mock.calls[0];
    expect(packet).toBeInstanceOf(OutputPacket);
    expect((packet as OutputPacket).toUint8Array()[0]).toBe(protocol.clientOpcodes.Ping);
  });

  it('no-ops if gameConn is not set yet (Ping arrives before selectCharacter completes)', () => {
    const protocol = new GameProtocol();
    const client = new GameClient('ws://test', {}, protocol);

    const pingFromServer = new InputPacket(new Uint8Array([protocol.serverOpcodes.Ping]).buffer);
    // Should not throw even though gameConn is null.
    expect(() => client.getDispatcher().dispatch(pingFromServer)).not.toThrow();
  });
});

describe('GameClient.selectCharacter', () => {
  it('routes the game-phase Connection through the constructor proxyUrl, not character.worldIp', () => {
    // Regression guard: previously the game phase derived its URL from
    // `character.worldIp` (the OT server's view of itself), which in a
    // browser via WS proxy is never reachable — Docker bridge IPs,
    // private LAN IPs, etc. The fix routes the game phase through the
    // same proxy as login; this test would catch any re-introduction.
    const proxy = 'ws://my-proxy:8090';
    const client = new GameClient(proxy, {}, new GameProtocol());
    // @ts-expect-error driving the state machine for the test
    client.state = 'character_list';

    const character = {
      name: 'Trinity',
      worldName: 'Jamera',
      worldIp: '192.0.2.3',
      worldPort: 7172,
    };
    // selectCharacter creates gameConn synchronously, then awaits
    // gameConn.connect('/game') which rejects in this test env. We
    // don't care about the rejection — only that gameConn was
    // constructed with the proxy URL, not a derived `ws://${worldIp}…`.
    void client.selectCharacter(character).catch(() => {});

    // @ts-expect-error reading private fields for the test
    const conn = client.gameConn;
    expect(conn).not.toBeNull();
    // @ts-expect-error Connection.proxyUrl is private
    expect(conn.proxyUrl).toBe(proxy);
    // @ts-expect-error confirming the docker-internal worldIp didn't leak
    expect(conn.proxyUrl).not.toContain(character.worldIp);
  });
});

describe('Connection malformed-packet resilience', () => {
  beforeEach(() => {
    MockWebSocket.instances = [];
    vi.stubGlobal('WebSocket', MockWebSocket);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function frame(...payload: number[]): Uint8Array {
    return new Uint8Array([payload.length & 0xff, payload.length >> 8, ...payload]);
  }

  it('drops a frame whose handler overreads (ParseError) and still delivers the next frame', async () => {
    const conn = new Connection('ws://proxy');
    const seen: number[] = [];
    conn.setPacketHandler((p) => {
      const opcode = p.getU8();
      seen.push(opcode);
      if (opcode === 0x01) p.getU32(); // overread: frame only has 1 byte
    });

    const connecting = conn.connect('/login');
    const ws = MockWebSocket.instances[0];
    ws.open();
    await connecting;

    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    // Two frames in one WS message: the malformed 0x01, then a valid 0x02.
    const data = new Uint8Array([...frame(0x01), ...frame(0x02)]);
    ws.onmessage?.({ data: data.buffer } as MessageEvent);
    warn.mockRestore();

    expect(seen).toEqual([0x01, 0x02]);
  });
});

describe('GameClient game-login admission', () => {
  const character = { name: 'Trinity', worldName: 'Jamera', worldIp: '127.0.0.1', worldPort: 7172 };

  beforeEach(() => {
    MockWebSocket.instances = [];
    vi.stubGlobal('WebSocket', MockWebSocket);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function frame(payload: number[]): MessageEvent {
    return { data: Uint8Array.of(payload.length & 0xff, payload.length >> 8, ...payload).buffer } as MessageEvent;
  }

  function refusal(reason: string): number[] {
    return [0x14, reason.length & 0xff, reason.length >> 8, ...Array.from(reason, (ch) => ch.charCodeAt(0))];
  }

  async function enterGame(events: ConstructorParameters<typeof GameClient>[1]) {
    const client = new GameClient('ws://proxy', events, new GameProtocol());
    // @ts-expect-error driving private state for the test
    client.state = 'character_list';
    // @ts-expect-error seeding the account login() would have stored
    client.account = '1';
    const selecting = client.selectCharacter(character);
    const socket = MockWebSocket.instances.at(-1)!;
    socket.open();
    await selecting;
    return { client, socket };
  }

  it('reports a server refusal, stays out of the world and allows a fresh login', async () => {
    const states: string[] = [];
    const onLoginError = vi.fn();
    const onDisconnect = vi.fn();
    const handled = vi.fn();
    const reason = 'Server is closed to maintenance.';
    const { client, socket } = await enterGame({ onStateChange: (s) => states.push(s), onLoginError, onDisconnect });
    client.getDispatcher().on(0x14, handled);

    socket.onmessage?.(frame(refusal(reason)));

    expect(onLoginError).toHaveBeenCalledExactlyOnceWith(reason);
    expect(client.getState()).toBe('disconnected');
    expect(states).not.toContain('in_game');
    expect(handled).not.toHaveBeenCalled();
    expect(socket.closeCount).toBe(1);
    expect(JSON.parse(diagnosticsText()).at(-1)).toMatchObject({ level: 'error', message: 'Game login refused' });
    expect(diagnosticsText()).not.toContain(reason);

    // The server's close after the refusal must not surface a second event.
    socket.emitClose();
    expect(onDisconnect).not.toHaveBeenCalled();

    const retry = client.login('1', 'mock');
    MockWebSocket.instances.at(-1)!.open();
    await retry;
    expect(client.getState()).toBe('logging_in');
  });

  it('enters the world on the first admitted frame before dispatching it', async () => {
    const seenState: string[] = [];
    const { client, socket } = await enterGame({});
    client.getDispatcher().on(0x0a, (p) => { seenState.push(client.getState()); p.skip(p.bytesLeft); });

    socket.onmessage?.(frame([0x0a, 1, 0, 0, 0x10, 0x32, 0, 0]));

    expect(seenState).toEqual(['in_game']);
    expect(client.getState()).toBe('in_game');
  });
});

describe('GameClient proxy probe', () => {
  beforeEach(() => {
    MockWebSocket.instances = [];
    vi.stubGlobal('WebSocket', MockWebSocket);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const char = { name: 'Trinity', worldName: 'Test', worldIp: '127.0.0.1', worldPort: 7172 };

  async function enter(probe?: Parameters<GameClient['setProxyProbe']>[0], config = {}) {
    const client = new GameClient('ws://proxy', {}, new GameProtocol(config));
    if (probe) client.setProxyProbe(probe);
    // @ts-expect-error driving private state for the test
    client.state = 'character_list';
    // @ts-expect-error a number, or the login packet cannot be built
    client.account = '1';
    const selecting = client.selectCharacter(char);
    const socket = MockWebSocket.instances.at(-1)!;
    socket.open();
    await selecting;
    return socket;
  }

  it('opts the game socket in and routes text frames to the probe, not the packet parser', async () => {
    const probe = { attach: vi.fn(), receive: vi.fn(), detach: vi.fn(), heardPing: vi.fn() };
    const socket = await enter(probe);
    expect(socket.url).toBe('ws://proxy/game?probe=1');
    socket.onmessage?.({ data: '{"probe":1,"connectMs":1}' } as MessageEvent);
    expect(probe.receive).toHaveBeenCalledExactlyOnceWith('{"probe":1,"connectMs":1}');
    const send = probe.attach.mock.calls[0][0] as (text: string) => boolean;
    expect(send('{"ping":1}')).toBe(true);
    expect(socket.sent.at(-1)).toBe('{"ping":1}');
  });

  it('tells the probe where a ping ended in the stream, and asks only a server that answers', async () => {
    const probe = { attach: vi.fn(), receive: vi.fn(), detach: vi.fn(), heardPing: vi.fn() };
    let socket = await enter(probe);
    expect(probe.attach.mock.calls[0][1]).toBeUndefined();

    socket = await enter(probe, { pingRequest: 0x1d });
    const ask = probe.attach.mock.calls[1][1] as () => boolean;
    expect(ask()).toBe(false); // Not in the game yet.
    const bytes = (...data: number[]) => socket.onmessage?.({ data: Uint8Array.from(data).buffer } as MessageEvent);
    bytes(1, 0, 0x1e, 3, 0);
    expect(probe.heardPing.mock.calls).toEqual([[3]]);
    bytes(0x82, 215, 215, 1); // World light, then half of a ping.
    bytes(0, 0x1e);
    expect(probe.heardPing.mock.calls).toEqual([[3], [11]]);
    expect(ask()).toBe(true);
    expect([...new Uint8Array(socket.sent.at(-1) as ArrayBuffer)]).toEqual([1, 0, 0x1d]);
  });

  it('leaves the URL alone and ignores stray text frames without a probe', async () => {
    const socket = await enter();
    expect(socket.url).toBe('ws://proxy/game');
    expect(() => socket.onmessage?.({ data: 'hello' } as MessageEvent)).not.toThrow();
  });
});
