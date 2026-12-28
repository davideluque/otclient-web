// @vitest-environment happy-dom
// The letters with tips for new players (#1043): when one comes, when it goes, and that nothing meant for the game reads it.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import readInTests from '../../scripts/letters-read.mjs?raw';
import { controlTable, decided, keyTable } from '../lib/controls/table';
import { resetDeviceSettingCache, saveDeviceSetting } from '../lib/deviceSettings';
import { firstBindings } from '../lib/gamepad/bindings';
import { defaultGestures } from '../lib/gamepad/gestures';
import { idle, mapFrame, type Button, type Snapshot } from '../lib/gamepad/mapping';
import { createLetterBox } from '../lib/letters/letterBox';
import { comes, letterButtons, LETTERS, letterText, type Buttons, type Facts, type Letter, type Way } from '../lib/letters/letters';
import { openLetter, READ_MS } from '../lib/letters/letterWindow';
import { pictureUrl } from '../lib/letters/pictures';
import { BACK_MS, createPostman, GAP_MS, QUIET_MS } from '../lib/letters/postman';
import { deedOf, deedOfTap } from '../lib/ui/mouseRules';
import { whileFull } from './fullStorage';

const ways: Way[] = ['pad', 'touch', 'keys'];
const all: Buttons = { heal: '{cross}', strike: '{square}', attack: '{r2}', use: '{r3}', loot: '{cross}' };
const calm: Facts = { steps: 0, level: 1, monster: false, target: false, hurt: false, body: false, wayUp: false, person: false, depot: false,
  halfLost: false, newSpells: false };
const letter = (id: string): Letter => LETTERS.find(one => one.id === id)!;

beforeEach(() => localStorage.clear());
afterEach(() => { resetDeviceSettingCache('classicControls'); vi.useRealTimers(); vi.unstubAllEnvs(); vi.restoreAllMocks(); document.body.replaceChildren(); document.documentElement.className = ''; localStorage.clear(); });

/** The game, a quarter of a second at a time. */
function game(buttons = all) {
  const box = createLetterBox(), postman = createPostman(box);
  const at = { now: 0, free: true, facts: { ...calm } };
  const look = () => postman.look({ ...at, buttons, free: () => at.free })?.id ?? null;
  return {
    box, postman, at, look,
    /** The letter after so many milliseconds in which nothing else changes. */
    wait(ms: number): string | null { let seen = look(); for (let left = ms; left > 0; left -= 250) { at.now += 250; seen = look(); } return seen; },
    ok(): void { postman.read(at.now); },
  };
}

describe('when a letter comes', () => {
  it('is the first quiet moment, and two minutes after the last one', () => {
    const play = game();
    expect(play.look()).toBeNull();
    expect(play.wait(QUIET_MS)).toBe('welcome');
    expect(play.wait(60_000)).toBe('welcome'); // It waits for OK.
    play.ok();
    play.at.facts.steps = 10;
    expect(play.wait(GAP_MS - 500)).toBeNull();
    expect(play.wait(500)).toBe('two-spells');
  });

  it.each<[string, Partial<Facts> | null]>([
    ['a target', { target: true }], ['a monster in view', { monster: true }],
    ['damage', { hurt: true }], ['an open window or typing', null],
  ])('is never during %s, and one that is there goes and comes back unread', (_what, change) => {
    for (const id of LETTERS.map(one => one.id)) {
      localStorage.clear();
      const play = game();
      for (const other of LETTERS) if (other.id !== id) play.box.read(other);
      const moment: Facts = { ...calm, steps: 10, level: id === 'two-spells' ? 1 : 9, body: true, wayUp: true, person: true, depot: true, halfLost: true, newSpells: true };
      const danger = (on: boolean) => { play.at.facts = { ...moment, ...on && change }; play.at.free = !on || !!change; };
      danger(true);
      expect(play.wait(10_000)).toBeNull();
      danger(false);
      expect(play.wait(QUIET_MS)).toBe(id);
      danger(true);
      expect(play.look()).toBeNull();
      danger(false);
      expect(play.wait(BACK_MS - 500)).toBeNull();
      expect(play.wait(500 + QUIET_MS)).toBe(id);
      expect(play.box.unread()).toBe(1);
    }
  });

  it('brings back an interrupted letter even after the player has walked away', () => {
    const play = game();
    play.box.read(letter('welcome'));
    play.at.facts.wayUp = true;
    expect(play.wait(QUIET_MS)).toBe('ladder');
    play.at.facts = { ...calm, monster: true };
    expect(play.look()).toBeNull();
    play.at.facts = { ...calm, steps: 10 };
    expect(play.wait(BACK_MS)).toBe('ladder');
    play.ok();
    expect(play.wait(GAP_MS - 250)).toBeNull();
    expect(play.wait(250)).toBe('two-spells');
  });

  it('reads once in this browser even after a change of controls', () => {
    const play = game();
    for (const one of LETTERS) play.box.read(one);
    for (const way of ways) {
      const later = game(letterButtons(way, [], null));
      later.at.facts = { ...calm, steps: 10, level: 9, halfLost: true, newSpells: true, depot: true, body: true };
      expect(later.postman.done()).toBe(true);
      expect(later.wait(10_000)).toBeNull();
    }
  });

  it('keeps the reason of one that was not read until the next time', () => {
    const play = game();
    play.box.read(letter('welcome'));
    play.at.facts.halfLost = true;
    expect(play.wait(QUIET_MS)).toBe('heal-early');
    const later = game();
    expect(later.wait(QUIET_MS)).toBe('heal-early');
  });
});

describe('the mailbox', () => {
  it('can still read letters for this session when storage is full', () => {
    whileFull(key => key === 'otclient.letters', () => {
      const box = createLetterBox();
      box.arrived(letter('welcome'));
      expect(box.unread()).toBe(1);
      box.read(letter('welcome'));
      expect(box.unread()).toBe(0);
      expect(createLetterBox().list()).toEqual([]);
    });
  });

  it('keeps every letter, newest first, and all are unread again when asked for', () => {
    const box = createLetterBox();
    box.arrived(letter('welcome')); box.read(letter('welcome')); box.arrived(letter('loot'));
    expect(JSON.parse(localStorage.getItem('otclient.letters')!).letters).toEqual({ welcome: true, loot: false });
    const later = createLetterBox();
    expect(later.list().map(one => [one.id, later.isRead(one)])).toEqual([['loot', false], ['welcome', true]]);
    expect(later.unread()).toBe(1);
    later.again();
    expect(createLetterBox().unread()).toBe(2);
    localStorage.setItem('otclient.letters', '{"x":[');
    expect(createLetterBox().list()).toEqual([]);
    localStorage.setItem('otclient.letters', '{"letters":{"loot":true,"other":false,"talk":7}}');
    const odd = createLetterBox();
    expect([odd.list().map(one => one.id), odd.isRead(letter('loot')), odd.unread()]).toEqual([['loot'], true, 0]);
  });
});

describe('what a letter says', () => {
  it('has short words and a picture for every way to play', () => {
    expect(new Set(LETTERS.map(one => one.id)).size).toBe(LETTERS.length);
    // The browser tests start as somebody who has read them all.
    expect(LETTERS.map(one => one.id).filter(id => !readInTests.includes(`'${id}'`))).toEqual([]);
    for (const one of LETTERS) {
      expect(pictureUrl(one.picture), one.id).toBeTruthy();
      for (const way of ways) {
        const text = letterText(one, way, all);
        expect(text.length, text).toBeLessThan(160);
        if (way !== 'pad') expect(letterText(one, way, letterButtons(way, [], null))).not.toMatch(/\{|null|undefined/);
      }
    }
  });

  it('names the buttons that the controls table assigns to each action', () => {
    const buttons = letterButtons('pad', [], { gestures: defaultGestures(), loot: controlTable.hotkeys.loot });
    const words = (id: string) => letterText(letter(id), 'pad', buttons);
    const does = (button: string, ...now: string[]) => {
      const control = controlTable.controls.find(({ buttons, with: held }) => buttons.includes(button) && held.includes(''))!;
      return decided(controlTable, control.press, new Set(now));
    };
    const named = (id: string) => words(id).match(/\{(\w+)\}/)![1];
    expect(does(named('attack'), 'far')).toBe('attack');
    expect(words('attack')).toContain('attack the next monster');
    expect(does(named('ladder'), 'way', 'fight')).toBe('climb');
    expect(does(named('talk'), 'thing')).toBe('use');
    expect(controlTable.actions.use.name).toContain('talk');
    expect(does(named('loot'), 'kill')).toBe('loot');
    expect(does(named('loot'), 'items')).toBe('take');
    expect(does('leftStick')).toBe('walk');
    expect(words('welcome')).toContain('left stick');
    expect(does('options')).toBe('menu');
    const sets = [...words('more-hotkeys').matchAll(/\{(\w+)\}/g)].map(match => does(match[1]));
    expect(sets).toEqual(['set', 'set']);
    const keys = letterText(letter('more-hotkeys'), 'keys', all);
    expect(keys).toContain('Press ' + keyTable.keys.find(row => row.does === 'Next set of hotkeys')!.name);
    expect(keys).toContain(keyTable.keys.find(row => row.does === 'The hotkeys of the second set')!.name.replace('–', ' to '));
  });

  it('follows Classic controls for the mouse and the tap rules for a finger', () => {
    for (const classic of [false, true]) {
      saveDeviceSetting('classicControls', classic);
      for (const [id, thing, action] of [['attack','monster','attack'], ['talk','npc','talk'], ['ladder','climb','use'], ['loot','thing','use']] as const) {
        const words = letterText(letter(id), 'keys', all);
        const button = words.split('-')[0].toLowerCase();
        expect(button).toBe(classic ? 'right' : 'left');
        expect(deedOf(classic ? 'right' : 'left', thing)).toBe(action);
        expect(deedOfTap(thing)).toBe(action);
        expect(letterText(letter(id), 'touch', all)).toMatch(/^Tap /);
      }
    }
    expect(letterText(letter('loot'), 'touch', all)).toContain('Tap an item once');
    expect(letterText(letter('talk'), 'touch', all)).toContain('Tap a coloured word');
  });

  it('follows moved buttons and never guesses a missing one, even in the mailbox', () => {
    const gestures = defaultGestures();
    [gestures.r3, gestures.r2] = [gestures.r2, gestures.r3];
    const moved = letterButtons('pad', [], { gestures, loot: 'circle' });
    expect(letterText(letter('attack'), 'pad', moved)).toContain('{r3}');
    expect(letterText(letter('talk'), 'pad', moved)).toContain('{r2}');
    expect(letterText(letter('loot'), 'pad', moved)).toContain('{circle}');
    gestures.r2.press = '';
    const missing = letterButtons('pad', [], { gestures, loot: 'circle' });
    expect(LETTERS.filter(one => !comes(one, missing)).map(one => one.id)).toEqual(['two-spells', 'ladder', 'talk']);
    expect(letterText(letter('ladder'), 'pad', missing)).not.toMatch(/\{|null/);
  });

  it('names the buttons where this player has the spells', async () => {
    vi.resetModules();
    vi.stubEnv('VITE_CLIENT_VERSION', '860-canary');
    const { FIRST_SPELLS } = await import('../lib/spells');
    const now = await import('../lib/letters/letters');
    const words = firstBindings(FIRST_SPELLS!.none), pad = { gestures: defaultGestures(), loot: 'cross' as const };
    const text = (way: Way) => now.letterText(now.LETTERS.find(one => one.id === 'two-spells')!, way, now.letterButtons(way, words, pad));
    expect(ways.map(text)).toEqual(['{cross}', '[[exura dis]]', '1'].map((heal, i) => {
      const strike = ['{square}', '[[exevo dis flam hur]]', '2'][i];
      return `In the first set, ${heal} heals you and ${strike} attacks in the direction you face.`;
    }));
    [words[0], words[4]] = ['', words[0]];
    expect(text('pad')).toContain('{r1} heals you');
    [words[4], words[5]] = ['', words[4]]; // The controller uses R2 for its own gesture.
    expect(now.letterButtons('pad', words, pad).heal).toBeNull();
  });
});

describe('the letter over the game', () => {
  const names = (button: string) => button.toUpperCase();
  it('uses only Options, even alongside a walk, a hotkey and a later trigger press', () => {
    const pad = (...buttons: Button[]): Snapshot => ({ left: [0,0], right: [0,0], pressed: new Set(buttons) });
    const words = ['exura'];
    const start = mapFrame(idle(), pad(), 'game', words, 0);
    expect(mapFrame(start, pad('options'), 'game', words, 1).actions).toEqual(['menu']);
    const read = mapFrame(start, pad('options', 'cross', 'up'), 'game', words, 1, undefined, undefined, null, undefined, undefined, true);
    expect(read.actions).toEqual(['letter', { cast: 'exura' }]);
    expect(read.held).not.toBeNull();
    const held = mapFrame(read, pad('options', 'r2'), 'game', words, 2);
    expect(held.actions).toEqual(['next']);
    const up = mapFrame(held, pad(), 'game', words, 3);
    expect(mapFrame(up, pad('options'), 'game', words, 4).actions).toEqual(['menu']);
  });

  it('is read with OK only, and not in its first second', () => {
    vi.useFakeTimers({ toFake: ['performance'] });
    const read = vi.fn(), shown = openLetter(letter('attack'), () => letterText(letter('attack'), 'pad', all), () => null, read);
    const ok = shown.el.querySelector('button')!;
    expect(ok.tabIndex).toBe(-1);
    ok.click();
    expect([shown.ok(), read.mock.calls.length]).toEqual([false, 0]);
    vi.advanceTimersByTime(READ_MS);
    shown.el.click();
    expect(read).not.toHaveBeenCalled();
    ok.click();
    expect(read).toHaveBeenCalledOnce();
    shown.close();
    expect(document.querySelector('.gp-letter')).toBeNull();
  });

  it('draws the buttons of the controller, and is no window that takes the game away', async () => {
    document.documentElement.className = 'pad-input';
    const { topSurface } = await import('../lib/ui/openWindows');
    // No element has a size in here. A real window is found with one, so the letter would be, too.
    vi.spyOn(HTMLElement.prototype, 'getClientRects').mockReturnValue([{}] as unknown as DOMRectList);
    const dialog = document.body.appendChild(document.createElement('div'));
    dialog.setAttribute('role', 'dialog');
    expect(topSurface()).toBe(dialog);
    dialog.remove();
    const shown = openLetter(letter('loot'), () => letterText(letter('loot'), 'pad', all), () => names, vi.fn());
    expect(shown.el.querySelector('p .gp-key')?.textContent).toBe('CROSS');
    expect(shown.el.querySelector('.gp-hints')?.textContent).toBe('OPTIONSOK');
    expect(topSurface()).toBeNull();
    expect(document.activeElement).toBe(document.body);
    shown.close();
  });
});
