import { afterEach, expect, it, vi } from 'vitest';
import { createLootList, lootAction } from '../lib/loot/lootList';
import { InputPacket } from '../lib/net/common/InputPacket';
import { resolveProtocolProfile } from '../lib/net/createProtocol';

const wire = resolveProtocolProfile('860').createGameProtocol().lootList!;
const offer = 'can loot-list';
const full = Array.from({ length: 500 }, (_, i) => i + 1).join(' ');

function setup(part?: string) {
  const sent: string[] = [], notice = vi.fn();
  const loot = createLootList(wire, packet => {
    const input = new InputPacket(packet.toArrayBuffer());
    expect([input.getU8(), input.getU8()]).toEqual([0x32, 70]);
    sent.push(input.getString());
    return true;
  }, notice);
  if (part) loot.receive(part);
  loot.receive(offer);
  return { loot, sent, notice };
}

afterEach(() => { vi.useRealTimers(); });

it('reads both lists as a whole, including empty ones, and keeps the revision as sent', () => {
  expect(wire.parse('part loot 12345678901234567890 all never only')).toEqual({
    revision: '12345678901234567890', state: { choice: 'all', never: [], only: [] },
  });
  const { loot, sent, notice } = setup('part loot 8 except never 65535 1 only 1');
  expect(loot.state).toEqual({ choice: 'except', never: [65535, 1], only: [1] });
  expect(notice).not.toHaveBeenCalled();
  loot.choose('all');
  expect(sent).toEqual(['put loot 8 all never 65535 1 only 1']);
  expect(wire.parse('can loot-list ')).toBeUndefined();
  for (const bad of ['no never only', 'all only', 'only never', 'except never 0 only', 'all never 65536 only',
    'all never only 2 2', 'only never 2 2 only', 'all never  1 only', 'all never only ', 'all never only 2.5',
    'all never -2 only', 'all never only only', 'all never 2x only', 'all never ' + full + ' only 7']) {
    expect(wire.parse('part loot 1 ' + bad), bad).toBeUndefined();
  }
});

it('offers nothing before the server does and starts from everything without a part', () => {
  const send = vi.fn(() => true);
  const loot = createLootList(wire, send, vi.fn());
  loot.receive('can loot-nearby');
  expect(lootAction(loot, 3)).toBeUndefined();
  loot.choose('only');
  loot.toggle(3);
  expect(send).not.toHaveBeenCalled();
  expect(loot.state).toEqual({ choice: 'all', never: [], only: [] });
  expect(resolveProtocolProfile('761').createGameProtocol().lootList).toBeUndefined();
});

it('switches on exclusions once, keeps both lists and sends changes together after the first answer', () => {
  const { loot, sent, notice } = setup();
  const action = () => lootAction(loot, 5)!;
  expect(action().label).toBe('Never loot this');
  action().onSelect();
  expect(action().label).toBe('Loot this again');
  expect(notice).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('All but my list'));
  loot.toggle(8);
  action().onSelect();
  loot.choose('only');
  expect(action().label).toBe('Always loot this');
  action().onSelect();
  expect(action().label).toBe('Stop looting this');
  expect(sent).toEqual(['put loot 0 except never 5 only']);
  loot.receive('saved loot 19');
  expect(sent[1]).toBe('put loot 19 only never 8 only 3031 3035 3043 5');
  loot.receive('saved loot 23');
  expect(sent).toHaveLength(2);
  action().onSelect();
  expect(loot.state).toEqual({ choice: 'only', never: [8], only: [3031, 3035, 3043] });
});

it('gives the three coins once and respects an empty list that was already in use', () => {
  const { loot, sent } = setup();
  loot.choose('only');
  expect(loot.state.only).toEqual([3031, 3035, 3043]);
  for (const id of loot.state.only) loot.toggle(id);
  loot.choose('except');
  loot.choose('only');
  expect(loot.state.only).toEqual([]);
  loot.receive('saved loot 1');
  expect(sent[1]).toBe('put loot 1 only never only');
  const again = setup('part loot 2 only never only').loot;
  again.choose('all');
  again.choose('only');
  expect(again.state.only).toEqual([]);
});

it('takes the other device’s version over all pending changes, including its revision', () => {
  const { loot, sent, notice } = setup('part loot 4 except never 5 only');
  loot.toggle(3);
  loot.toggle(7);
  loot.receive('part loot 9 only never only 8');
  expect(loot.state).toEqual({ choice: 'only', never: [], only: [8] });
  expect(notice).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('another device'));
  expect(sent).toHaveLength(1);
  loot.toggle(8);
  expect(sent[1]).toBe('put loot 9 only never only');
});

it('can try the initial coins again after the first save was refused', () => {
  const { loot } = setup();
  loot.choose('only');
  loot.receive('refused loot invalid');
  expect(loot.state.choice).toBe('all');
  loot.choose('only');
  expect(loot.state.only).toEqual(wire.coins);
});

it('restores the last acknowledged edit on refusal and drops later edits too', () => {
  const { loot, sent, notice } = setup();
  loot.choose('except');
  loot.toggle(2);
  loot.receive('saved loot 3');
  loot.toggle(5);
  loot.receive('refused loot invalid');
  expect(loot.state).toEqual({ choice: 'except', never: [], only: [] });
  expect(notice).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('could not be saved'));
  loot.choose('all');
  expect(sent).toEqual(['put loot 0 except never only', 'put loot 3 except never 2 only', 'put loot 3 all never only']);
});

it('waits three seconds even when edited, retries the latest state and stops on logout', () => {
  vi.useFakeTimers();
  const { loot, sent, notice } = setup('part loot 4 except never only');
  loot.toggle(1);
  loot.receive('refused loot wait');
  loot.toggle(2);
  vi.advanceTimersByTime(2999);
  expect(sent).toHaveLength(1);
  vi.advanceTimersByTime(1);
  expect(sent[1]).toBe('put loot 4 except never 1 2 only');
  loot.receive('refused loot wait');
  loot.destroy();
  vi.advanceTimersByTime(3000);
  expect(sent).toHaveLength(2);
  expect(notice).not.toHaveBeenCalled();
});

it('counts both lists together and still lets the player remove an item', () => {
  const { loot, sent, notice } = setup('part loot 3 except never ' + full.replace(/ 500$/, '') + ' only 1');
  loot.toggle(500);
  expect(notice).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('full'));
  expect(sent).toEqual([]);
  loot.toggle(499);
  expect(sent).toHaveLength(1);
  expect(loot.state.never).toHaveLength(498);
  const all = setup('part loot 7 all never ' + full + ' only');
  all.loot.choose('only');
  all.loot.toggle(501);
  expect(all.loot.state.choice).toBe('all');
  expect(all.sent).toEqual([]);
});

it('answers a choice in a menu, and stays quiet on the page', () => {
  const { loot, notice } = setup('part loot 1 except never only');
  const press = () => { lootAction(loot, 5)!.onSelect(); return notice.mock.lastCall?.[0]; };
  expect(press()).toBe('Never looted from now on.');
  expect(press()).toBe('Looted again from now on.');
  loot.choose('only');
  expect(press()).toBe('Always looted from now on.');
  expect(press()).toBe('No longer looted.');
  loot.toggle(5);
  expect(notice).toHaveBeenCalledTimes(4);
});
