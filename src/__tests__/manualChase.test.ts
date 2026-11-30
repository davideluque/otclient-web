// @vitest-environment happy-dom
import {expect, it} from 'vitest';
import {bindCombatModes} from '../lib/jamera/combatModesBinding';
import type {GameClient} from '../lib/net/common/GameClient';
import {GameProtocol} from '../lib/net/7.6/GameProtocol';

it('manual input suppresses chase on the wire and preserves the preference through other mode changes', () => {
  localStorage.clear();
  const protocol = new GameProtocol();
  const packets: number[][] = [];
  const client = {
    getProtocol:()=>protocol,
    send:(p:{toUint8Array():Uint8Array})=>packets.push([...p.toUint8Array()]),
  } as unknown as GameClient;
  const modes = bindCombatModes(client);
  try {
    modes.update({chase:true});
    modes.manualDirection(true,true);
    modes.manualDirection(true,true);
    expect(packets.map(p=>p[2])).toEqual([0,1,0]);
    expect(modes.modes.state.chase).toBe(false);
    modes.update({fightMode:3});
    expect(JSON.parse(localStorage.getItem('jamera.combatModes')!).chase).toBe(true);
    modes.deliberateTarget();
    expect(packets.at(-1)?.[2]).toBe(0);
    modes.manualDirection(false,true);
    expect(packets.at(-1)?.[2]).toBe(1);
    modes.stopChase();
    expect(packets.at(-1)?.[2]).toBe(0);
    modes.deliberateTarget();
    expect(packets.at(-1)?.[2]).toBe(1);
  } finally { modes.destroy(); localStorage.clear(); }
});

it('reads the current input before automatic targeting and both explicit chase controls', () => {
  localStorage.clear();
  const protocol = new GameProtocol();
  const packets: number[][] = [];
  const client = {
    getProtocol: () => protocol,
    send: (p: {toUint8Array(): Uint8Array}) => packets.push([...p.toUint8Array()]),
  } as unknown as GameClient;
  let holding = false;
  const modes = bindCombatModes(client, document.body, undefined, () => holding);
  try {
    modes.update({ chase: true });
    holding = true; // Stick changed this frame, before the movement timer.
    modes.beforeTarget();
    expect(packets.at(-1)?.[2]).toBe(0);
    modes.deliberateTarget();
    modes.update({ chase: true });
    modes.modes.el.querySelector<HTMLButtonElement>('[data-role=chase]')!.click();
    expect(packets.slice(2).every(p => p[2] === 0)).toBe(true);
    expect(JSON.parse(localStorage.getItem('jamera.combatModes')!).chase).toBe(true);
    holding = false;
    modes.manualDirection(false, true);
    modes.deliberateTarget();
    expect(packets.at(-1)?.[2]).toBe(1);
  } finally { modes.destroy(); localStorage.clear(); }
});

it('counts only new walking intent while the manual override is in use', () => {
  const client = { getProtocol: () => new GameProtocol(), send: () => {} } as unknown as GameClient;
  let holding = true;
  const modes = bindCombatModes(client, document.body, undefined, () => holding);
  try {
    const heldBeforeSelecting = modes.movementRevision;
    modes.manualDirection(true, true);
    expect(modes.movementRevision).toBe(heldBeforeSelecting);
    holding = false;
    modes.manualDirection(false, true);
    modes.setOverrideEnabled(false);
    const before = modes.movementRevision;
    modes.manualRoute();
    holding = true;
    modes.manualDirection(true, true);
    expect(modes.movementRevision).toBe(before);
  } finally { modes.destroy(); localStorage.clear(); }
});
