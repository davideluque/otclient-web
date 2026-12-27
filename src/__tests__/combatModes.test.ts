// @vitest-environment happy-dom

import { afterEach, describe, expect, it, vi } from 'vitest';
import { createCombatModes } from '../lib/combatModes';
import type { CombatModesState } from '../lib/combatModes';
import { bindCombatModes } from '../lib/jamera/combatModesBinding';
import { GameProtocol } from '../lib/net/7.6/GameProtocol';
import type { GameClient } from '../lib/net/common/GameClient';

afterEach(() => {
  document.body.replaceChildren();
  localStorage.clear();
});

describe('createCombatModes', () => {
  it('sanitizes invalid runtime state ', () => {
    const modes = createCombatModes({ fightMode: 0, chase: 'yes', secure: 'no' } as unknown as Partial<CombatModesState>);
    expect(modes.state).toEqual({ fightMode: 2, chase: false, secure: true });

    modes.setState({ fightMode: 99, chase: true, secure: false } as unknown as Partial<CombatModesState>);
    expect(modes.state).toEqual({ fightMode: 2, chase: true, secure: false });
  });
});

describe('bindCombatModes', () => {
  function makeClient() {
    const protocol = new GameProtocol();
    const sent: number[][] = [];
    const client = {
      getProtocol: () => protocol,
      send: (p: { toUint8Array(): Uint8Array }) => sent.push([...p.toUint8Array()]),
    } as unknown as GameClient;
    return { client, sent };
  }

  it('sends 0xA0 with the wire bytes on bind and on every change, and persists', () => {
    const { client, sent } = makeClient();
    const binding = bindCombatModes(client);
    // Login sync with defaults: balanced, no chase, secure on.
    expect(sent[0]).toEqual([0xa0, 2, 0, 1]);

    binding.update({ fightMode: 3 }); // → defensive
    expect(sent[1]).toEqual([0xa0, 3, 0, 1]);

    // A new session restores the persisted state and re-syncs it.
    const second = makeClient();
    bindCombatModes(second.client);
    expect(second.sent[0]).toEqual([0xa0, 3, 0, 1]);
  });

  it('does not count the login sync as something the player did', () => {
    const { client } = makeClient();
    const send = vi.spyOn(client, 'send');
    const binding = bindCombatModes(client);
    expect(send).toHaveBeenLastCalledWith(expect.anything(), false);
    binding.update({ fightMode: 3 });
    expect(send).toHaveBeenLastCalledWith(expect.anything(), true);
  });

  it('falls back to safe defaults when persisted combat modes are invalid', () => {
    localStorage.setItem('jamera.combatModes', JSON.stringify({ fightMode: 0, chase: 'yes', secure: 'no' }));
    const { client, sent } = makeClient();

    const binding = bindCombatModes(client);

    expect(binding.modes.state).toEqual({ fightMode: 2, chase: false, secure: true });
    expect(sent[0]).toEqual([0xa0, 2, 0, 1]);
  });

  it('keeps them for each character, starting with what the browser had', () => {
    localStorage.setItem('jamera.combatModes', JSON.stringify({ fightMode: 3 }));
    const bind = (who: string) => bindCombatModes(makeClient().client, undefined, undefined, undefined, who);
    const ann = bind('ann');
    expect(ann.modes.state.fightMode).toBe(3);
    ann.update({ fightMode: 1, secure: false });
    expect(bind('ann').modes.state).toEqual({ fightMode: 1, chase: false, secure: false });
    expect(bind('bob').modes.state).toEqual({ fightMode: 3, chase: false, secure: true });
  });

  it('gives the choice to the server and takes a newer one, also into this fight (#965)', () => {
    const { client, sent } = makeClient(), secure: boolean[] = [];
    const ann = bindCombatModes(client, undefined, undefined, on => { secure.push(on); }, 'ann');
    expect(ann.kept!.read()).toEqual({ fight: '' }); // Nobody chose anything.
    ann.update({ chase: true });
    const text = ann.kept!.read();
    expect(text).toEqual({ fight: '{"fightMode":2,"chase":true,"secure":true}' });
    // Off for one fight only: the choice stays on.
    ann.liftSecure();
    ann.update({ fightMode: 1 });
    expect(ann.kept!.read().fight).toContain('"secure":true');
    ann.kept!.write({ fight: '{"fightMode":3,"chase":false,"secure":false}' });
    expect(sent[sent.length - 1]).toEqual([0xa0, 3, 0, 0]);
    expect(secure[secure.length - 1]).toBe(false);
    expect(ann.kept!.read()).toEqual({ fight: '{"fightMode":3,"chase":false,"secure":false}' });
    ann.kept!.write({ fight: '{' });
    expect(ann.modes.state.fightMode).toBe(3);
    ann.kept!.write({ fight: '{"secure":"no"}' });
    expect(ann.modes.state).toEqual({ fightMode: 2, chase: false, secure: true });
    // The answer comes in the middle of a fight with secure mode off: only the end of that fight brings it back.
    ann.liftSecure();
    ann.kept!.write({ fight: '{"fightMode":1,"chase":true,"secure":true}' });
    expect(ann.secureLifted).toBe(true);
    expect(sent[sent.length - 1]).toEqual([0xa0, 1, 1, 0]);
    expect(ann.kept!.read()).toEqual({ fight: '{"fightMode":1,"chase":true,"secure":true}' });
    ann.restoreSecure();
    expect(sent[sent.length - 1]).toEqual([0xa0, 1, 1, 1]);
    // Off by choice: then it stays off after the fight.
    ann.liftSecure();
    ann.kept!.write({ fight: '{"fightMode":1,"chase":true,"secure":false}' });
    ann.restoreSecure();
    expect(sent[sent.length - 1]).toEqual([0xa0, 1, 1, 0]);
    expect(bindCombatModes(makeClient().client).kept).toBeNull();
  });
});
