// 7.6 request/reply table for the latency probe (proxy/latencyProbe.ts),
// from the Jamera 7.6 server's parsePacket/sendMoveCreature. It lives in
// proxy/ rather than src/lib/net/7.6 because the proxy image ships only
// proxy/.
//
// Only packets the server answers at once are timed. Everything else (turns,
// say, attack, fight modes, autowalk, which the server starts a step late,
// and 0x1E, which is the client's answer to the server's ping and gets
// nothing back) is ignored.
//
// Only the first message of a server frame is read: finding a later one
// would take a full parser. A reply batched behind other traffic is missed,
// which costs a sample but never invents one.

import type { Expectation, ReplyProfile } from './latencyProbe';

/** A walk is only timed when nothing has moved the player for this long; before that the server holds it back. */
export const WALK_REST_MS = 2000;

const WALKS = [0x65, 0x66, 0x67, 0x68, 0x6a, 0x6b, 0x6c, 0x6d];
const AUTO_WALK = 0x64;
const STOP_WALK = 0x69;
/** Map slices and floor changes: sent only about the player's own step. */
const OWN_MOVE_TAILS = [0x65, 0x66, 0x67, 0x68, 0xbe, 0xbf];
/** Offset of the message after a creature move: opcode, position, stackpos, position. */
const AFTER_MOVE = 12;
const TEXT_MESSAGE = 0xb4;
const CANCEL_WALK = 0xb5;
const MSG_INFO_DESCR = 0x16;

/** The player's own step: a creature move followed by the map it revealed. */
function isOwnStep(frame: Uint8Array): boolean {
  return frame[0] === 0x6d && OWN_MOVE_TAILS.includes(frame[AFTER_MOVE]);
}

/** A walk is answered by the step, or by a cancel, optionally after its reason text. */
function answersWalk(frame: Uint8Array): boolean {
  if (frame[0] === TEXT_MESSAGE) {
    const next = 4 + (frame[2] | (frame[3] << 8));
    return frame[next] === CANCEL_WALK;
  }
  return frame[0] === CANCEL_WALK || isOwnStep(frame);
}

const starts = (...bytes: number[]) => (frame: Uint8Array): boolean => bytes.every((b, i) => frame[i] === b);

export function createProfile76(): ReplyProfile {
  let movedAt = -Infinity;
  return {
    /** The plaintext 7.6 game login. Later protocols are checksummed and encrypted, so never match. */
    recognizes(packet) {
      const version = packet[3] | (packet[4] << 8);
      return packet[0] === 0x0a && version >= 700 && version < 800;
    },
    request(packet, now): Expectation | null {
      const op = packet[0];
      if (op === AUTO_WALK || op === STOP_WALK) {
        movedAt = now;
        return { key: 'walk' };
      }
      if (WALKS.includes(op)) {
        const rested = now - movedAt >= WALK_REST_MS;
        movedAt = now;
        return rested ? { key: 'walk', answers: answersWalk } : { key: 'walk' };
      }
      switch (op) {
        case 0x8c: return { key: 'look', answers: starts(TEXT_MESSAGE, MSG_INFO_DESCR) };
        case 0x87: return { key: 'close', answers: starts(0x6f, packet[1]) };
        case 0x88: // up arrow
        case 0xca: return { key: 'container', answers: starts(0x6e, packet[1]) };
        case 0x97: return { key: 'channels', answers: starts(0xab) };
        case 0x98: return { key: 'channel', answers: starts(0xac) };
        case 0xd2: return { key: 'outfit', answers: starts(0xc8) };
        default: return null;
      }
    },
    observe(frame, now) {
      if (isOwnStep(frame)) movedAt = now;
    },
  };
}
