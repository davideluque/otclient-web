// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { ChatManager } from '../lib/chat/ChatManager';
import { submitChatInput } from '../lib/chat/ChatUI';
import { resolveProtocolProfile } from '../lib/net/createProtocol';
import type { OutputPacket } from '../lib/net/common/OutputPacket';

/** The kinds of speech a line goes out as: 1 aloud, 4 to the NPCs around. */
function kinds(version: string, npcNear: boolean, text: string): number[] {
  const manager = new ChatManager();
  manager.npcNear = () => npcNear;
  const sent: OutputPacket[] = [];
  submitChatInput(manager, resolveProtocolProfile(version).createGameProtocol(), packet => sent.push(packet), text);
  return sent.map(packet => new Uint8Array(packet.toArrayBuffer())[1]);
}

describe('typing near an NPC', () => {
  it('reaches an NPC that no longer listens to what is said aloud, and first', () => {
    expect(kinds('860-canary', true, 'balance')).toEqual([4, 1]);
  });

  it('is said once where no NPC stands, or the server needs no more', () => {
    expect(kinds('860-canary', false, 'balance')).toEqual([1]);
    expect(kinds('860', true, 'balance')).toEqual([1]);
    expect(kinds('760', true, 'balance')).toEqual([1]);
  });

  it('leaves a whisper a whisper', () => {
    expect(kinds('860-canary', true, '/whisper psst')).toEqual([2]);
    expect(kinds('860-canary', true, '/unknown')).toEqual([]);
  });
});
