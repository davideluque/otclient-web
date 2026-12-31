// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { audience } from '../lib/chat/audience';
import { ChatManager, DEFAULT_CHANNEL_ID, NPC_CHANNEL_ID, SERVER_LOG_CHANNEL_ID } from '../lib/chat/ChatManager';
import { submitChatInput } from '../lib/chat/ChatUI';
import { ANSWER_MS, isGreeting, NpcTalk, opensOrEnds } from '../lib/chat/npcTalk';
import { resolveProtocolProfile } from '../lib/net/createProtocol';
import type { OutputPacket } from '../lib/net/common/OutputPacket';

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

/** A chat beside these NPCs. `kinds`: how each line goes out: 1 aloud, 2 whispered, 4 to the NPCs alone. */
function chat(version: string, near: string[] = ['Naji'], inView = true) {
  const manager = new ChatManager(), told: string[] = [];
  const place = { near };
  manager.talk = new NpcTalk({ near: () => place.near, inView: () => inView, tell: text => told.push(text) });
  const protocol = resolveProtocolProfile(version).createGameProtocol();
  return {
    manager, told, place, protocol,
    kinds(text: string): number[] {
      const sent: OutputPacket[] = [];
      submitChatInput(manager, protocol, packet => sent.push(packet), text);
      return sent.map(packet => new Uint8Array(packet.toArrayBuffer())[1]);
    },
    openNpcs() { manager.recordOwnToNpc('hi'); manager.setActiveChannel(NPC_CHANNEL_ID); },
  };
}

describe('writing in the normal chat near an NPC', () => {
  it('greets the NPC first and aloud, and says everything else to people only', () => {
    const { kinds } = chat('860-canary');
    expect(kinds('hi')).toEqual([4, 1]);
    expect(kinds('Hello!')).toEqual([4, 1]);
    expect(kinds('bye')).toEqual([4, 1]);
    expect(kinds('balance')).toEqual([1]);
    expect(kinds('hi all')).toEqual([1]);
  });

  it('says a greeting once where no NPC stands, or the server needs no more', () => {
    expect(chat('860-canary', []).kinds('hi')).toEqual([1]);
    expect(chat('860').kinds('hi')).toEqual([1]);
    expect(chat('760').kinds('hi')).toEqual([1]);
  });

  it('leaves a whisper a whisper', () => {
    expect(chat('860-canary').kinds('/whisper psst')).toEqual([2]);
    expect(chat('860-canary').kinds('/unknown')).toEqual([]);
  });

  it('tells nobody around about a second greeting, and goes back to the talk', () => {
    const { manager, kinds, told } = chat('860-canary');
    kinds('hi');
    expect(manager.talk.answered('Naji')).toBe(true);
    expect(kinds('hi')).toEqual([4]);
    expect(manager.activeChannelId).toBe(NPC_CHANNEL_ID);
    vi.advanceTimersByTime(ANSWER_MS);
    expect(told).toEqual(['You are already talking with Naji.']);
  });

  it('leaves the tab alone while a line is half written', () => {
    const { manager, kinds } = chat('860-canary');
    manager.recordOwnToNpc('hi');
    manager.talk.answered('Naji');
    manager.writing = () => true;
    expect(kinds('hi')).toEqual([4]);
    expect(manager.activeChannelId).toBe(DEFAULT_CHANNEL_ID);
  });

  it('shows the normal chat after a line written in the server log', () => {
    const { manager, kinds } = chat('860-canary');
    manager.setActiveChannel(SERVER_LOG_CHANNEL_ID);
    expect(kinds('hello world')).toEqual([1]);
    expect(manager.activeChannelId).toBe(DEFAULT_CHANNEL_ID);
  });
});

describe('writing in the tab of the NPCs', () => {
  it('is read by the NPCs alone, and aloud where the server knows no such thing', () => {
    const canary = chat('860-canary'), old = chat('760');
    canary.openNpcs();
    old.openNpcs();
    expect(canary.kinds('balance')).toEqual([4]);
    expect(old.kinds('balance')).toEqual([1]);
    expect(canary.kinds('/whisper psst')).toEqual([2]);
  });

  it('sends nothing when no NPC is close enough, and says so', () => {
    const { kinds, told, openNpcs } = chat('860-canary', []);
    openNpcs();
    expect(kinds('deposit all')).toEqual([]);
    expect(told).toEqual(['No NPC is close enough.']);
  });
});

describe('a greeting without an answer', () => {
  it('says that nobody heard it, but not when the answer came', () => {
    const quiet = chat('860-canary'), good = chat('860-canary');
    quiet.kinds('hi');
    good.kinds('hi');
    vi.advanceTimersByTime(ANSWER_MS - 1);
    good.manager.talk.answered('Naji');
    expect(quiet.told).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(quiet.told).toEqual(['Nobody heard you. Go closer to the NPC.']);
    expect(good.told).toEqual([]);
  });

  it('says at once that everyone is too far away, but only with an NPC in view', () => {
    const far = chat('860-canary', []), alone = chat('860-canary', [], false);
    far.kinds('hi');
    alone.kinds('hi');
    vi.advanceTimersByTime(ANSWER_MS);
    expect(far.told).toEqual(['No one is close enough to hear you.']);
    expect(alone.told).toEqual([]);
  });

  it('waits for no answer to any other line', () => {
    const { kinds, told } = chat('860-canary');
    kinds('balance');
    vi.advanceTimersByTime(ANSWER_MS);
    expect(told).toEqual([]);
  });
});

describe('who the player talks with', () => {
  it('ends with a goodbye, whose answer opens nothing, and with the distance', () => {
    const { manager: { talk }, kinds, place } = chat('860-canary');
    talk.answered('Naji');
    kinds('bye');
    expect(talk.answered('Naji')).toBe(false);
    expect(talk.partners).toEqual([]);
    kinds('hi');
    expect(talk.answered('Naji')).toBe(true);
    place.near = ['Benjamin'];
    expect(talk.partners).toEqual([]);
  });

  it('is told to those who show it, once for each change', () => {
    const { manager: { talk }, place } = chat('860-canary'), changed = vi.fn();
    talk.follow();
    const stop = talk.subscribe(changed);
    talk.follow();
    expect(changed).not.toHaveBeenCalled();
    place.near = [];
    talk.follow();
    talk.follow();
    expect(changed).toHaveBeenCalledOnce();
    stop();
    place.near = ['Naji'];
    talk.follow();
    expect(changed).toHaveBeenCalledOnce();
  });

  it('knows a greeting and a goodbye from other words', () => {
    expect(['hi', ' Hello ', 'HI!', 'hail king'].map(isGreeting)).toEqual([true, true, true, true]);
    expect(['high', 'hi all', 'bye', ''].map(isGreeting)).toEqual([false, false, false, false]);
    expect(['bye', 'farewell', 'hi', 'goodbye all'].map(opensOrEnds)).toEqual([true, true, true, false]);
  });
});

it('shows who hears NPC speech and a second greeting while writing', () => {
  const { manager, protocol, openNpcs } = chat('860-canary');
  manager.talk.answered('Naji');
  expect(audience(manager, protocol.chat, 'hi')).toBe('To NPC');
  expect(audience(manager, protocol.chat, 'hi all')).toBe('Nearby');
  openNpcs();
  expect(audience(manager, protocol.chat)).toBe('To NPC');
  expect(audience(manager, chat('760').protocol.chat)).toBe('To NPC · aloud');
});

describe('the words beside the field with a controller', () => {
  beforeEach(() => document.documentElement.classList.add('pad-input'));
  afterEach(() => document.documentElement.classList.remove('pad-input'));

  it('name everybody who will read the line', () => {
    const { manager, protocol, place, openNpcs } = chat('860-canary', ['Naji', 'Benjamin']);
    const words = () => audience(manager, protocol.chat);
    expect(words()).toBe('Nearby · everyone can read this');
    openNpcs();
    expect(words()).toBe('To Naji and Benjamin · private');
    manager.talk.answered('Naji'); // Benjamin hears it all the same.
    expect(words()).toBe('To Naji and Benjamin · private');
    place.near = ['Naji'];
    expect(words()).toBe('To Naji · private');
    place.near = [];
    expect(words()).toBe('No NPC is close enough');
    place.near = ['Ann', 'Ben', 'Cid'];
    expect(words()).toBe('To the NPCs near you · private');
  });

  it('say that the 7.6 server lets everybody hear a talk', () => {
    const { manager, protocol, openNpcs } = chat('760');
    openNpcs();
    expect(audience(manager, protocol.chat)).toBe('Nearby · everyone can read this');
  });
});
