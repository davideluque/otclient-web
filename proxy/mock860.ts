/**
 * Tibia 8.60 mode of the mock OT server (MOCK_PROTOCOL=860). Speaks the
 * wire format of TFS 1.8 Downgrade 8.60 for a plain client (the
 * protocollogin.cpp / protocolgame.cpp lines cited below) on the shared
 * mock world:
 *
 *  - login port: RSA-decrypts the login request with the private JWK in
 *    MOCK_RSA_KEY_FILE (or a key generated at startup, whose modulus is
 *    logged), answers MOTD + character list XTEA-encrypted
 *  - game port: sends the 0x1F challenge first, checks the echoed
 *    timestamp/random, then the post-login sequence (self appear, map with
 *    8.60 creature blocks, inventory, stats, skills, light, icons)
 *  - walking (0x65–0x68 → 0x6D + map slice), say (0x96 → 0xAA with a
 *    statement id) and logout (0x14)
 *
 * The crypto here is written independently of src/lib/net/common on purpose:
 * a mock sharing the client's XTEA or Adler-32 could not catch their bugs.
 */

import * as crypto from 'node:crypto';
import { readFileSync } from 'node:fs';
import * as net from 'node:net';
import { mockBags } from './mockBags';
import { createMockWalker, type MockDirection } from './mockWalkPacing';
import {
  FrameWriter, PLAYER_ID, PLAYER_SPEED, SPAWN, directions, groundAt, moveOpcodes, writeMapArea, writeStepSlices,
  type CreatureWriter,
} from './mockWorld';

/** Channel list the mock offers (TFS data/scripts/chatchannels ids and names). */
const MOCK_CHANNELS: ReadonlyArray<readonly [number, string]> = [
  [3, 'World Chat'], [4, 'English Chat'], [5, 'Advertising'], [9, 'Help'],
];

/** Offered outfits: lookType, name, the addons the player has. */
const MOCK_OUTFITS: ReadonlyArray<readonly [number, string, number]> = [
  [125, 'Hunter', 0], [127, 'Mage', 1], [128, 'Citizen', 3],
];

const CLIENT_VERSION = 860;
export const RSA_BLOCK = 128;
export const CHARACTER = 'Trinity';
/** Account name the login server refuses, for error-path tests. */
const REFUSED_ACCOUNT = 'refused';
/** The same as Canary words it, with its own opcode (its ProtocolLogin::disconnectClient). */
const CANARY_REFUSED_ACCOUNT = 'canary-refused';
/** Account name with too many failed logins (LoginAttemptLimiter). */
const BLOCKED_ACCOUNT = 'blocked';
/** Takes only its own password, and `CHARACTER` is not the first of its characters (e2e-signup.mjs). */
const NEW_ACCOUNT = 'newfriend', NEW_PASSWORD = 'mock-session-only';

const refused = (account: string, password: string): boolean =>
  account === REFUSED_ACCOUNT || !password || account === NEW_ACCOUNT && password !== NEW_PASSWORD;

export type Key = [number, number, number, number];

/** The mock world's other player ('Other player'), the only party partner. */
const OTHER_ID = 0x10000002;
/** MESSAGE_INFO_DESCR (const.h:338), Party::setSharedExperience's class. */
const MESSAGE_INFO_DESCR = 25;

/**
 * Just enough of party.cpp to light shields the way Player::getPartyShield
 * (player.cpp:7134) reports them to us. Codes are PartyShields_t
 * (const.h:662-675); a lone leader with shared experience on gets
 * SHIELD_YELLOW_NOSHAREDEXP, as SHAREDEXP_EMPTYPARTY leaves it disabled.
 */
interface MockParty {
  self: 'none' | 'leader' | 'member';
  other: 'none' | 'invited' | 'inviting' | 'member' | 'leader';
  shared: boolean;
}

function partyShields(party: MockParty): [self: number, other: number] {
  const working = party.shared && (party.other === 'member' || party.other === 'leader');
  const role = (leader: boolean): number => {
    if (!party.shared) return leader ? 4 : 3;
    if (working) return leader ? 6 : 5;
    return leader ? 10 : 9;
  };
  const self = party.self === 'none' ? 0 : role(party.self === 'leader');
  const other = party.other === 'invited' ? 2
    : party.other === 'inviting' ? 1
      : party.other === 'none' ? 0 : role(party.other === 'leader');
  return [self, other];
}

// The client must encrypt with this key's modulus (VITE_RSA_MODULUS). Keys
// are never committed: Playwright generates one per run, a hand-started mock
// generates its own and logs the modulus.
const privateKey = (() => {
  const file = process.env['MOCK_RSA_KEY_FILE'];
  if (file) {
    return crypto.createPrivateKey({ format: 'jwk', key: JSON.parse(readFileSync(file, 'utf8')) as crypto.JsonWebKey });
  }
  const generated = crypto.generateKeyPairSync('rsa', { modulusLength: 1024, publicExponent: 65537 }).privateKey;
  const n = generated.export({ format: 'jwk' }).n ?? '';
  console.log(`mock OT 8.60 RSA modulus (pass as VITE_RSA_MODULUS): 0x${Buffer.from(n, 'base64url').toString('hex')}`);
  return generated;
})();

/** Raw (no-padding) RSA decrypt of one block, as TFS's RSA_NO_PADDING (rsa.cpp:26). */
function rsaDecrypt(block: Buffer): Buffer {
  return crypto.privateDecrypt({ key: privateKey, padding: crypto.constants.RSA_NO_PADDING }, block);
}

function adler32(data: Buffer): number {
  let a = 1, b = 0;
  for (const byte of data) {
    a = (a + byte) % 65521;
    b = (b + a) % 65521;
  }
  return ((b << 16) | a) >>> 0;
}

const DELTA = 0x9e3779b9;

function xtea(data: Buffer, key: Key, decrypt: boolean): void {
  for (let i = 0; i < data.length; i += 8) {
    let v0 = data.readUInt32LE(i), v1 = data.readUInt32LE(i + 4);
    if (decrypt) {
      let sum = (DELTA * 32) >>> 0;
      for (let r = 0; r < 32; r++) {
        v1 = (v1 - ((((v0 << 4) ^ (v0 >>> 5)) + v0) ^ (sum + key[(sum >>> 11) & 3]))) >>> 0;
        sum = (sum - DELTA) >>> 0;
        v0 = (v0 - ((((v1 << 4) ^ (v1 >>> 5)) + v1) ^ (sum + key[sum & 3]))) >>> 0;
      }
    } else {
      let sum = 0;
      for (let r = 0; r < 32; r++) {
        v0 = (v0 + ((((v1 << 4) ^ (v1 >>> 5)) + v1) ^ (sum + key[sum & 3]))) >>> 0;
        sum = (sum + DELTA) >>> 0;
        v1 = (v1 + ((((v0 << 4) ^ (v0 >>> 5)) + v0) ^ (sum + key[(sum >>> 11) & 3]))) >>> 0;
      }
    }
    data.writeUInt32LE(v0, i);
    data.writeUInt32LE(v1, i + 4);
  }
}

/** `U16 length, U32 adler32, body`, checksum over the body (outputmessage.h:55-63). */
export function checksumFrame(body: Buffer): Buffer {
  const head = Buffer.alloc(6);
  head.writeUInt16LE(body.length + 4, 0);
  head.writeUInt32LE(adler32(body), 2);
  return Buffer.concat([head, body]);
}

/** Encrypted frame: XTEA over `U16 innerLength, payload, 0x33 padding` (protocol.cpp:15-55). */
export function encryptedFrame(payload: Buffer, key: Key): Buffer {
  const inner = Buffer.alloc(Math.ceil((payload.length + 2) / 8) * 8, 0x33);
  inner.writeUInt16LE(payload.length, 0);
  payload.copy(inner, 2);
  xtea(inner, key, false);
  return checksumFrame(inner);
}

/** Strip and verify the checksum; null when it does not match (connection.cpp:303-343). */
export function verifiedBody(frame: Buffer): Buffer | null {
  if (frame.length < 4) return null;
  const body = frame.subarray(4);
  return adler32(body) === frame.readUInt32LE(0) ? body : null;
}

export function decryptBody(body: Buffer, key: Key): Buffer | null {
  if (body.length === 0 || body.length % 8) return null;
  const plain = Buffer.from(body);
  xtea(plain, key, true);
  const length = plain.readUInt16LE(0);
  return length <= plain.length - 2 ? plain.subarray(2, 2 + length) : null;
}

export class Reader {
  private offset = 0;
  private readonly buf: Buffer;
  constructor(buf: Buffer) { this.buf = buf; }
  u8(): number { return this.buf.readUInt8(this.offset++); }
  u16(): number { const v = this.buf.readUInt16LE(this.offset); this.offset += 2; return v; }
  u32(): number { const v = this.buf.readUInt32LE(this.offset); this.offset += 4; return v; }
  str(): string {
    const len = this.u16();
    const s = this.buf.subarray(this.offset, this.offset + len).toString('latin1');
    this.offset += len;
    return s;
  }
  bytes(n: number): Buffer { const b = this.buf.subarray(this.offset, this.offset + n); this.offset += n; return b; }
  get left(): number { return this.buf.length - this.offset; }
}

/** First RSA-decrypted byte must be 0, then the 4 × U32 XTEA key (protocol.cpp:162-170). */
export function readRsaBlock(reader: Reader): { key: Key; rest: Reader } | null {
  if (reader.left < RSA_BLOCK) return null;
  const plain = new Reader(rsaDecrypt(reader.bytes(RSA_BLOCK)));
  if (plain.u8() !== 0) return null;
  return { key: [plain.u32(), plain.u32(), plain.u32(), plain.u32()], rest: plain };
}

/** Split a TCP stream on the U16 length prefix. */
export function onFrames(socket: net.Socket, handle: (frame: Buffer) => void): void {
  let buffered = Buffer.alloc(0);
  socket.on('data', (data: Buffer) => {
    buffered = Buffer.concat([buffered, data]);
    while (buffered.length >= 2) {
      const len = buffered.readUInt16LE(0);
      if (buffered.length < 2 + len) break;
      const frame = buffered.subarray(2, 2 + len);
      buffered = buffered.subarray(2 + len);
      handle(frame);
    }
  });
  socket.on('error', () => socket.destroy());
}

/**
 * AddCreature (protocolgame.cpp:7035-7137), unknown form, plain client:
 * outfit with addons and the always-present U16 mount, guild emblem, and
 * the trailing passable byte.
 */
const writeCreature860: CreatureWriter = (w, id, name) => {
  w.u16(0x61).u32(0).u32(id).str(name);
  w.u8(100).u8(2); // health %, direction south
  w.u16(128).u8(78).u8(69).u8(58).u8(95).u8(0); // lookType, colours, addons
  w.u16(0); // mount
  w.u8(0).u8(0); // light level, colour
  w.u16(PLAYER_SPEED);
  w.u8(0).u8(0); // skull, party shield
  w.u8(0); // guild emblem (unknown creatures only)
  w.u8(1); // 1 = blocking
};

function writeMap(w: FrameWriter, width: number, height: number, z: number, left: number): void {
  writeMapArea(w, width, height, z, left, false, writeCreature860);
}

// --- Login server (ProtocolLogin::onRecvFirstMessage, protocollogin.cpp:707-771) ---

export function handleLogin(socket: net.Socket, frame: Buffer, gamePort: number): void {
  const body = verifiedBody(frame);
  if (!body) return void socket.destroy();
  const reader = new Reader(body);
  if (reader.u8() !== 0x01) return void socket.destroy();
  reader.u16(); // operating system
  const version = reader.u16();
  reader.bytes(12); // dat, spr, pic signatures
  if (reader.left !== RSA_BLOCK) return void socket.destroy();
  const block = readRsaBlock(reader);
  if (!block) return void socket.destroy();
  const account = block.rest.str();
  const password = block.rest.str();

  const w = new FrameWriter();
  // The reply is encrypted even for refusals (enableXTEAEncryption :734).
  if (version !== CLIENT_VERSION) {
    w.u8(0x0a).str(`Only clients with protocol ${CLIENT_VERSION} allowed!`);
  } else if (refused(account, password)) {
    w.u8(0x0a).str('Account name or password is not correct.');
  } else if (account === CANARY_REFUSED_ACCOUNT) {
    w.u8(0x0b).str('Username or password is not correct.');
  } else if (account === BLOCKED_ACCOUNT) {
    w.u8(0x0a).str('Too many failed login attempts. Please try again later.');
  } else {
    w.u8(0x14).str('1\nWelcome to the 8.60 mock server.');
    const names = account === NEW_ACCOUNT ? ['First character', CHARACTER] : [CHARACTER];
    w.u8(0x64).u8(names.length);
    for (const name of names) w.str(name).str('Mock').u8(127).u8(0).u8(0).u8(1).u16(gamePort);
    w.u16(0); // premium days
  }
  socket.end(encryptedFrame(w.payload(), block.key));
}

// --- Game server (ProtocolGame::onConnect / onRecvFirstMessage / login) ---

const lootLists = new Map<string, { revision: number; text: string }>();

function gameSession(socket: net.Socket): void {
  let owner = '';
  const player = { ...SPAWN };
  const challenge = { timestamp: Math.floor(Date.now() / 1000) >>> 0, random: crypto.randomInt(256) };
  let key: Key | null = null;
  let statementId = 0;
  const party: MockParty = { self: 'none', other: 'none', shared: false };
  let bags: ReturnType<typeof mockBags> | null = null;

  const send = (w: FrameWriter): void => {
    if (key) socket.write(encryptedFrame(w.payload(), key));
  };

  // onConnect :1369-1394 — unencrypted, but with the inner length an
  // encrypted body would carry.
  const hello = Buffer.alloc(8);
  hello.writeUInt16LE(6, 0);
  hello.writeUInt8(0x1f, 2);
  hello.writeUInt32LE(challenge.timestamp, 3);
  hello.writeUInt8(challenge.random, 7);
  socket.write(checksumFrame(hello));

  function enterGame(): void {
    const w = new FrameWriter();
    w.u8(0x0a).u32(PLAYER_ID).u16(0x32).u8(0); // self appear :5320
    w.u8(0x64).pos(player.x, player.y, player.z);
    writeMap(w, 18, 14, player.z, player.x - 8);
    for (let slot = 1; slot <= 10; slot++) w.u8(0x79).u8(slot); // empty inventory :5546
    // 0xA0 AddPlayerStats :7160 — U32 health/mana, capacity in hundredths.
    w.u8(0xa0).u32(150).u32(185).u32(40000).u32(4200).u16(8).u8(50)
      .u32(35).u32(90).u8(2).u8(20).u8(100).u16(2520);
    w.u8(0xa1); // skills :7243 — 7 × (level, percent)
    for (let skill = 0; skill < 7; skill++) w.u8(10 + skill).u8(0);
    w.u8(0x82).u8(250).u8(215); // world light
    w.u8(0x8d).u32(PLAYER_ID).u8(0).u8(0); // creature light
    w.u8(0xa2).u16(0); // icons
    w.u8(0xb4).u8(24).str('Welcome to the 8.60 mock server.'); // MESSAGE_STATUS_DEFAULT
    send(w);
    // Player::sendPing, every 5 s. The client takes 15 s without a word for a dead line.
    const pings = setInterval(() => send(new FrameWriter().u8(0x1e)), 5000).unref();
    socket.once('close', () => clearInterval(pings));
  }

  function executeMove(direction: MockDirection): void {
    const [dx, dy] = directions[direction];
    const from = { ...player };
    player.x += dx;
    player.y += dy;
    // sendMoveCreature for self (:5470-5512): 0x6D, then the new edges.
    const w = new FrameWriter();
    w.u8(0x6d).pos(from.x, from.y, from.z).u8(1).pos(player.x, player.y, player.z);
    writeStepSlices(w, from.x, player.x, dx, dy, (out, width, height, left) => writeMap(out, width, height, player.z, left));
    send(w);
  }
  // sendCreatureShield (:3538) for both of us after every party change.
  function sendShields(w = new FrameWriter()): void {
    const [self, other] = partyShields(party);
    send(w.u8(0x91).u32(PLAYER_ID).u8(self).u8(0x91).u32(OTHER_ID).u8(other));
  }

  /** Party opcodes 0xA3-0xA8 (parsePacketOnDispatcher :1948-1970). */
  function handleParty(opcode: number, reader: Reader): void {
    if (opcode === 0xa7) { // playerLeaveParty: everyone left, so the party disbands
      Object.assign(party, { self: 'none', other: 'none', shared: false });
      return sendShields();
    }
    if (opcode === 0xa8) { // parseEnableSharedPartyExperience :3242 — U8, 1 = on
      if (reader.left !== 1 || party.self !== 'leader') return;
      const on = reader.u8() === 1;
      if (on === party.shared) return;
      party.shared = on;
      const message = !on ? 'Shared Experience has been deactivated.'
        : party.other === 'member' ? 'Shared Experience is now active.'
          : 'Shared Experience has been activated, but you are alone in your party.';
      return sendShields(new FrameWriter().u8(0xb4).u8(MESSAGE_INFO_DESCR).str(message));
    }
    if (reader.left !== 4 || reader.u32() !== OTHER_ID) return;
    if (opcode === 0xa3 && party.self !== 'member' && party.other === 'none') {
      party.self = 'leader'; // inviting founds the party (Game::playerInviteToParty)
      party.other = 'invited';
    } else if (opcode === 0xa4 && party.other === 'inviting') {
      Object.assign(party, { self: 'member', other: 'leader', shared: false });
    } else if (opcode === 0xa5 && party.other === 'invited') {
      // The last invitation revoked from a memberless party disbands it.
      Object.assign(party, { self: 'none', other: 'none', shared: false });
    } else if (opcode === 0xa6 && party.self === 'leader' && party.other === 'member') {
      Object.assign(party, { self: 'member', other: 'leader' });
    } else {
      return;
    }
    sendShields();
  }

  /** Chat fixtures standing in for the other player's party clicks. */
  function partyFixture(text: string): boolean {
    if (text === 'fixture party invitation' && party.self === 'none' && party.other === 'none') {
      party.other = 'inviting';
    } else if (text === 'fixture party accept' && party.other === 'invited') {
      party.other = 'member';
    } else {
      return false;
    }
    sendShields();
    return true;
  }

  const walker = createMockWalker(executeMove, () =>
    Math.floor(1000 * (groundAt(player.x, false) === 101 ? 100 : 150) / PLAYER_SPEED));
  socket.once('close', walker.destroy);

  function handleGameLogin(body: Buffer): void {
    const reader = new Reader(body);
    if (reader.u8() !== 0x0a) return void socket.destroy();
    reader.u16(); // operating system
    const version = reader.u16();
    // No file signatures on the game port: the RSA block is all that remains.
    if (reader.left !== RSA_BLOCK) return void socket.destroy();
    const block = readRsaBlock(reader);
    if (!block) return void socket.destroy();
    const { rest } = block;
    rest.u8(); // gamemaster flag
    const account = rest.str();
    const character = rest.str();
    const password = rest.str();
    const timestamp = rest.u32();
    const random = rest.u8();
    // A wrong echo is dropped silently (:1152-1156).
    if (timestamp !== challenge.timestamp || random !== challenge.random) return void socket.destroy();
    key = block.key;
    if (version !== CLIENT_VERSION) {
      send(new FrameWriter().u8(0x14).str(`Only clients with protocol ${CLIENT_VERSION} allowed!`));
      socket.end();
      return;
    }
    if (refused(account, password) || character !== CHARACTER) {
      send(new FrameWriter().u8(0x14).str('Mock character refused.'));
      socket.end();
      return;
    }
    owner = JSON.stringify([account, character]);
    enterGame();
  }

  function handlePacket(payload: Buffer): void {
    const reader = new Reader(payload);
    const opcode = reader.u8();
    switch (opcode) {
      case 0x14: socket.end(); break; // logout
      case 0x32: {
        if (reader.left < 3 || reader.u8() !== 70) break;
        const request = reader.str();
        if (reader.left !== 0) break;
        const answer = (text: string) => send(new FrameWriter().u8(0x32).u8(70).str(text));
        const saved = lootLists.get(owner) ?? { revision: 0, text: 'all never only' };
        const part = () => answer(`part loot ${saved.revision} ${saved.text}`);
        if (request === 'get') {
          if (saved.revision) part();
          answer('can loot-list');
          answer('can loot-nearby');
        } else if (request.startsWith('put loot ')) {
          const put = /^put loot (\d+) ((?:all|except|only) never(?: \d+)* only(?: \d+)*)$/.exec(request);
          if (!put) answer('refused loot invalid');
          else if (Number(put[1]) !== saved.revision) part();
          else {
            lootLists.set(owner, { revision: saved.revision + 1, text: put[2] });
            answer('saved loot ' + (saved.revision + 1));
          }
        }
        break;
      }
      case 0x8f:
        if (reader.left === 1 && reader.u8() === 2) {
          send(new FrameWriter().u8(0xb4).u8(MESSAGE_INFO_DESCR).str('You took the loot from nearby bodies.'));
        }
        break;
      case 0x65: case 0x66: case 0x67: case 0x68:
      case 0x6a: case 0x6b: case 0x6c: case 0x6d:
        walker.request(moveOpcodes[payload[0] as keyof typeof moveOpcodes]);
        break;
      // Channels as TFS data/scripts/chatchannels registers them: list
      // (sendChannelsDialog :3736), join (sendChannel :3765), leave (no
      // answer), private conversation (sendOpenPrivateChannel :3261).
      case 0x97: {
        const list = new FrameWriter().u8(0xab).u8(MOCK_CHANNELS.length);
        for (const [id, name] of MOCK_CHANNELS) list.u16(id).str(name);
        send(list);
        break;
      }
      case 0x98: {
        const channel = MOCK_CHANNELS.find(([id]) => id === reader.u16());
        if (channel) send(new FrameWriter().u8(0xac).u16(channel[0]).str(channel[1]));
        break;
      }
      case 0x99: break;
      case 0x9a: send(new FrameWriter().u8(0xad).str(reader.str())); break;
      case 0x96: { // parseSay :2998
        const speakClass = reader.u8();
        // Channel talk (CHANNEL_Y 7) echoes into the channel (sendToChannel
        // :4357); a private message (PRIVATE 6) is answered by its receiver
        // (sendPrivateMessage :4390).
        if (speakClass === 7) {
          const channelId = reader.u16();
          send(new FrameWriter().u8(0xaa).u32(++statementId).str(CHARACTER).u16(8).u8(7).u16(channelId).str(reader.str()));
          break;
        }
        if (speakClass === 6) {
          const name = reader.str();
          send(new FrameWriter().u8(0xaa).u32(++statementId).str(name).u16(8).u8(6).str(`echo: ${reader.str()}`));
          break;
        }
        if (speakClass !== 1) break; // only plain say is echoed
        const text = reader.str();
        if (partyFixture(text)) break;
        if (text === 'fixture chat levels') {
          const name = 'Alexandriasilvermoonriver';
          const say = (who: string, level: number, words: string, x = player.x) =>
            send(new FrameWriter().u8(0xaa).u32(++statementId).str(who).u16(level).u8(1)
              .pos(x, player.y, player.z).str(words));
          say('Ann', 23, 'Hi!', player.x - 4);
          say(name, 1234, 'Meet me at the bridge north of town. Bring a rope and a shovel so we can explore the caves together.');
          say(name, 1234, 'Ready?');
          break;
        }
        if (text === 'fixture body') {
          send(new FrameWriter().u8(0x6a).pos(player.x, player.y, player.z).u8(2).u16(118));
          break;
        }
        // An item's bytes are the same as in 7.6, so the bags are too; a new thing on a tile also has its place.
        if (text === 'fixture inventory' || text === 'fixture field') {
          bags = mockBags(send, () => new FrameWriter(), () => player, true, text === 'fixture field' ? 'field' : 'inventory');
          break;
        }
        // sendCreatureSay :4317 — plain clients get statement id 0 there; a
        // non-zero id here proves the reader skips the field rather than
        // misreading it.
        send(new FrameWriter().u8(0xaa).u32(++statementId).str(CHARACTER).u16(8).u8(1)
          .pos(player.x, player.y, player.z).str(text));
        break;
      }
      case 0x78: bags?.move(payload); break;
      case 0x82: bags?.use(payload); break;
      case 0x87: bags?.close(payload[1]); break;
      case 0x88: bags?.up(payload[1]); break;
      case 0xcb: if (reader.left === 5) bags?.browse(reader.u16(), reader.u16(), reader.u8()); break;
      // parseUseItemEx: names what was used and where, for a test that cannot read the encrypted packet.
      case 0x83: {
        reader.bytes(5); // from
        const item = reader.u16();
        reader.u8(); // its stack position
        const x = reader.u16(), y = reader.u16(), z = reader.u8();
        // Said by the player, as the "Aaaah..." of a potion is (sendCreatureSay :4317).
        send(new FrameWriter().u8(0xaa).u32(++statementId).str(CHARACTER).u16(8).u8(1)
          .pos(player.x, player.y, player.z).str(`Used ${item} at ${x}, ${y}, ${z}.`));
        break;
      }
      case 0xa3: case 0xa4: case 0xa5: case 0xa6: case 0xa7: case 0xa8:
        handleParty(opcode, reader);
        break;
      // sendOutfitWindow :5752: the current outfit, the offered ones with their addons, one mount.
      case 0xd2: {
        const w = new FrameWriter().u8(0xc8).u16(128).u8(78).u8(69).u8(58).u8(95).u8(0).u16(0);
        w.u16(MOCK_OUTFITS.length);
        for (const [look, name, addons] of MOCK_OUTFITS) w.u16(look).str(name).u8(addons);
        send(w.u8(1).u16(368).str('Widow Queen'));
        break;
      }
      // parseSetOutfit :2594: answered with the player's new look, addons and mount included.
      case 0xd3:
        if (reader.left === 9) {
          const w = new FrameWriter().u8(0x8e).u32(PLAYER_ID);
          for (const byte of reader.bytes(9)) w.u8(byte);
          send(w);
        }
        break;
      default: break;
    }
  }

  onFrames(socket, (frame) => {
    const body = verifiedBody(frame);
    if (!body) return void socket.destroy(); // bad checksum: connection.cpp drops the client
    if (!key) return handleGameLogin(body);
    const payload = decryptBody(body, key);
    if (!payload) return void socket.destroy();
    if (payload.length > 0) handlePacket(payload);
  });
}

export function startMock860(loginPort: number, gamePort: number): void {
  const loginServer = net.createServer({ noDelay: true }, (socket) => {
    let handled = false;
    onFrames(socket, (frame) => {
      if (handled) return;
      handled = true;
      handleLogin(socket, frame, gamePort);
    });
  });
  const gameServer = net.createServer({ noDelay: true }, gameSession);
  loginServer.listen(loginPort, '127.0.0.1', () => {
    console.log(`mock OT 8.60 login server on 127.0.0.1:${loginPort}`);
  });
  gameServer.listen(gamePort, '127.0.0.1', () => {
    console.log(`mock OT 8.60 game server on 127.0.0.1:${gamePort}`);
  });
}
