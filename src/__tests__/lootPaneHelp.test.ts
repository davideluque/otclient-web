// @vitest-environment happy-dom
// #699: the focused container window explains itself, and feedback waits for the server.
import { afterEach, expect, it, vi } from 'vitest';
import { ContainerManager } from '../lib/containers';
import { createContainerPane } from '../lib/containerPane';
import { lootFocusHint } from '../lib/controllerHints';
import { buttonName, combo, resetButtonNames, setFamilyChoice } from '../lib/gamepad/buttonNames';
import { bindLootPanes, type LootPaneLabels } from '../lib/gamepad/lootPanes';
import { GameProtocol } from '../lib/net/7.6/GameProtocol';
import type { GameClient } from '../lib/net/common/GameClient';
import type { MapTileItem, WirePosition } from '../lib/net/common/types';
import { Direction } from '../lib/player';

afterEach(() => { document.body.replaceChildren(); resetButtonNames(); vi.restoreAllMocks(); });

const FOOD = 120, BAG = 111, STACK = 110;

function setup(labels: LootPaneLabels = {}) {
  const manager = new ContainerManager();
  // The real window list, subscribed first as in the game, so the help lands in drawn windows.
  const windows = createContainerPane(document.body);
  manager.subscribe(() => windows.update(manager.list));
  const send = vi.fn();
  const client = { getProtocol: () => new GameProtocol(), send } as unknown as GameClient;
  const notice = vi.fn();
  const pos: WirePosition = {x:11,y:12,z:7};
  const pane = bindLootPanes(client,manager,() => pos,id => id === BAG,id => id === STACK,notice,
    undefined,undefined,undefined,{useVerb: id => id === FOOD ? 'Eat' : id === BAG ? 'Open' : null, ...labels});
  const open = (id:number, items:MapTileItem[] = [{id:STACK,count:3},{id:BAG},{id:FOOD}], hasParent = false) =>
    manager.open({containerId:id,containerItemId:101,name:'Corpse '+id,capacity:6,hasParent,items});
  const help = () => document.querySelector<HTMLElement>('.container-pane [data-pad-focused] .pad-loot-help');
  const texts = (selector:string) => [...help()?.querySelectorAll(selector) ?? []].map(el => el.textContent);
  return {manager,pane,open,send,notice,help,texts,pos};
}

it('puts the main and secondary buttons on the focused window and moves the HUD line to a short reminder', () => {
  const {pane,open,help,texts} = setup();
  open(2);
  expect(help()).toBeNull();
  pane.focus('container:2');
  expect(texts('.pad-loot-item')).toEqual(['Stack of 3']);
  expect(texts('.pad-loot-main li')).toEqual([
    buttonName('cross')+' Use, hold: Move', buttonName('square')+' Take', buttonName('create')+' Take all',
    buttonName('circle')+' Back, hold: Close']);
  expect(texts('.pad-loot-minor li')).toEqual([buttonName('triangle')+' More']);
  expect(help()?.querySelectorAll('.pad-badge')).toHaveLength(5);
  expect(pane.legend).toBe(lootFocusHint(buttonName));
  expect(pane.legend).toContain(buttonName('cross'));
  pane.leave();
  expect(document.querySelector('.pad-loot-help')).toBeNull();
  pane.destroy();
});

it('names the selected item from what the client knows and offers its verb: Open for a bag, Eat for food', () => {
  const {pane,open,texts} = setup();
  open(2); pane.focus('container:2');
  pane.move(Direction.East);
  expect(texts('.pad-loot-item')).toEqual(['Bag']);
  expect(texts('.pad-loot-main li')[0]).toBe(buttonName('cross')+' Open, hold: Move');
  pane.move(Direction.East);
  expect(texts('.pad-loot-item')).toEqual(['Food']);
  expect(texts('.pad-loot-main li')[0]).toBe(buttonName('cross')+' Eat, hold: Move');
  pane.action('pane:options');
  expect([...document.querySelectorAll('.action-sheet button')].map(b => b.textContent)).toContain('Eat');
  pane.destroy();
});

it('follows a change of pad family without waiting for the next server update', () => {
  const {pane,open,texts} = setup();
  open(2); pane.focus('container:2');
  setFamilyChoice('xbox');
  expect(texts('.pad-loot-main li')[0]).toBe(buttonName('cross','xbox')+' Use, hold: Move');
  pane.destroy();
});

it('says Empty and offers only Close for an empty container', () => {
  const {pane,open,texts} = setup();
  open(2,[]); pane.focus('container:2');
  expect(texts('.pad-loot-item')).toEqual(['Empty']);
  expect(texts('.pad-loot-main li')).toEqual([buttonName('circle')+' Back, hold: Close']);
  expect(texts('.pad-loot-minor li')).toEqual([]);
  pane.destroy();
});

it('says Empty once the last item is taken', () => {
  const {pane,manager,open,texts} = setup();
  open(2,[{id:STACK,count:3}]); pane.focus('container:2');
  pane.action('pane:take'); manager.removeItem(2,0);
  expect(texts('.pad-loot-item')).toEqual(['Empty']);
  pane.destroy();
});

it('says Taken only after the server removes the item, and shows a refusal instead when the backpack is full', () => {
  const {pane,manager,open,send,notice} = setup();
  open(2); pane.focus('container:2');
  pane.action('pane:take');
  expect(send).toHaveBeenCalledTimes(1);
  expect(notice).not.toHaveBeenCalled();
  manager.removeItem(2,0);
  expect(notice).toHaveBeenLastCalledWith('Taken.');
  notice.mockClear();
  pane.action('pane:take');
  pane.refused('You cannot put more objects in this container.');
  expect(notice).toHaveBeenLastCalledWith('You cannot put more objects in this container.');
  manager.removeItem(2,0); // a later, unrelated change is not a success
  expect(notice).not.toHaveBeenCalledWith('Taken.');
  pane.destroy();
});

it('counts part of a stack leaving as Taken, and ignores an unrelated status line', () => {
  const {pane,manager,open,notice} = setup();
  pane.refused('You are exhausted.');
  expect(notice).not.toHaveBeenCalled();
  open(2); pane.focus('container:2');
  pane.action('pane:options');
  [...document.querySelectorAll<HTMLButtonElement>('.action-sheet button')].find(b => b.textContent === 'Take some…')!.click();
  [...document.querySelectorAll<HTMLButtonElement>('[data-pad-dialog] button')].find(b => b.textContent === 'Take')!.click();
  manager.updateItem(2,0,{id:STACK,count:2});
  expect(notice).toHaveBeenLastCalledWith('Taken.');
  pane.destroy();
});

it('explains a container that closes by itself and removes its help', () => {
  const {pane,manager,open,notice} = setup();
  open(2); pane.focus('container:2');
  manager.close(2);
  expect(pane.focused).toBe(false);
  expect(notice).toHaveBeenLastCalledWith('The container closed.');
  expect(document.querySelector('.pad-loot-help')).toBeNull();
  pane.destroy();
});

it('the player closing it says nothing extra', () => {
  const {pane,manager,open,notice} = setup();
  open(2); pane.focus('container:2');
  pane.action('pane:close'); manager.close(2);
  expect(notice).not.toHaveBeenCalled();
  pane.destroy();
});

it('damage while looting drops the help and forgets a pending take', () => {
  const {pane,manager,open,notice} = setup();
  open(2); pane.focus('container:2');
  pane.action('pane:take');
  pane.attacked(true);
  expect(document.querySelector('.pad-loot-help')).toBeNull();
  expect(notice).toHaveBeenLastCalledWith(expect.stringContaining('damage'));
  manager.removeItem(2,0);
  expect(notice).not.toHaveBeenCalledWith('Taken.');
  pane.destroy();
});

it('with two windows open, says which one is active and how to switch with the real binding', () => {
  const next = vi.fn(() => combo('l1','r3'));
  const {pane,open,texts} = setup({nextPane: next});
  open(1); open(2);
  pane.focus('container:2');
  expect(texts('.pad-loot-switch')).toEqual(['Window 2 of 2 · '+combo('l1','r3')+' Next']);
  pane.focus('container:1');
  expect(texts('.pad-loot-switch')).toEqual(['Window 1 of 2 · '+combo('l1','r3')+' Next']);
  expect(document.querySelectorAll('.pad-loot-help')).toHaveLength(1);
  next.mockReturnValue('');
  pane.move(Direction.East);
  expect(texts('.pad-loot-switch')).toEqual(['Window 1 of 2']);
  pane.destroy();
});

it('a nested bag names the way back up', () => {
  const {pane,open,texts} = setup();
  open(2,[{id:FOOD}],true); pane.focus('container:2');
  expect(texts('.pad-loot-minor li')).toContain(combo('l1','circle')+' Up a level');
  pane.destroy();
});

it('uses with a tap, and hands the item to the inventory with a hold, which gives the place back (#832)', () => {
  const pickUp = vi.fn<NonNullable<LootPaneLabels['pickUp']>>(() => { pane.leave(); });
  const {pane,open,send,texts} = setup({pickUp, tapVerb: id => id === FOOD ? 'Eat' : id === STACK ? null : 'Open'});
  open(2); pane.focus('container:2');
  expect(texts('.pad-loot-main li')[0]).toBe(buttonName('cross')+' Hold: Move'); // Only worn: a tap does nothing.
  pane.armPrimary(); pane.action('pane:use');
  expect(send).not.toHaveBeenCalled();
  pane.move(Direction.East); pane.move(Direction.East);
  pane.armPrimary(); pane.action('pane:use');
  expect(send.mock.calls[0][0].toUint8Array()[0]).toBe(0x82);
  pane.armPrimary(); pane.action('pane:move');
  expect(pickUp.mock.calls[0][0]).toEqual({place:2,index:2});
  expect(pane.focused).toBe(false);
  pickUp.mock.calls[0][1]();
  expect(texts('.pad-loot-item')).toEqual(['Food']);
  expect(send).toHaveBeenCalledOnce();
  pane.destroy();
});

it('names the item where the server\'s items have names', () => {
  const {pane,open,texts} = setup({nameOf: id => id === STACK ? 'gold coin' : id === FOOD ? 'ham' : null});
  open(2); pane.focus('container:2');
  expect(texts('.pad-loot-item')).toEqual(['Gold coin × 3']);
  pane.move(Direction.East);
  expect(texts('.pad-loot-item')).toEqual(['Bag']);
  pane.move(Direction.East);
  expect(texts('.pad-loot-item')).toEqual(['Ham']);
  pane.destroy();
});

it('on a kill cross only takes everything: no hold, and square and triangle for one item', () => {
  const {pane,open,texts,pos} = setup();
  pane.expectWorld(2,pos,false,101,true); open(2);
  expect(pane.holds('cross')).toBe(false);
  expect(texts('.pad-loot-main li')).toEqual([
    buttonName('cross')+' Take all', buttonName('square')+' Take', buttonName('circle')+' Close']);
  pane.destroy();
});
