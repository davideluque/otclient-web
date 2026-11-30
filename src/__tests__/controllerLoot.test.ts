import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ContainerManager } from '../lib/containers';
import { createContainerLoot } from '../lib/gamepad/containerLoot';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());
function fixture() {
  const manager = new ContainerManager();
  manager.open({containerId:3,containerItemId:41,name:'Corpse',capacity:8,hasParent:false,
    items:[{id:80,count:3},{id:80,count:3},{id:81}]});
  const move = vi.fn(() => true);
  const ended = vi.fn();
  const loot = createContainerLoot(manager,move,ended);
  return {manager,move,ended,loot};
}
it('sends one real stack at a time, even when consecutive stacks are identical', () => {
  const {manager,move,ended,loot} = fixture();
  loot.start(3);
  expect(move.mock.calls).toEqual([[3,{id:80,count:3}]]);
  vi.advanceTimersByTime(200);
  expect(move).toHaveBeenCalledTimes(1);
  manager.removeItem(3,0);
  expect(move).toHaveBeenCalledTimes(1);
  vi.advanceTimersByTime(500);
  expect(move.mock.calls.at(-1)).toEqual([3,{id:80,count:3}]);
  manager.removeItem(3,0);
  vi.advanceTimersByTime(500);
  expect(move.mock.calls.at(-1)).toEqual([3,{id:81}]);
  manager.removeItem(3,0);
  expect(ended).toHaveBeenCalledWith(3,'done');
  expect(move).toHaveBeenCalledTimes(3);
  loot.destroy();
});

it.each(['refused','partial','closed','timeout','changed','destroy'])('stops before touching another item on %s', mode => {
  const {manager,move,ended,loot} = fixture();
  loot.start(3);
  if (mode === 'refused') loot.refuse();
  if (mode === 'partial') manager.updateItem(3,0,{id:80,count:2});
  if (mode === 'closed') manager.close(3);
  if (mode === 'changed') manager.removeItem(3,2);
  if (mode === 'destroy') loot.destroy();
  vi.advanceTimersByTime(30000);
  expect(move).toHaveBeenCalledTimes(1);
  if (mode !== 'destroy') expect(ended).toHaveBeenCalledWith(3,mode);
  loot.destroy();
});

it('ignores an update to another window and cancels the delay on teardown', () => {
  const {manager,move,loot} = fixture();
  loot.start(3);
  manager.open({containerId:4,containerItemId:42,name:'My bag',capacity:8,hasParent:false,items:[{id:80}]});
  manager.removeItem(3,0);
  loot.destroy();
  vi.advanceTimersByTime(6000);
  expect(move).toHaveBeenCalledTimes(1);
});

it('stops if an item is inserted between the acknowledgement and the paced move', () => {
  const {manager,move,ended,loot} = fixture();
  loot.start(3);
  manager.removeItem(3,0);
  manager.addItem(3,{id:99});
  vi.advanceTimersByTime(500);
  expect(move).toHaveBeenCalledTimes(1);
  expect(ended).toHaveBeenCalledWith(3,'changed');
  loot.destroy();
});
