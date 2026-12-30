// @vitest-environment happy-dom
// The letters in the game (#1043): what they see in the world, and the mailbox.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { setHotkeyItems } from '../lib/items/hotkeyItems';
import { createLetterBox } from '../lib/letters/letterBox';
import { LETTERS } from '../lib/letters/letters';
import { createGameMenu } from '../lib/gameMenu';
import { pictureUrl } from '../lib/letters/pictures';
import { createLetters, type LettersGame } from '../lib/letters/binding';
import type { Buttons, Way } from '../lib/letters/letters';
import type { PadInput } from '../lib/ui/gamePanel';

const RAT = 1, SAM = 2;
const buttons: Buttons = { heal: '1', strike: '2', attack: '', loot: '', use: '' };
let letters: ReturnType<typeof createLetters>;
const at = (x: number, y: number) => ({ x, y, z: 7 });

function play() {
  const creatures = [] as { id: number; name: string; x: number; y: number; z: number; health: number }[];
  const hotkeys: string[] = [];
  const things = { aim: null as { method: string; tile: { use: string; useVerb: string } } | null, spot: false, verb: {} as Record<string, string>, on: {} as Record<string, number[]> };
  const state = { target: 0, fighting: false, free: true, way: 'keys' as Way, level: 1, mine: null as boolean | null };
  const world = { selfSteps: 5, playerX: 100, playerY: 100, playerZ: 7, canSee: () => true, mayLootAt: () => state.mine,
    getAllCreatures: () => creatures, getCreature: (id: number) => creatures.find(one => one.id === id) };
  const key = ({ x, y }: { x: number; y: number }) => x + ',' + y;
  letters = createLetters({ way: () => state.way, buttons: () => buttons, buttonName: () => null, free: () => state.free });
  letters.enter({ world, hotkeys, padTarget: () => things.aim, canLoot: () => true, fighting: () => state.fighting, targetId: () => state.target, isMonster: (id: number) => id === RAT, isNpc: (id: number) => id === SAM,
    isBody: (id: number) => id === 50, isRope: (id: number) => id === 80,
    itemName: (id: number) => id === 60 ? 'locker' : id === 90 ? 'health potion' : null, level: () => state.level,
    interactions: () => ({ useVerbOf: (id: number) => id === 70 ? 'Eat' : id === 71 ? 'Climb' : id === 72 ? 'Open' : null,
      describeTile: (p: { x: number; y: number }) => ({ inReach: true, use: 'use', ropeSpot: things.spot && key(p) === '100,100', useVerb: things.verb[key(p)] ?? null }),
      containersOn: (p: { x: number; y: number }) => (things.on[key(p)] ?? []).map(thingId => ({ thingId })) }) } as unknown as LettersGame);
  return { creatures, things, state, world, hotkeys };
}
const title = () => document.querySelector('.gp-letter strong')?.textContent ?? null;
const ok = () => document.querySelector<HTMLButtonElement>('.gp-letter button')!.click();
/** Reads the one that is there, and waits for the next. */
function next(): string | null { vi.advanceTimersByTime(1000); if (title()) ok(); vi.advanceTimersByTime(123_000); return title(); }
const rows = () => [...document.querySelectorAll('.list-window .gp-row')].map(row => row.textContent);
const press = (input: PadInput) => document.querySelector('.list-window')!.dispatchEvent(new CustomEvent('pad-input', { cancelable: true, detail: { input, repeat: false } }));

beforeEach(() => { localStorage.clear(); vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout', 'performance', 'Date'] }); });
afterEach(() => { letters.destroy(); setHotkeyItems(null); vi.useRealTimers(); document.body.replaceChildren(); localStorage.clear(); });

it('sees a ladder, somebody to talk to, an own kill and a depot beside the player', () => {
  const { creatures, things, state, world } = play();
  vi.advanceTimersByTime(3000);
  expect(title()).toBe('Welcome to Ardora!');
  things.verb['101,100'] = 'Climb';
  expect(next()).toBe('Up and down');
  things.verb = {};
  creatures.push({ id: SAM, name: 'Sam', ...at(102, 100), health: 100 });
  expect(next()).toBe('Somebody to talk to');
  things.on['99,100'] = [50]; // Somebody else's kill.
  expect(next()).toBeNull();
  const fight = (health: number, mine: boolean | null) => {
    creatures.push({ id: RAT, name: 'Rat', ...at(99, 100), health: 100 });
    state.target = RAT; state.mine = mine;
    vi.advanceTimersByTime(1000);
    creatures.pop()!.health = health; state.target = 0;
    vi.advanceTimersByTime(250);
    state.mine = false; // The loot mark has gone by the time it is quiet.
    vi.advanceTimersByTime(2750);
    return title();
  };
  expect(fight(100, null)).toBeNull(); // It ran away.
  expect(fight(0, false)).toBeNull(); // The server gave it to somebody else.
  expect(fight(0, true)).toBe('Take what they leave');
  things.on = { '100,101': [60] };
  expect(next()).toBeNull(); // Among the beginners nobody knows of one.
  state.level = 8;
  vi.advanceTimersByTime(3000);
  expect(title()).toBe('Your depot');
  letters.spellsCame();
  expect(next()).toBe('Your new hotkeys');
  expect(next()).toBe('Room for more hotkeys');
  world.selfSteps++;
  expect(next()).toBe('Attacking a monster');
});

it('waits for a visible monster to leave even without a target, then follows the current input', () => {
  const { creatures, state } = play();
  creatures.push({ id: RAT, name: 'Rat', ...at(105, 100), health: 100 });
  vi.advanceTimersByTime(5000);
  expect(title()).toBeNull();
  creatures.pop();
  vi.advanceTimersByTime(2250);
  expect(document.querySelector('.gp-letter p')!.textContent).toContain('arrow keys');
  state.way = 'touch';
  vi.advanceTimersByTime(250);
  expect(document.querySelector('.gp-letter p')!.textContent).toContain('round stick');
  vi.advanceTimersByTime(750);
  expect(letters.ok()).toBe(true);
  state.way = 'keys';
  expect(next()).toBeNull();
});

it('comes after the fight that cost half of the health, not in it', () => {
  play();
  letters.health(100, 100);
  letters.health(40, 100);
  vi.advanceTimersByTime(4750);
  expect(title()).toBeNull();
  vi.advanceTimersByTime(2250);
  expect(title()).toBe('Welcome to Ardora!');
  expect(next()).toBe('Stay alive');
  letters.health(39, 100);
  vi.advanceTimersByTime(250);
  expect(title()).toBeNull();
  expect(letters.mark().count).toBe(1);
});

it('takes a press for OK only while a letter is there for a second, else it opens the menu', () => {
  play();
  expect([letters.ready(), letters.ok()]).toEqual([false, false]);
  vi.advanceTimersByTime(2250);
  expect(title()).not.toBeNull();
  expect([letters.ready(), letters.ok()]).toEqual([false, false]);
  vi.advanceTimersByTime(1000);
  expect(letters.ready()).toBe(true);
  expect(letters.ok()).toBe(true);
  expect([title(), letters.ok()]).toEqual([null, false]);
});

it('shows the unread count and changes the seal in the menu and the mailbox', () => {
  play();
  vi.advanceTimersByTime(3500);
  const menu = createGameMenu([{ label: 'Letters', mark: letters.mark, onSelect: letters.open }]);
  const entry = menu.el.querySelector<HTMLButtonElement>('.game-menu-list button')!;
  menu.open();
  expect(entry.getAttribute('aria-label')).toBe('Letters, 1 new');
  expect(entry.querySelector('img')!.getAttribute('src')).toBe(pictureUrl('sealed-letter'));
  entry.click();
  expect(title()).toBeNull();
  press('activate');
  press('back');
  expect(document.querySelector('.list-window .gp-row img')!.getAttribute('src')).toBe(pictureUrl('open-letter'));
  press('back');
  menu.open();
  expect(entry.getAttribute('aria-label')).toBe('Letters');
  expect(entry.querySelector('img')!.getAttribute('src')).toBe(pictureUrl('open-letter'));
  menu.destroy();
});

it('opens every letter again in the mailbox, sealed ones as new', () => {
  const { state } = play();
  letters.open();
  expect(document.querySelector('.list-window .text')!.textContent).toBe('No letters yet. They come while you play.');
  press('back');
  vi.advanceTimersByTime(3000);
  state.free = false; // The menu.
  vi.advanceTimersByTime(250);
  expect(title()).toBeNull();
  letters.open();
  expect(rows()).toEqual(['Welcome to Ardora!New']);
  press('activate');
  expect(document.querySelector('.list-window .gp-title')!.textContent).toBe('Welcome to Ardora!');
  expect(document.querySelector('.list-window .text')!.textContent).toContain('arrow keys');
  state.way = 'touch';
  document.dispatchEvent(new Event('pad-input-changed'));
  expect(document.querySelector('.list-window .text')!.textContent).toContain('round stick');
  press('back');
  expect(rows()).toEqual(['Welcome to Ardora!']);
  expect(letters.mark().count).toBe(0);
  letters.again();
  expect(letters.mark().count).toBe(1);
});

const hint = () => document.querySelector('.gp-hint-line')?.textContent ?? null;
const bag = (itemId: number, ...ids: number[]) => ({ id: 1, name: 'Bag', itemId, capacity: 8, hasParent: false, fromWornSlot: true, items: ids.map(id => ({ id })) });
function afterLetters() {
  const box = createLetterBox();
  for (const letter of LETTERS) box.read(letter);
  vi.advanceTimersByTime(300_000);
  const game = play();
  letters.health(75, 100);
  return game;
}

it('waits eight seconds beside the same monster and takes down the hint when a window or a fight starts', () => {
  const { creatures, state } = afterLetters();
  const rat = { id: RAT, name: 'Rat', ...at(102, 100), health: 100 };
  creatures.push(rat);
  vi.advanceTimersByTime(8000);
  expect(hint()).toBeNull();
  rat.x = 104;
  vi.advanceTimersByTime(250);
  rat.x = 101;
  vi.advanceTimersByTime(8000);
  expect(hint()).toBeNull();
  vi.advanceTimersByTime(250);
  expect(hint()).toBe('Click the rat to attack it.');
  state.way = 'touch';
  vi.advanceTimersByTime(250);
  expect(hint()).toBe('Tap the rat or the red button in the middle of your hotkeys to attack.');
  letters.health(100, 100);
  letters.health(95, 100);
  expect(hint(), 'the rat bites while the player reads').toBe('Tap the rat or the red button in the middle of your hotkeys to attack.');
  vi.advanceTimersByTime(250);
  expect(hint()).toBe('Tap the rat or the red button in the middle of your hotkeys to attack.');
  state.free = false;
  vi.advanceTimersByTime(250);
  expect(hint()).toBeNull();
  state.free = true;
  state.target = RAT;
  vi.advanceTimersByTime(21_000);
  expect(hint()).toBeNull();
  state.target = 0;
  vi.advanceTimersByTime(250);
  expect(hint()).toBeTruthy();
  vi.advanceTimersByTime(8000);
  expect(hint()).toBeNull();
  letters.did('attack');
  vi.advanceTimersByTime(20_000);
  expect(hint()).toBeNull();
  expect(createLetterBox().hints.counts).toEqual({ attack: 2 });
});

it('counts from the arrival of the body and remembers opening a body and a depot', () => {
  const { creatures, state, things } = afterLetters();
  creatures.push({ id: RAT, name: 'Rat', ...at(101, 100), health: 100 });
  state.target = RAT;
  vi.advanceTimersByTime(250);
  state.target = 0;
  creatures.pop()!.health = 0;
  vi.advanceTimersByTime(3000);
  things.on['101,100'] = [50];
  vi.advanceTimersByTime(8000);
  expect(hint()).toBeNull();
  vi.advanceTimersByTime(250);
  expect(hint()).toContain('Click the body');
  letters.bags(undefined, [bag(50), bag(60)]);
  vi.advanceTimersByTime(250);
  expect(hint()).toBeNull();
  expect(createLetterBox().hints.done).toMatchObject({ loot: true, depot: true });
});

it('keeps a closed door and a refused climb to try again, and distinguishes climbing by rope and ladder', () => {
  const { things, world } = afterLetters();
  const here = at(100, 100);
  things.verb['100,100'] = 'Open';
  letters.used(72, here);
  vi.advanceTimersByTime(250);
  expect(hint()).toContain('door');
  things.verb['100,100'] = 'Close';
  vi.advanceTimersByTime(250);
  expect(hint()).toBeNull();
  letters.used(71, here);
  vi.advanceTimersByTime(6000);
  world.playerZ--;
  vi.advanceTimersByTime(250);
  expect(createLetterBox().hints.done).toEqual({ door: true });
  letters.roped({ ...here, z: world.playerZ });
  world.playerZ--;
  vi.advanceTimersByTime(250);
  expect(createLetterBox().hints.done).toEqual({ door: true, rope: true });
});

it('uses the last known contents of this backpack only, after the window goes away', () => {
  const { things, state } = afterLetters(), worn = { id: 1 };
  state.free = false;
  letters.bags(worn, [bag(1, 70, 80)]);
  vi.advanceTimersByTime(250);
  expect(hint()).toBeNull();
  state.free = true;
  letters.bags(worn, []);
  vi.advanceTimersByTime(250);
  expect(hint()).toContain('Click the food');
  letters.used(70);
  things.spot = true;
  vi.advanceTimersByTime(20_250);
  expect(hint()).toBe('Open your bag, then click the rope spot.');
  letters.bags({ id: 1 }, []);
  vi.advanceTimersByTime(20_250);
  expect(hint()).toBe('You need a rope to get up here.');
  things.verb['100,100'] = 'Climb';
  vi.advanceTimersByTime(20_250);
  expect(hint()).toBe('Click the rope spot. Your rope pulls you up.');
});

it('skips a potion on a starting hotkey, then stops for good when the player assigns an item', () => {
  const { hotkeys } = afterLetters();
  setHotkeyItems({
    kinds: { isContainer: () => false, needsTarget: () => true, useVerb: () => null, wornIn: () => null, nameOf: () => 'health potion' },
    carried: () => [], openBags: () => 0, special: () => false, holdsFluid: () => false, picture: () => null, use: vi.fn(), notice: vi.fn(), putOnHotkey: vi.fn(),
  });
  hotkeys.push('item:self:90');
  letters.bags({ id: 1 }, [bag(1, 90)]);
  vi.advanceTimersByTime(250);
  expect(hint()).toBeNull();
  hotkeys.pop();
  vi.advanceTimersByTime(250);
  expect(hint()).toContain('Right-click the potion');
  letters.did('hotkey');
  vi.advanceTimersByTime(21_000);
  expect(hint()).toBeNull();
});

it('gives a letter the whole screen and remembers its subject until five minutes after reading', () => {
  const { things } = play();
  letters.did('map');
  letters.health(100, 100);
  vi.advanceTimersByTime(2500);
  things.verb['100,100'] = 'Climb';
  vi.advanceTimersByTime(1000);
  expect(hint()).toBeNull();
  letters.enable(false);
  ok();
  vi.advanceTimersByTime(122_000);
  expect(title()).toBe('Up and down');
  expect(hint()).toBeNull();
  vi.advanceTimersByTime(1000);
  ok();
  letters.enable(true);
  vi.advanceTimersByTime(299_750);
  expect(hint()).toBeNull();
  vi.advanceTimersByTime(250);
  expect(hint()).toContain('ladder');
});

it('only points to the door the controller would use and leaves the screen clear after a change of aim', () => {
  const { things, state } = afterLetters();
  state.way = 'pad';
  things.verb['101,100'] = 'Open';
  vi.advanceTimersByTime(250);
  expect(hint()).toBeNull();
  things.aim = { method: 'use', tile: { use: 'use', useVerb: 'Open' } };
  vi.advanceTimersByTime(250);
  expect(hint()).toContain('open the door');
  things.aim = null;
  vi.advanceTimersByTime(250);
  expect(hint()).toBeNull();
});
