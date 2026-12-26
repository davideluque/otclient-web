import { OutputPacket } from '../common/OutputPacket';
import type { InputPacket } from '../common/InputPacket';
import { otservRsaModulus, RSA_BLOCK_SIZE, rsaEncrypt } from '../common/rsa';
import type { XteaKey } from '../common/xtea';
import type { GameChallenge, LoginQueue } from '../common/types';
import { refusalClassifier } from '../common/reconnect';
import { ClientOp, ServerOp } from './opcodes';

/**
 * Tibia 8.60 login packets, verified against TFS 1.8 Downgrade 8.60
 * (protocollogin.cpp ProtocolLogin::onRecvFirstMessage, protocolgame.cpp
 * ProtocolGame::onRecvFirstMessage / onConnect).
 *
 * The client announces OS 2 (plain Windows client) and appends no "OTCv8"
 * marker: the server then picks its plain 8.60 layouts (protocolgame.cpp
 * :1271 isOTC). An OTC operating system would switch on extra bytes in
 * stats, skills and creature blocks that this implementation does not read.
 */
export const CLIENT_OS_WINDOWS = 2;

export interface ClientSignatures {
  dat: number;
  spr: number;
  pic: number;
}

const NO_SIGNATURES: ClientSignatures = { dat: 0, spr: 0, pic: 0 };

/** Bytes in the RSA block before the variable part: the zero byte + XTEA key. */
const RSA_KEY_PREFIX = 1 + 16;

/**
 * Fill one RSA block: `U8 0`, the XTEA key (4 × U32 LE), then `fill`'s
 * fields, zero-padded to 128 bytes, and encrypt it.
 */
function rsaBlock(
  xteaKey: XteaKey,
  modulus: bigint,
  fill: (out: OutputPacket) => void,
): Uint8Array {
  const plain = new OutputPacket(RSA_BLOCK_SIZE);
  plain.addU8(0);
  for (const word of xteaKey) plain.addU32(word >>> 0);
  fill(plain);
  if (plain.length > RSA_BLOCK_SIZE) {
    throw new Error(
      `8.60 login: credentials need ${plain.length - RSA_KEY_PREFIX} bytes, ` +
      `but the RSA block holds ${RSA_BLOCK_SIZE - RSA_KEY_PREFIX}.`,
    );
  }
  const block = new Uint8Array(RSA_BLOCK_SIZE);
  block.set(plain.toUint8Array());
  return rsaEncrypt(block, modulus);
}

function requireKey(xteaKey: XteaKey | undefined): XteaKey {
  if (!xteaKey) throw new Error('8.60 login packets carry the session XTEA key; none was given.');
  return xteaKey;
}

/**
 * Login server request (protocollogin.cpp:707-771):
 * `U8 0x01, U16 os, U16 version, U32 dat, U32 spr, U32 pic`, then a
 * 128-byte RSA block: `U8 0, 4 × U32 xtea key, String account, String password`.
 */
export function buildLoginPacket(
  account: string,
  password: string,
  xteaKey: XteaKey | undefined,
  clientVersion: number,
  modulus: bigint = otservRsaModulus(),
  signatures: ClientSignatures = NO_SIGNATURES,
): OutputPacket {
  const key = requireKey(xteaKey);
  const out = new OutputPacket();
  out.addU8(ClientOp.LoginServerRequest);
  out.addU16(CLIENT_OS_WINDOWS);
  out.addU16(clientVersion);
  out.addU32(signatures.dat);
  out.addU32(signatures.spr);
  out.addU32(signatures.pic);
  out.addBytes(rsaBlock(key, modulus, (block) => {
    block.addString(account);
    block.addString(password);
  }));
  return out;
}

/**
 * Game server login (protocolgame.cpp:1127-1160): `U8 0x0A, U16 os,
 * U16 version`, then a 128-byte RSA block: `U8 0, 4 × U32 xtea key,
 * U8 gamemaster, String account, String character, String password,
 * U32 challenge timestamp, U8 challenge random`. No file signatures here
 * (the RSA block must be exactly what remains). A challenge that does not
 * echo the server's makes it drop the connection silently (:1152-1156).
 */
export function buildGameLoginPacket(
  account: string,
  characterName: string,
  password: string,
  xteaKey: XteaKey | undefined,
  challenge: GameChallenge | undefined,
  clientVersion: number,
  modulus: bigint = otservRsaModulus(),
): OutputPacket {
  const key = requireKey(xteaKey);
  if (!challenge) throw new Error('8.60 game login must echo the server challenge; none was read.');
  const out = new OutputPacket();
  out.addU8(ClientOp.GameServerRequest);
  out.addU16(CLIENT_OS_WINDOWS);
  out.addU16(clientVersion);
  out.addBytes(rsaBlock(key, modulus, (block) => {
    block.addU8(0); // gamemaster flag; the server skips it
    block.addString(account);
    block.addString(characterName);
    block.addString(password);
    block.addU32(challenge.timestamp >>> 0);
    block.addU8(challenge.random);
  }));
  return out;
}

/**
 * The game server's first frame (ProtocolGame::onConnect,
 * protocolgame.cpp:1369-1394). It is checksummed but not encrypted, and its
 * body keeps the inner length an encrypted body would carry:
 * `U16 6, U8 0x1F, U32 timestamp, U8 random`. The frame codec has already
 * stripped the checksum, so the payload starts at that U16.
 */
export function readGameChallenge(packet: InputPacket): GameChallenge | null {
  if (packet.bytesLeft !== 2 + 6) return null;
  const innerLength = packet.peekU16();
  if (innerLength !== 6) return null;
  packet.skip(2);
  if (packet.getU8() !== ServerOp.GameChallenge) return null;
  return { timestamp: packet.getU32(), random: packet.getU8() };
}

/**
 * Waiting list on the game socket (ProtocolGame::login :793-799):
 * `U8 0x16, String message, U8 retrySeconds`, then the server closes.
 */
export function readQueue(packet: InputPacket): LoginQueue | null {
  if (packet.bytesLeft === 0 || packet.peekU8() !== ServerOp.LoginQueue) return null;
  packet.skip(1);
  return { message: packet.getString(), seconds: packet.getU8() };
}

/**
 * Refusals that pass by themselves (protocolgame.cpp ProtocolGame::login,
 * connect and onRecvFirstMessage; protocollogin.cpp). First lines only.
 */
const TEMPORARY_REFUSALS = [
  'You are already logging in.',
  'You are already logged in.',
  'Character data is still being saved. Please try again in a few seconds.',
  'Login timed out waiting for save to complete.',
  'The game is just going down.',
  'Server is currently closed.',
  'Gameworld is starting up. Please wait.',
  // One text from the game server, and the first line of the login server's.
  'Gameworld is under maintenance. Please re-connect in a while.',
  'Gameworld is under maintenance.',
  // The dropped session is still online.
  'You may only login with one character',
];
/** The brute-force limiter's block (LoginAttemptLimiter). */
const LOGIN_BLOCK = 'Too many failed login attempts. Please try again later.';
/** bruteForceBlockSeconds, 300 unless the server sets another. */
export const LOGIN_BLOCK_MINUTES = 5;

export const classifyRefusal = refusalClassifier(TEMPORARY_REFUSALS, LOGIN_BLOCK);
