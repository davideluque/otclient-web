// @vitest-environment happy-dom
import { afterEach, expect, it } from 'vitest';
import { defaultGestures } from '../lib/gamepad/gestures';
import { chooseHint, HINTS, type HintFacts, type HintMemory } from '../lib/letters/hints';
import { createLetterBox } from '../lib/letters/letterBox';
import { LETTERS, letterButtons, letterText, type Way } from '../lib/letters/letters';
import { deedOf, deedOfTap } from '../lib/ui/mouseRules';
import { resetDeviceSettingCache, saveDeviceSetting } from '../lib/deviceSettings';

const calm: HintFacts = {
  steps: 0, level: 1, monster: false, target: false, hurt: false, body: false, wayUp: false, person: false, depot: false,
  halfLost: false, newSpells: false, now: 500_000, playing: 0, free: true, fighting: false, hp: 50, maxHp: 100,
  enemy: '', nearFor: 0, bodyFor: 0, ladder: '', rope: null, door: false, npc: '', food: false, item: '',
};
const fresh: HintMemory = { enabled: true, counts: {}, done: {}, lettersAt: {}, next: 0 };
const pad = { gestures: defaultGestures(), loot: 'circle' as const };
const look = (change: Partial<HintFacts>, way: Way = 'keys', memory = fresh, classic = false) =>
  chooseHint({ ...calm, ...change }, memory, way, letterButtons(way, [], pad), classic, null);
const rat = { monster: true, enemy: 'Giant Rat', nearFor: 8000 };
const body = { body: true, bodyFor: 8000 };
const moments: Record<string, Partial<HintFacts>> = {
  attack: rat, loot: body, ladder: { ladder: 'sewer grate' }, rope: { rope: 'with' }, 'no-rope': { rope: 'without' },
  door: { door: true }, talk: { npc: 'Tom' }, eat: { food: true }, hotkey: { item: 'rune' }, map: { playing: 300_000 }, depot: { depot: true },
};
afterEach(() => { localStorage.clear(); resetDeviceSettingCache('classicControls'); });

it('has one hint per moment, for every way to play, with a related letter and a limit shared across ways', () => {
  expect(HINTS.map(one => one.id)).toEqual(Object.keys(moments));
  for (const { id, letter } of HINTS) {
    expect(LETTERS.some(one => one.id === letter)).toBe(true);
    const moment = moments[id];
    for (const way of ['touch', 'keys', 'pad'] as const) {
      const shown = look(moment, way, { ...fresh, counts: { [id]: 2 } });
      expect(shown?.hint.id).toBe(id);
      expect(shown?.text).not.toMatch(/null|undefined/);
      expect(look(moment, way, { ...fresh, counts: { [id]: 3 } })).toBeNull();
      expect(look(moment, way, { ...fresh, done: { [id === 'no-rope' ? 'rope' : id]: true } })).toBeNull();
      expect(look(moment, way, { ...fresh, lettersAt: { [letter]: calm.now - 299_999 } })).toBeNull();
      expect(look(moment, way, { ...fresh, lettersAt: { [letter]: calm.now - 300_000 } })?.hint.id).toBe(id);
    }
  }
});

it('waits for the same monster, a body, a reason to eat, and five minutes of play', () => {
  expect(look({ ...rat, nearFor: 7999 })).toBeNull();
  expect(look({ ...body, bodyFor: 7999 })).toBeNull();
  expect(look({ bodyFor: 9000 })).toBeNull();
  expect(look({ food: true, hp: 100 })).toBeNull();
  expect(look({ playing: 299_999 })).toBeNull();
  expect(look({ ...rat, door: true }, 'touch')?.text).toBe('Tap the giant rat or the red button in the middle of your hotkeys to attack.');
  expect(look(moments.talk)?.text).toBe('Click Tom to talk.');
  expect(look(moments.ladder)?.text).toBe('Click the sewer grate to climb down.');
  expect(look(moments.rope, 'touch')?.text).toBe('Tap the rope spot. Your rope pulls you up.');
  expect(look(moments['no-rope'], 'pad')?.text).toBe('You need a rope to get up here.');
});

it('leaves out the middle button with Phone controls on a computer', () => {
  document.documentElement.classList.add('tv-layout');
  try {
    expect(look(rat, 'touch')?.text).toBe('Tap the giant rat to attack it.');
    const attack = LETTERS.find(letter => letter.id === 'attack')!;
    expect(letterText(attack, 'touch', letterButtons('touch', [], null))).toBe('Tap a monster to attack it. Your character keeps fighting on its own.');
  } finally { document.documentElement.classList.remove('tv-layout'); }
});

it('uses the real controller buttons and leaves out an action that has no button', () => {
  const gestures = defaultGestures();
  [gestures.r3, gestures.r2] = [gestures.r2, gestures.r3];
  const text = (moment: Partial<HintFacts>) => chooseHint({ ...calm, ...moment }, fresh, 'pad', letterButtons('pad', [], { ...pad, gestures }), false, null)?.text;
  expect(text(rat)).toBe('Press {r3} to attack.');
  expect(text(body)).toBe('Press {circle} to open the body.');
  expect(text(moments.rope)).toBe('Press {r2}. Your rope pulls you up.');
  expect(text(moments.talk)).toBe('Press {r2} to talk to Tom.');
  gestures.r2.press = '';
  expect(text(moments.door)).toBeUndefined();
  expect(letterButtons('pad', ['action:use'], { ...pad, gestures }).use).toBe('{cross}');
  expect(text(moments.hotkey)).toContain('then More, then Put on a hotkey');
});

it('names the use and menu clicks of each mouse scheme, and Eat in the touch menu', () => {
  for (const classic of [true, false]) {
    saveDeviceSetting('classicControls', classic);
    const words = (id: string) => look(moments[id], 'keys', fresh, classic)?.text;
    expect(deedOf(classic ? 'right' : 'left', 'climb')).toBe('use');
    expect(words('rope')).toMatch(classic ? /^Right-click/ : /^Click/);
    expect(deedOf(classic ? 'right' : 'left', 'thing')).toBe('use');
    expect(words('eat')).toContain((classic ? 'Right-click' : 'Click') + ' the food');
    expect(deedOf(classic ? 'left' : 'right', 'thing')).toBe(classic ? 'walk' : 'menu'); // Walk in a bag opens its menu.
    expect(words('hotkey')).toBe((classic ? 'Left-click' : 'Right-click') + ' the rune, then Put on a hotkey.');
    expect(deedOfTap('climb')).toBe('use');
    expect(look(moments.eat, 'touch')?.text).toContain('Tap the food, then Eat.');
  }
});

it('stays quiet in a fight, except about attacking, and takes no notice of the sign that stays after it', () => {
  for (const fight of [{ hurt: true }, { fighting: true, monster: true }]) {
    expect(look({ ...moments.ladder, ...fight })).toBeNull();
    expect(look({ ...rat, ...fight })?.hint.id).toBe('attack');
    expect(look({ ...rat, ...fight, target: true })).toBeNull();
  }
  expect(look({ ...body, fighting: true })?.hint.id).toBe('loot');
});

it('interrupts even the third showing, without replacing it until the pause is over', () => {
  const box = createLetterBox(), hint = look(rat)!.hint, since = calm.now;
  const still = (change: Partial<HintFacts> = {}) => chooseHint({ ...calm, ...rat, ...change }, box.hints, 'keys', letterButtons('keys', [], null), false, { hint, since });
  for (let i = 0; i < 3; i++) box.shown('attack', since);
  expect(still({ now: since + 7999 })?.hint).toBe(hint);
  for (const change of [{ now: since + 8000 }, { enemy: '', door: true }, { free: false }, { target: true }, { hp: 49 }]) {
    expect(still(change)).toBeNull();
  }
  box.hidden(since + 1000);
  const later = createLetterBox();
  expect(look({ door: true, now: since + 20_999 }, 'keys', later.hints)).toBeNull();
  expect(look({ door: true, now: since + 21_000 }, 'keys', later.hints)?.hint.id).toBe('door');
  expect(look({ ...rat, now: since + 21_000 }, 'keys', later.hints)).toBeNull();
  later.did('door');
  later.enable(false);
  const again = createLetterBox();
  expect(again.hints.done.door).toBe(true);
  again.again();
  expect(look(rat, 'keys', again.hints)).toBeNull();
  again.enable(true);
  expect(createLetterBox().hints).toEqual(fresh);
});
