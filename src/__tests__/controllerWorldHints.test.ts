// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest';
import { Container } from 'pixi.js';
import { bindControllerWorld } from '../lib/gamepad/worldControls';
import type { GameWorld } from '../lib/GameWorld';
import type { InteractionsHandle, TileActions } from '../lib/jamera/interactions';
import type { CombatBindingHandle } from '../lib/jamera/combatBinding';

afterEach(() => { vi.restoreAllMocks(); document.body.replaceChildren(); });

function setup(tile: Partial<TileActions>, moving = () => false, attackTarget = vi.fn(() => true), followTarget = vi.fn(() => true)) {
  const clock = vi.spyOn(performance, 'now').mockReturnValue(0);
  const root = new Container();
  const world = { playerX: 100, playerY: 100, playerZ: 7, selfSteps: 0,
    getCreature: () => ({direction: 1}), onChange: vi.fn() } as unknown as GameWorld;
  const interactions = { describeTile: () => ({inReach:true, ...tile}), useTile: () => true } as unknown as InteractionsHandle;
  const controls = bindControllerWorld(root, world, interactions, id => id === 42,
    {attackTarget, followTarget} as unknown as CombatBindingHandle, undefined, moving);
  function frame(now: number, held = false, highlight = false) {
    clock.mockReturnValue(now);
    return controls.update(true, () => 'R3', held, highlight, now);
  }
  return {controls, frame, root};
}

it('waits 300 ms after the last rendered motion frame, including a glide after releasing input', () => {
  let moving = true;
  const {controls, frame} = setup({sceneryPrompt: true, use:'open', creatureId:null}, () => moving);
  expect(frame(50, true)).toBe('');
  expect(frame(600)).toBe('');
  moving = false;
  expect(frame(899)).toBe('');
  expect(frame(900)).toBe('R3 · Open');
  expect(frame(901, true)).toBe('');
  controls.destroy();
});

it.each([{creatureId:42, sceneryPrompt:true, use:'open'}, {canPickUp:true}, {canUseWith:true}])(
  'keeps the settled prompt silent for a monster or loose item', tile => {
    const {controls, frame} = setup(tile as Partial<TileActions>);
    expect(frame(1000)).toBe('');
    controls.destroy();
  });

it('describes a walk-on staircase without offering a use action', () => {
  const {controls, frame} = setup({walkOnTransition:'stairs', creatureId:null});
  expect(frame(300)).toBe('Walk onto stairs');
  expect(controls.use()).toBe('Nothing to use here');
  controls.destroy();
});

it.each([{creatureId:42}, {canPickUp:true}, {canUseWith:true}])('keeps quiet about stairs under a competing interaction', tile => {
  const {controls, frame} = setup({walkOnTransition:'stairs', ...tile});
  expect(frame(900)).toBe('');
  controls.destroy();
});

it('restarts each action flash even with the continuous outline turned on', () => {
  const {controls, frame, root} = setup({sceneryPrompt:true, use:'use', creatureId:null});
  frame(400, false, true);
  controls.use();
  const pulse = root.getChildByLabel('Controller interaction flash')!;
  frame(500, false, true);
  expect(pulse.alpha).toBeLessThan(1);
  controls.use();
  expect(pulse.alpha).toBe(1);
  frame(680, false, true);
  expect(pulse.visible).toBe(false);
  expect(root.getChildByLabel('Controller interaction tile')?.visible).toBe(true);
  controls.destroy();
});

it.each([false, true])('flashes a monster tile only when combat accepts the action (%s)', accepted => {
  const attack = vi.fn(() => accepted);
  const {controls, root} = setup({creatureId:42}, undefined, attack);
  controls.use();
  expect(attack).toHaveBeenCalledWith(42);
  expect(root.getChildByLabel('Controller interaction flash')?.visible).toBe(accepted);
  controls.destroy();
});

const sheetLabels = () => [...document.querySelectorAll('.action-sheet button')].map(b => b.textContent);

it.each([[42, true], [43, true]])('offers Follow for any creature id %i on the tile (monster or not)', (id) => {
  const followTarget = vi.fn(() => true);
  const {controls} = setup({creatureId:id}, () => false, undefined, followTarget);
  controls.options();
  expect(sheetLabels()).toContain('Follow');
  (document.querySelector('.action-sheet button:nth-last-child(2)') as HTMLButtonElement).click();
  expect(followTarget).toHaveBeenCalledWith(id);
  controls.destroy();
});

it('hides Follow when no creature stands on the aimed tile', () => {
  const {controls} = setup({creatureId:null, canLook:true});
  controls.options();
  expect(sheetLabels()).not.toContain('Follow');
  document.body.replaceChildren();
  controls.destroy();
});

it('offers Rotate only when the aimed tile reports a rotatable item', () => {
  const {controls} = setup({creatureId:null, canRotate:true});
  controls.options();
  expect(sheetLabels()).toContain('Rotate');
  document.body.replaceChildren();
  const plain = setup({creatureId:null, canLook:true});
  plain.controls.options();
  expect(sheetLabels()).not.toContain('Rotate');
  controls.destroy();
  plain.controls.destroy();
});
