// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { bindChoiceWindows } from '../lib/choiceWindow';
import { bindQuestLog } from '../lib/questLog';
import type { GameClient } from '../lib/net/common/GameClient';
import { InputPacket } from '../lib/net/common/InputPacket';
import { OutputPacket } from '../lib/net/common/OutputPacket';
import { PacketDispatcher } from '../lib/net/common/PacketDispatcher';
import { resolveProtocolProfile } from '../lib/net/createProtocol';
import type { PadInput } from '../lib/ui/gamePanel';

function makeClient(version: string) {
  const protocol = resolveProtocolProfile(version).createGameProtocol();
  const dispatcher = new PacketDispatcher();
  const send = vi.fn();
  return { protocol, dispatcher, send, client: { getProtocol: () => protocol, getDispatcher: () => dispatcher, send } as unknown as GameClient };
}
const noPad = () => null;
const shown = () => document.querySelector<HTMLElement>('.list-window');
function press(...inputs: PadInput[]) {
  for (const input of inputs) shown()!.dispatchEvent(new CustomEvent('pad-input', { cancelable: true, detail: { input, repeat: false } }));
}
const sent = (send: ReturnType<typeof vi.fn>, call = 0) => (send.mock.calls[call][0] as OutputPacket).toArrayBuffer();

beforeEach(() => document.body.replaceChildren());
afterEach(() => document.body.replaceChildren());

describe('the quest log', () => {
  const answer = (version: ReturnType<typeof makeClient>, name: 'QuestLog' | 'QuestMissions', value: unknown) => {
    vi.spyOn(version.protocol.quests!, name === 'QuestLog' ? 'parseLog' : 'parseQuest').mockReturnValue(value as never);
    const out = new OutputPacket();
    out.addU8(version.protocol.serverOpcodes[name]!);
    version.dispatcher.dispatch(new InputPacket(out.toArrayBuffer()));
  };

  it('is absent on a server without one', () => {
    expect(bindQuestLog(makeClient('860').client, noPad)).toBeNull();
    expect(bindQuestLog(makeClient('760').client, noPad)).toBeNull();
  });

  it('opens a quest and comes back to the same row', () => {
    const canary = makeClient('860-canary');
    bindQuestLog(canary.client, noPad)!.request();
    expect(new Uint8Array(sent(canary.send))).toEqual(new Uint8Array(canary.protocol.quests!.buildRequestLog().toArrayBuffer()));
    answer(canary, 'QuestLog', [{ id: 3, name: 'Rats', completed: false }, { id: 9, name: 'Bears', completed: true }]);
    expect(shown()!.textContent).toContain('Completed');
    press('down', 'activate');
    expect(new Uint8Array(sent(canary.send, 1))).toEqual(new Uint8Array(canary.protocol.quests!.buildRequestQuest(9).toArrayBuffer()));
    answer(canary, 'QuestMissions', { questId: 9, missions: [{ name: 'The cave', description: '<b>Go</b> north.' }] });
    expect(shown()!.querySelector('.gp-title')!.textContent).toBe('Bears');
    expect(shown()!.textContent).toContain('<b>Go</b> north.');
    press('back');
    expect(shown()!.querySelector('[aria-selected=true]')!.textContent).toContain('Bears');
    answer(canary, 'QuestMissions', { questId: 9, missions: [] }); // A second answer, after going back.
    expect(shown()!.querySelector('.gp-title')!.textContent).toBe('Quest log');
    press('up', 'activate', 'down', 'activate');
    answer(canary, 'QuestMissions', { questId: 3, missions: [] }); // Not the one chosen last.
    expect(shown()!.querySelector('.gp-title')!.textContent).toBe('Quest log');
    press('back');
    expect(shown()).toBeNull();
    answer(canary, 'QuestMissions', { questId: 9, missions: [] });
    expect(shown()).toBeNull();
  });
});

describe('a question of the server', () => {
  const question = { windowId: 77, title: 'Travel', text: 'Where to?', buttons: [{ id: 1, text: 'Go' }, { id: 2, text: 'Stay' }],
    choices: [{ id: 5, text: 'Carlin' }, { id: 6, text: 'Venore' }], escapeButton: 2, enterButton: 1 };
  function ask(over: Partial<typeof question> = {}) {
    const canary = makeClient('860-canary');
    bindChoiceWindows(canary.client, noPad);
    vi.spyOn(canary.protocol.choiceWindows!, 'parse').mockReturnValue({ ...question, ...over });
    const build = vi.spyOn(canary.protocol.choiceWindows!, 'buildAnswer');
    const out = new OutputPacket();
    out.addU8(canary.protocol.serverOpcodes.ChoiceWindow!);
    canary.dispatcher.dispatch(new InputPacket(out.toArrayBuffer()));
    return { build, send: canary.send };
  }

  it('is answered with the chosen line and the marked button', () => {
    const { build, send } = ask();
    press('down', 'activate');
    expect(build).toHaveBeenCalledWith(77, 1, 6);
    expect(send).toHaveBeenCalledOnce();
    expect(shown()).toBeNull();
  });

  it('goes to the other button, and ○ gives the answer Escape has', () => {
    expect((() => { const { build } = ask(); press('right', 'activate'); return build; })()).toHaveBeenCalledWith(77, 2, 5);
    expect((() => { const { build } = ask(); press('back'); return build; })()).toHaveBeenCalledWith(77, 2, 5);
  });

  it('never lets ○ mean Okay, though the bed of Canary names its buttons the wrong way round', () => {
    const out = new OutputPacket();
    out.addU32(0xffffffff);
    out.addString('Choose a Skill'); out.addString('Please choose a skill:');
    out.addU8(2); out.addString('Okay'); out.addU8(1); out.addString('Cancel'); out.addU8(0);
    out.addU8(1); out.addString('Sword Fighting'); out.addU8(2);
    out.addU8(1); out.addU8(0); // escape, enter
    out.addU8(1);
    const { choiceWindows } = resolveProtocolProfile('860-canary').createGameProtocol();
    const parsed = choiceWindows!.parse(new InputPacket(out.toArrayBuffer()));
    expect(parsed).toMatchObject({ windowId: 0xffffffff, escapeButton: 0, enterButton: 1 });
    const { build } = ask(parsed);
    press('back');
    expect(build).toHaveBeenCalledWith(0xffffffff, 0, 2);
    expect([...new Uint8Array(build.mock.results[0].value.toArrayBuffer())]).toEqual([0xf9, 255, 255, 255, 255, 0, 2]);
  });

  it('keeps the buttons of every other question as the server names them', () => {
    const out = new OutputPacket();
    out.addU32(7); out.addString('Sure?'); out.addString('Delete it?');
    out.addU8(2); out.addString('Yes'); out.addU8(1); out.addString('No'); out.addU8(0);
    out.addU8(0); out.addU8(1); out.addU8(0); out.addU8(0);
    const parsed = resolveProtocolProfile('860-canary').createGameProtocol().choiceWindows!.parse(new InputPacket(out.toArrayBuffer()));
    expect(parsed).toMatchObject({ escapeButton: 1, enterButton: 0 });
    ask(parsed);
    expect(shown()!.querySelector('.marked')!.textContent).toBe('No');
    expect(shown()!.querySelector<HTMLElement>('.text')!.dataset.padScroll).toBe('stick');
  });

  it('tells when an answer makes the server log the character out', () => {
    const canary = makeClient('860-canary'), loggingOut = vi.fn();
    bindChoiceWindows(canary.client, noPad, loggingOut);
    vi.spyOn(canary.protocol.choiceWindows!, 'parse').mockReturnValue({ ...question, logoutButton: 1 });
    for (const [answer, times] of [['back', 0], ['activate', 1]] as const) {
      const out = new OutputPacket();
      out.addU8(canary.protocol.serverOpcodes.ChoiceWindow!);
      canary.dispatcher.dispatch(new InputPacket(out.toArrayBuffer()));
      press(answer);
      expect(loggingOut).toHaveBeenCalledTimes(times);
    }
  });

  it('is answered with OK on a remote or a keyboard, once for a held key', () => {
    const { build } = ask();
    const key = (key: string, repeat = false) => shown()!.dispatchEvent(new KeyboardEvent('keydown', { key, repeat, bubbles: true, cancelable: true }));
    key('ArrowDown'); key('Enter', true);
    expect(build).not.toHaveBeenCalled();
    key('Enter');
    expect(build).toHaveBeenCalledWith(77, 1, 6);
  });

  it('can always be closed', () => {
    const { send } = ask({ buttons: [], choices: [], escapeButton: 255, enterButton: 255 });
    press('activate', 'back');
    expect(shown()).toBeNull();
    expect(send).not.toHaveBeenCalled();
  });
});
