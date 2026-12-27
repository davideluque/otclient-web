import { describe, expect, it } from 'vitest';
import { resolveClientVersionFrom } from '../../../lib/clientVersion';
import { damageAttacker } from '../../../lib/net/common/damageText';
import { InputPacket } from '../../../lib/net/common/InputPacket';
import { resolveProtocolProfile } from '../../../lib/net/createProtocol';
import { PROFILE_INFO } from '../../../lib/net/profiles';
import { serverStepMs } from '../../../lib/render/motion/forward';

const protocol = resolveProtocolProfile('860-canary').createGameProtocol();
const plain = resolveProtocolProfile('860').createGameProtocol();
const read = (...bytes: number[]) => new InputPacket(new Uint8Array(bytes).buffer);

describe('the Canary profile', () => {
  it('uses the 8.60 asset set, with the pile that set does not know', () => {
    expect(resolveClientVersionFrom('', '860-canary', false)).toMatchObject({
      profileVersion: '860-canary', assetsDir: 'assets/860', assetKey: '860', datVersion: 860,
    });
    expect([PROFILE_INFO['860-canary'].alsoStackable, PROFILE_INFO['860'].alsoStackable]).toEqual([[51380], undefined]);
  });

  it('tells players, monsters and NPCs apart by the numbers Canary gives them', () => {
    const kinds = (id: number) => [protocol.creature.isPlayerId(id), protocol.creature.isMonsterId(id), protocol.creature.isNpcId(id)];
    expect(kinds(0x10000000)).toEqual([true, false, false]);
    expect(kinds(0x4fffffff)).toEqual([true, false, false]);
    expect(kinds(0x50000001)).toEqual([false, true, false]);
    expect(kinds(0x80000000)).toEqual([false, false, true]);
  });

  it('rounds a step up to the next 50 ms and charges three steps for a diagonal', () => {
    const step = (diagonal: boolean) => serverStepMs(518, 150, diagonal, protocol.creature.diagonalStepCost(0x10000000), protocol.creature.stepBeatMs);
    expect([step(false), step(true)]).toEqual([300, 900]); // 289 without the rounding
    expect(serverStepMs(500, 150, false, 3, 50)).toBe(300); // already a multiple
    expect(serverStepMs(518, 150, true, plain.creature.diagonalStepCost(0x10000000), plain.creature.stepBeatMs)).toBe(578);
  });

  it('reads a refused account login, which has its own opcode here (ProtocolLogin::disconnectClient)', () => {
    const text = 'Username or password is not correct.';
    const reply = protocol.login.parseLoginResponse(read(0x0b, text.length, 0, ...new TextEncoder().encode(text)));
    expect(reply).toEqual({ message: text });
    expect(protocol.login.classifyRefusal!(text)).toBe('final');
    // Everything else is as in 8.60: here one character, 'A' on world 'W'.
    const list = [0x64, 1, 1, 0, 65, 1, 0, 87, 127, 0, 0, 1, 1, 0, 0, 0];
    expect(protocol.login.parseLoginResponse(read(...list))).toEqual(plain.login.parseLoginResponse(read(...list)));
  });

  it('reads the quest log and the missions of one quest', () => {
    expect(protocol.quests!.parseLog(read(2, 0, 7, 0, 1, 0, 65, 1, 8, 0, 1, 0, 66, 0)))
      .toEqual([{ id: 7, name: 'A', completed: true }, { id: 8, name: 'B', completed: false }]);
    expect(protocol.quests!.parseQuest(read(7, 0, 1, 1, 0, 77, 2, 0, 68, 101)))
      .toEqual({ questId: 7, missions: [{ name: 'M', description: 'De' }] });
    expect([...protocol.quests!.buildRequestLog().toUint8Array()]).toEqual([0xf0]);
    expect([...protocol.quests!.buildRequestQuest(300).toUint8Array()]).toEqual([0xf1, 44, 1]);
  });

  it('does not wait for a loot mark this server never sends', () => {
    expect([protocol.effects.lootableEffectId, plain.effects.lootableEffectId]).toEqual([undefined, 252]);
    expect(protocol.effects.experienceColor).toBe(215);
  });

  it('answers a question window with window, button and choice', () => {
    expect([...protocol.choiceWindows!.buildAnswer(7, 1, 2).toUint8Array()]).toEqual([0xf9, 7, 0, 0, 0, 1, 2]);
  });

  it('reads what the server keeps for a character', () => {
    const said = (text: string, kind = 70) => protocol.characterStore!.parse(read(kind, text.length, 0, ...[...text].map(c => c.charCodeAt(0))));
    expect(said('part hotkeys 1790000000007 {"a": "b  c"}')).toEqual({ kind: 'part', name: 'hotkeys', number: 1790000000007, text: '{"a": "b  c"}' });
    expect(said('part fight 0 ')).toEqual({ kind: 'part', name: 'fight', number: 0, text: '' });
    expect(said('saved fight 1790000000007')).toEqual({ kind: 'saved', name: 'fight', number: 1790000000007 });
    expect([said('refused fight wait'), said('refused fight size')]).toEqual([{ kind: 'refused', name: 'fight', wait: true }, { kind: 'refused', name: 'fight', wait: false }]);
    expect([said('end 4'), said('vocation 9'), said('end 77')]).toEqual([{ kind: 'end', vocation: 'knight' }, { kind: 'vocation', vocation: 'monk' }, { kind: 'end', vocation: undefined }]);
    expect(said('food 300')).toEqual({ kind: 'food', seconds: 300 });
    // Something newer, a broken number, and a message that is not for the store.
    expect([said('drink 300'), said(''), said('saved fight x'), said('end 4', 71)]).toEqual([null, null, null, null]);
  });

  it('knows who hit the player, also with a critical hit', () => {
    expect(damageAttacker('eventDefault', 'You lose 5 hitpoints due to an attack by a rat.')).toBe('a rat');
    expect(damageAttacker('eventDefault', 'You lose 9 hitpoints due to a critical attack by a rat.')).toBe('a rat');
  });

  it('leaves the 8.60 profile without what only Canary has', () => {
    expect([plain.characterStore, plain.choiceWindows, plain.quests, plain.creature.stepBeatMs]).toEqual([undefined, undefined, undefined, undefined]);
  });
});
