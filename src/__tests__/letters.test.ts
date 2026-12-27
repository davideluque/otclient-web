// @vitest-environment happy-dom
// The letters with tips for new players (#1043): when one comes, when it goes, and that nothing meant for the game reads it.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import readInTests from '../../scripts/letters-read.mjs?raw';
import { controlTable, decided } from '../lib/controls/table';
import { firstBindings } from '../lib/gamepad/bindings';
import { createLetterBox } from '../lib/letters/letterBox';
import { aboutButtons, comes, letterButtons, LETTERS, letterText, type Buttons, type Facts, type Letter, type Way } from '../lib/letters/letters';
import { openLetter, READ_MS } from '../lib/letters/letterWindow';
import { pictureUrl } from '../lib/letters/pictures';
import { BACK_MS, createPostman, GAP_MS, QUIET_MS } from '../lib/letters/postman';

const ways: Way[] = ['pad', 'touch', 'keys'];
const all: Buttons = { heal: '{cross}', strike: '{square}', attack: '{r3}', loot: '{cross}', spells: 'Light Healing' };
const calm: Facts = { steps: 0, level: 1, monster: null, target: false, hurt: false, body: false, wayUp: false, person: false, depot: false,
  halfLost: false, newSpells: false, sinceSpells: Infinity };
const letter = (id: string): Letter => LETTERS.find(one => one.id === id)!;

beforeEach(() => localStorage.clear());
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); vi.restoreAllMocks(); document.body.replaceChildren(); document.documentElement.className = ''; localStorage.clear(); });

/** The game, a quarter of a second at a time. */
function game(way: Way = 'keys', buttons = all) {
  const box = createLetterBox(), postman = createPostman(box);
  const at = { now: 0, way, free: true, facts: { ...calm } };
  const look = () => postman.look({ ...at, buttons, free: () => at.free })?.id ?? null;
  return {
    box, postman, at, look,
    /** The letter after so many milliseconds in which nothing else changes. */
    wait(ms: number): string | null { let seen = look(); for (let left = ms; left > 0; left -= 250) { at.now += 250; seen = look(); } return seen; },
    ok(): void { postman.read(at.way, at.now); },
  };
}

describe('letters kept with the character', () => {
  /** What one browser gives the other through the server. */
  const over = (from: ReturnType<typeof createLetterBox>, to: ReturnType<typeof createLetterBox>) => to.kept.write(from.kept.read());
  const browser = () => { localStorage.clear(); return createLetterBox(); };

  it('are read on every device once they were read on one', () => {
    const phone = browser(), tv = browser();
    expect(phone.kept.read()).toEqual({ letters: '' });
    phone.read(letter('welcome'), 'touch'); phone.arrived(letter('attack'));
    tv.read(letter('attack'), 'pad'); tv.arrived(letter('loot'));
    over(phone, tv); over(tv, phone);
    for (const box of [phone, tv]) {
      expect(['welcome', 'attack', 'loot'].map(id => box.isRead(letter(id)))).toEqual([true, true, false]);
      expect(box.unread()).toBe(1);
    }
    // Then the two agree, and nothing goes back and forth.
    const text = tv.kept.read();
    over(phone, tv);
    expect(tv.kept.read()).toEqual(text);
  });

  it('leave the screen when the server says late that they were read on another device', () => {
    const tv = browser();
    tv.read(letter('welcome'), 'pad');
    const phone = browser(), postman = createPostman(phone);
    const look = (now: number) => postman.look({ now, way: 'pad', buttons: all, facts: calm, free: () => true })?.id ?? null;
    look(0);
    expect(look(QUIET_MS)).toBe('welcome');
    over(tv, phone);
    expect(look(QUIET_MS + 250)).toBeNull();
  });

  it('stay unread everywhere after "show them again"', () => {
    vi.useFakeTimers();
    const phone = browser(), tv = browser();
    phone.read(letter('welcome'), 'touch');
    over(phone, tv);
    vi.advanceTimersByTime(1000);
    tv.again();
    over(phone, tv);
    expect(tv.isRead(letter('welcome'))).toBe(false);
    over(tv, phone);
    expect(phone.isRead(letter('welcome'))).toBe(false);
  });

  it('leaves what is here when the server has nonsense', () => {
    const box = browser();
    box.read(letter('welcome'), 'keys');
    for (const letters of ['', '{', '[null, 3]', '{"a":1}']) box.kept.write({ letters });
    expect(box.isRead(letter('welcome'))).toBe(true);
  });
});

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
    ['a target', { target: true }], ['a monster in view', { monster: 'far' }], ['a monster beside you', { monster: 'beside' }],
    ['damage', { hurt: true }], ['an open window or typing', null],
  ])('is never during %s, and one that is there goes and comes back unread', (_what, change) => {
    for (const id of LETTERS.filter(one => !one.monsterInView).map(one => one.id)) {
      localStorage.clear();
      const play = game();
      for (const other of LETTERS) if (other.id !== id) for (const way of ways) play.box.read(other, way);
      const moment: Facts = { ...calm, steps: 10, level: 9, body: true, wayUp: true, person: true, depot: true, halfLost: true, newSpells: true, sinceSpells: 1e9 };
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

  it('shows how to attack while a monster is still away, until the first target', () => {
    const play = game();
    play.at.facts.monster = 'beside';
    expect(play.wait(5000)).toBeNull();
    play.at.facts.monster = 'far';
    expect(play.wait(QUIET_MS)).toBe('attack');
    play.at.facts.monster = 'beside';
    expect(play.look()).toBe('attack');
    play.at.facts.target = true;
    expect(play.look()).toBeNull();
    expect(play.box.isRead(letter('attack'))).toBe(true);
    play.at.facts.target = false; play.at.facts.monster = 'far';
    expect(play.wait(300_000)).toBeNull();
  });

  it('lets only the letter that had to go come back soon', () => {
    const play = game();
    expect(play.wait(QUIET_MS)).toBe('welcome');
    play.at.facts.monster = 'far';
    expect(play.look()).toBeNull();
    expect(play.wait(GAP_MS - 250)).toBeNull();
    expect(play.wait(QUIET_MS)).toBe('attack');
  });

  it('says nothing about attacking beside a ladder, where the same button climbs', () => {
    const play = game();
    play.at.facts = { ...calm, monster: 'far', wayUp: true };
    expect(play.wait(10_000)).toBeNull();
    play.at.facts.wayUp = false;
    expect(play.wait(QUIET_MS)).toBe('attack');
    play.at.facts.wayUp = true;
    expect(play.look()).toBeNull();
  });

  it('goes at the first hit, also the one about monsters', () => {
    const play = game();
    play.at.facts.monster = 'far';
    expect(play.wait(QUIET_MS)).toBe('attack');
    play.at.facts.hurt = true;
    expect(play.look()).toBeNull();
    expect(play.box.isRead(letter('attack'))).toBe(false);
  });

  it('brings only the letters about buttons again on another device', () => {
    const play = game('pad');
    for (const one of LETTERS) play.box.read(one, 'pad');
    play.at.facts = { ...calm, steps: 10, level: 9, halfLost: true, newSpells: true, depot: true, body: true };
    expect(play.wait(10_000)).toBeNull();
    play.at.way = 'touch';
    const came: (string | null)[] = [];
    for (let i = 0; i < 8; i++) { came.push(play.wait(GAP_MS + QUIET_MS)); play.ok(); }
    expect(came).toEqual(['welcome', 'two-spells', 'loot', 'more-hotkeys', null, null, null, null]);
    expect(play.box.unread()).toBe(0); // In the mailbox they are read.
  });

  it('keeps the reason of one that was not read until the next time', () => {
    const play = game();
    play.box.read(letter('welcome'), 'keys');
    play.at.facts.halfLost = true;
    expect(play.wait(QUIET_MS)).toBe('heal-early');
    const later = game();
    expect(later.wait(QUIET_MS)).toBe('heal-early');
  });

  it('leaves out what the player has put on another button', () => {
    const own = { ...all, strike: null, attack: null };
    expect(LETTERS.filter(one => !comes(one, own)).map(one => one.id)).toEqual(['two-spells', 'attack', 'ladder', 'talk']);
    // Still to be read in the mailbox.
    expect(letterText(letter('ladder'), 'pad', own)).toContain('{r3} climbs');
  });

  it('waits a while with the second thought about new spells', () => {
    const when = letter('more-hotkeys').when;
    expect([when(calm), when({ ...calm, level: 8, sinceSpells: 60_000 }), when({ ...calm, level: 8, sinceSpells: 600_000 }), when({ ...calm, level: 20 })])
      .toEqual([false, false, true, true]);
    expect(letter('depot').when({ ...calm, depot: true, level: 7 })).toBe(false);
  });
});

describe('the mailbox', () => {
  it('keeps every letter, newest first, and all are unread again when asked for', () => {
    const box = createLetterBox();
    box.arrived(letter('welcome')); box.read(letter('welcome'), 'pad'); box.arrived(letter('loot'));
    const later = createLetterBox();
    expect(later.list().map(one => [one.id, later.isRead(one)])).toEqual([['loot', false], ['welcome', true]]);
    expect(later.unread()).toBe(1);
    later.again();
    expect(createLetterBox().unread()).toBe(2);
    localStorage.setItem('jamera.letters', '{"x":[');
    expect(createLetterBox().list()).toEqual([]);
    localStorage.setItem('jamera.letters', '[null,7,{"id":"loot","ways":["x","keys"]},{"id":"from a newer page","ways":[]}]');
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
    expect(LETTERS.filter(one => !aboutButtons(one)).map(one => one.id)).toEqual(['heal-early', 'depot', 'new-spells']);
  });

  it('is what the table of controls says about R3, the loot button, the stick and Options', () => {
    const does = (button: string, ...now: string[]) => {
      const control = controlTable.controls.find(({ buttons, with: held }) => buttons.includes(button) && held.includes(''))!;
      return controlTable.actions[decided(controlTable, control.press, new Set(now))!].name;
    };
    expect(does('r3', 'far')).toMatch(/^Attack the nearest/);
    expect([does('r3', 'way', 'monster', 'thing'), does('r3', 'way', 'fight')]).toEqual(['Climb', 'Climb']);
    expect(does('r3', 'thing')).toContain('talk');
    expect(does('cross', 'kill')).toMatch(/^Loot|^Open/);
    expect(does('cross', 'items')).toMatch(/take/i);
    expect([does('leftStick'), does('options')]).toEqual(['Walk', 'Game menu']);
  });

  it('names the buttons where this player has the spells', async () => {
    vi.resetModules();
    vi.stubEnv('VITE_CLIENT_VERSION', '860-canary');
    const { FIRST_SPELLS } = await import('../lib/spells');
    const now = await import('../lib/letters/letters');
    const words = firstBindings(FIRST_SPELLS!.none), pad = { attack: '{r3}', loot: '{cross}' };
    const text = (way: Way) => now.letterText(now.LETTERS.find(one => one.id === 'two-spells')!, way, now.letterButtons(way, words, pad));
    expect(ways.map(text)).toEqual(['{cross} heals you. {square} is an attack in the direction you look.',
      '[[exura dis]] heals you. [[exevo dis flam hur]] is an attack in the direction you look.', '1 heals you. 2 is an attack in the direction you look.']);
    [words[0], words[4]] = ['', words[0]];
    expect(text('pad')).toMatch(/^\{r1\} heals you/);
    words[4] = '';
    expect(now.letterButtons('pad', words, pad).heal).toBeNull();
  });
});

describe('the letter over the game', () => {
  const names = (button: string) => button.toUpperCase();
  it('is read with OK only, and not in its first second', () => {
    vi.useFakeTimers({ toFake: ['performance'] });
    const read = vi.fn(), shown = openLetter(letter('attack'), () => letterText(letter('attack'), 'pad', all), () => null, read);
    const ok = shown.el.querySelector('button')!;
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
