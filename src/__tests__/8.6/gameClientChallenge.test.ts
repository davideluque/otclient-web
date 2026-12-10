import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GameClient } from '../../lib/net/common/GameClient';
import { GameProtocol } from '../../lib/net/8.6/GameProtocol';
import { InputPacket } from '../../lib/net/common/InputPacket';
import { createFrameCodec, type FrameBytes } from '../../lib/net/common/frameCodec';
import type { XteaKey } from '../../lib/net/common/xtea';
import { bytes, rsaDecryptBlock, TEST_RSA_MODULUS } from './fixtures';

class FakeSocket {
  static readonly OPEN = 1;
  static readonly CLOSED = 3;
  static instances: FakeSocket[] = [];
  binaryType: BinaryType = 'blob';
  readyState = 0;
  sent: ArrayBuffer[] = [];
  onopen: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onclose: (() => void) | null = null;
  onmessage: ((event: MessageEvent) => void) | null = null;
  readonly url: string;
  constructor(url: string) { this.url = url; FakeSocket.instances.push(this); }
  open(): void { this.readyState = FakeSocket.OPEN; this.onopen?.(); }
  close(): void { this.readyState = FakeSocket.CLOSED; }
  send(data: ArrayBuffer): void { this.sent.push(data); }
  receive(frame: Uint8Array): void { this.onmessage?.({ data: frame.slice().buffer } as MessageEvent); }
}

const character = { name: 'Trinity', worldName: 'Forgotten', worldIp: '127.0.0.1', worldPort: 7172 };

/** The server's side of one socket: unwrap client frames, wrap its own. */
function serverCodec() {
  return createFrameCodec('xtea-checksum');
}
function unwrap(frame: ArrayBuffer, key?: XteaKey): Uint8Array {
  const codec = createFrameCodec('xtea-checksum');
  if (key) codec.startEncryption(key);
  return codec.decode(new Uint8Array(frame).slice(2) as FrameBytes);
}
/** The plaintext of a login packet's RSA block, read like the server does. */
function rsaPlain(packet: Uint8Array, headerLength: number): InputPacket {
  return new InputPacket(rsaDecryptBlock(packet.subarray(headerLength)).slice().buffer);
}

// ProtocolGame::onConnect (protocolgame.cpp:1369-1394), payload after the checksum.
const CHALLENGE = bytes((o) => { o.addU16(6); o.addU8(0x1f); o.addU32(0x12345678); o.addU8(0x9a); });

describe('GameClient with the 8.6 game-login challenge', () => {
  beforeEach(() => {
    FakeSocket.instances = [];
    vi.stubGlobal('WebSocket', FakeSocket);
  });
  afterEach(() => vi.unstubAllGlobals());

  function enteringClient(events = {}) {
    const client = new GameClient('ws://proxy', events, new GameProtocol({ rsaModulus: TEST_RSA_MODULUS }));
    // @ts-expect-error driving private state for the test
    client.state = 'character_list';
    // @ts-expect-error seeding the retained credentials for the test
    client.account = 'tester';
    // @ts-expect-error seeding the retained credentials for the test
    client.password = 'secret';
    return client;
  }

  it('sends nothing until the challenge arrives, then echoes it and switches to XTEA', async () => {
    const client = enteringClient();
    const selecting = client.selectCharacter(character);
    const socket = FakeSocket.instances.at(-1)!;
    socket.open();
    await selecting;
    expect(socket.sent).toHaveLength(0);
    expect(client.getState()).toBe('entering_game');

    socket.receive(serverCodec().encode(CHALLENGE));
    expect(socket.sent).toHaveLength(1);

    // Frame 0: checksummed, not encrypted (the key travels inside it).
    const login = unwrap(socket.sent[0]);
    expect([...login.subarray(0, 5)]).toEqual([0x0a, 2, 0, 0x5c, 0x03]); // 0x0A, OS 2, 860
    const block = rsaPlain(login, 5);
    expect(block.getU8()).toBe(0);
    const key: XteaKey = [block.getU32(), block.getU32(), block.getU32(), block.getU32()];
    block.skip(1);
    expect([block.getString(), block.getString(), block.getString()]).toEqual(['tester', 'Trinity', 'secret']);
    expect(block.getU32()).toBe(0x12345678);
    expect(block.getU8()).toBe(0x9a);

    // The server's next frame is encrypted with that key: self appear admits the client.
    const server = serverCodec();
    server.startEncryption(key);
    const seen = vi.fn((p: InputPacket) => p.skip(p.bytesLeft));
    client.getDispatcher().on(0x0a, seen);
    socket.receive(server.encode(bytes((o) => { o.addU8(0x0a); o.addU32(0x10000001); o.addU16(0x32); o.addU8(0); })));
    expect(seen).toHaveBeenCalledTimes(1);
    expect(client.getState()).toBe('in_game');

    // Our pong is encrypted with the same key.
    client.getDispatcher().dispatch(new InputPacket(Uint8Array.of(0x1e).buffer));
    expect([...unwrap(socket.sent[1], key)]).toEqual([0x1e]);
  });

  it('handles a challenge that arrives in the same task as the socket opening', async () => {
    const client = enteringClient();
    const selecting = client.selectCharacter(character);
    const socket = FakeSocket.instances.at(-1)!;
    socket.open();
    socket.receive(serverCodec().encode(CHALLENGE));
    await selecting;
    expect(socket.sent).toHaveLength(1);
  });

  it('gives up when the first frame is not a challenge', async () => {
    const onLoginError = vi.fn();
    const client = enteringClient({ onLoginError });
    const selecting = client.selectCharacter(character);
    const socket = FakeSocket.instances.at(-1)!;
    socket.open();
    await selecting;
    socket.receive(serverCodec().encode(bytes((o) => { o.addU8(0x14); o.addString('nope'); })));
    expect(socket.sent).toHaveLength(0);
    expect(client.getState()).toBe('disconnected');
    expect(onLoginError).toHaveBeenCalledWith('The game server did not send a login challenge.');
  });

  it('reports a game refusal sent after the challenge (disconnectClient :1400)', async () => {
    const onLoginError = vi.fn();
    const client = enteringClient({ onLoginError });
    const selecting = client.selectCharacter(character);
    const socket = FakeSocket.instances.at(-1)!;
    socket.open();
    await selecting;
    socket.receive(serverCodec().encode(CHALLENGE));
    const block = rsaPlain(unwrap(socket.sent[0]), 5);
    block.skip(1);
    const key: XteaKey = [block.getU32(), block.getU32(), block.getU32(), block.getU32()];
    const server = serverCodec();
    server.startEncryption(key);
    socket.receive(server.encode(bytes((o) => { o.addU8(0x14); o.addString('Account name or password is not correct.'); })));
    expect(onLoginError).toHaveBeenCalledWith('Account name or password is not correct.');
    expect(client.getState()).toBe('disconnected');
  });

  it('logs in on the login port: RSA request, then an encrypted character list', async () => {
    const onCharacterList = vi.fn();
    const client = new GameClient('ws://proxy', { onCharacterList }, new GameProtocol({ rsaModulus: TEST_RSA_MODULUS }));
    const logging = client.login('tester', 'secret');
    const socket = FakeSocket.instances.at(-1)!;
    socket.open();
    await logging;
    const request = unwrap(socket.sent[0]);
    expect(request[0]).toBe(0x01);
    const block = rsaPlain(request, 17);
    block.skip(1);
    const key: XteaKey = [block.getU32(), block.getU32(), block.getU32(), block.getU32()];
    expect([block.getString(), block.getString()]).toEqual(['tester', 'secret']);

    // protocollogin.cpp:454-580: the reply is XTEA-encrypted (:734).
    const server = serverCodec();
    server.startEncryption(key);
    socket.receive(server.encode(bytes((o) => {
      o.addU8(0x64); o.addU8(1);
      o.addString('Trinity'); o.addString('Forgotten'); o.addBytes(Uint8Array.of(127, 0, 0, 1)); o.addU16(7172);
      o.addU16(0);
    })));
    expect(onCharacterList).toHaveBeenCalledWith([character], 0, undefined);
  });
});
