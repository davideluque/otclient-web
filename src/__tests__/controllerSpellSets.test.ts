// @vitest-environment happy-dom
// #695: the L1 / L2 spell sets are visible at rest, obvious when held, and taught once.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { loadBindings } from '../lib/gamepad/bindings';
import { resetButtonNames, setDetectedPad, setFamilyChoice, slotCombo } from '../lib/gamepad/buttonNames';
import { buttonFor } from '../lib/gamepad/editor';
import { closeDialog } from '../lib/gamepad/focus';
import { defaultGestures } from '../lib/gamepad/gestures';
import { createControllerHUD, setLabels } from '../lib/gamepad/hud';
import { mapFrame, idle } from '../lib/gamepad/mapping';
import { openPadLayout } from '../lib/gamepad/padLayout';
import { createSpellSetsTip, SPELL_TIP_READ_MS } from '../lib/gamepad/spellSetsTip';

const XBOX = 'Xbox Wireless Controller (STANDARD GAMEPAD Vendor: 045e Product: 0b13)';
beforeEach(() => setDetectedPad('DualSense Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 0ce6)'));
afterEach(() => {
  document.querySelectorAll('[data-pad-dialog]').forEach(el => closeDialog(el as HTMLElement));
  document.body.replaceChildren();
  resetButtonNames();
  localStorage.clear();
});

/** The default 24 slots with L1 partly filled: two spells and one action. */
function partlyFilled() {
  const words = loadBindings();
  words[6] = 'exura gran';
  words[8] = 'exura';
  words[10] = 'action:next';
  return words;
}
type Hud = ReturnType<typeof createControllerHUD>;
const tag = (hud: Hud, set: number) => hud.el.querySelector<HTMLElement>('.controller-hud-set[data-set="' + set + '"]')!;
/** The buttons of the set in view. */
const items = (hud: Hud) => [...hud.el.querySelectorAll<HTMLElement>('ul.on li')];
const slots = (hud: Hud) => items(hud).map(li => li.textContent);
const emptyLine = (hud: Hud) => hud.el.querySelector<HTMLElement>('.controller-hud-empty')!;

describe('the L1 and L2 tags at rest', () => {
  it('show the base set and say aloud that the others are empty on a fresh profile', () => {
    const hud = createControllerHUD();
    hud.update(0, loadBindings(), () => 0, 0);
    expect(hud.el.querySelector('strong')!.textContent).toBe('Base');
    expect([1, 2].map(set => tag(hud, set).textContent)).toEqual(['L1', 'L2']);
    expect([1, 2].map(set => tag(hud, set).getAttribute('aria-label'))).toEqual(['L1: empty', 'L2: empty']);
    expect([1, 2].map(set => tag(hud, set).dataset.held)).toEqual(['false', 'false']);
    expect(slots(hud)[0]).toMatch(/^✕ /);
    expect(emptyLine(hud).hidden).toBe(true);
    hud.destroy();
  });

  it('name what a set holds and follow bindings changed in place by the editor', () => {
    const hud = createControllerHUD();
    const words = partlyFilled();
    hud.update(0, words, () => 0, 0);
    expect(tag(hud, 1).getAttribute('aria-label')).toBe('L1: Intense Healing, Light Healing, Next target');
    expect(setLabels(words, 3)).toEqual([]);
    words[12] = 'exura';
    hud.update(0, words, () => 0, 1);
    expect(tag(hud, 2).getAttribute('aria-label')).toBe('L2: Light Healing');
    hud.destroy();
  });
});

describe('what a slot shows', () => {
  const none = new Set<never>();
  const free = {mana: 100, manaCost: () => 0, pressed: none};
  it('counts the seconds of a cooldown, sweeps over its whole length and glows once when ready', () => {
    const hud = createControllerHUD();
    const words = loadBindings();
    words[0] = 'exori'; // 4 s
    hud.update(0, words, () => 0, 0, free);
    const [first] = items(hud);
    expect([first.dataset.cooling, first.dataset.fresh]).toEqual(['false', 'false']);
    const until = (w: string) => w === 'exori' ? 5000 : 0;
    hud.update(0, words, until, 2000, free);
    expect(first.dataset.cooling).toBe('true');
    expect(first.querySelector<HTMLElement>('.pad-seconds')!.dataset.seconds).toBe('3');
    const half = first.querySelector<HTMLElement>('.pad-sweep i')!;
    expect([half.style.animationDuration, half.style.animationDelay]).toEqual(['4000ms', '-1000ms']);
    hud.update(0, words, until, 2100, free);
    expect(first.querySelector('.pad-sweep i')).toBe(half); // Nothing is rebuilt while it runs.
    hud.update(0, words, until, 5010, free);
    expect([first.dataset.cooling, first.dataset.fresh]).toEqual(['false', 'true']);
    hud.destroy();
  });

  it('does not glow for a spell that became ready while its set was hidden', () => {
    const hud = createControllerHUD();
    const words = loadBindings();
    hud.update(0, words, () => 1000, 0, free);
    hud.update(1, words, () => 1000, 500, free);
    hud.update(0, words, () => 1000, 4000, free);
    expect([items(hud)[0].dataset.cooling, items(hud)[0].dataset.fresh]).toEqual(['false', 'false']);
    hud.destroy();
  });

  it('does not glow either when the player returns just after the deadline', () => {
    const hud = createControllerHUD();
    const words = loadBindings();
    words[0] = 'exori';
    hud.update(0, words, () => 4000, 1000, free);
    hud.update(1, words, () => 4000, 2000, free);
    hud.update(0, words, () => 4000, 4100, free);
    expect([items(hud)[0].dataset.cooling, items(hud)[0].dataset.fresh]).toEqual(['false', 'false']);
    hud.destroy();
  });

  it('never counts more seconds than the spell has, though the cast is stamped later than the frame', () => {
    const hud = createControllerHUD();
    const words = loadBindings();
    words[0] = 'exori'; // 4 s
    hud.update(0, words, w => w === 'exori' ? 5012 : 0, 1000, free);
    expect(items(hud)[0].querySelector<HTMLElement>('.pad-seconds')!.dataset.seconds).toBe('4');
    expect(items(hud)[0].querySelector<HTMLElement>('.pad-sweep i')!.style.animationDelay).toBe('0ms');
    hud.destroy();
  });

  it('gives screen readers only the set in use', () => {
    const hud = createControllerHUD();
    const spoken = () => [...hud.el.querySelectorAll('ul')].map(list => list.getAttribute('aria-hidden'));
    hud.update(0, loadBindings(), () => 0, 0, free);
    expect(spoken()).toEqual(['false', 'true', 'true', 'true']);
    hud.update(2, loadBindings(), () => 0, 1, free);
    expect(spoken()).toEqual(['true', 'true', 'false', 'true']);
    hud.destroy();
  });

  it('dims a spell the player has no mana for, never one of unknown cost or an action', () => {
    const hud = createControllerHUD();
    const words = loadBindings();
    words[0] = 'exura'; words[1] = 'exura vita'; words[2] = 'action:next';
    const manaCost = (w: string) => ({exura: 25, 'action:next': 999}[w] ?? 0);
    const short = () => items(hud).slice(0, 3).map(li => li.dataset.nomana);
    hud.update(0, words, () => 0, 0, {...free, mana: 24, manaCost});
    expect(short()).toEqual(['true', 'false', 'false']);
    hud.update(0, words, () => 0, 1, {...free, mana: 25, manaCost});
    expect(short()).toEqual(['false', 'false', 'false']);
    hud.update(0, words, () => 0, 2, {...free, mana: null, manaCost}); // Not told yet.
    expect(short()).toEqual(['false', 'false', 'false']);
    hud.destroy();
  });

  it('lights the button that is down, and an empty slot stays a faint ring', () => {
    const hud = createControllerHUD();
    hud.update(1, partlyFilled(), () => 0, 0, {...free, pressed: new Set(['l1', 'cross', 'circle'] as const)});
    expect(items(hud).map(li => li.dataset.pressed)).toEqual(['true', 'false', 'false', 'false', 'false', 'false']);
    expect(items(hud).map(li => li.dataset.empty)).toEqual(['false', 'true', 'false', 'true', 'false', 'true']);
    hud.destroy();
  });
});

describe('the R3 line', () => {
  it('shows the press with its button as a badge and the long press after it', () => {
    const hud = createControllerHUD();
    const line = hud.el.querySelector<HTMLElement>('.controller-r3')!;
    expect(line.hidden).toBe(true);
    hud.r3('R3 · Open: chest\nHold: more');
    expect([...line.querySelectorAll('.action')].map(part => part.textContent)).toEqual(['R3 · Open: chest', 'Hold: more']);
    expect([...line.querySelectorAll('.gp-key')].map(key => key.textContent)).toEqual(['R3']);
    // Messages have their own place and leave the line alone.
    hud.prompt('Nothing to do here');
    expect(hud.el.querySelector('.controller-world-action')!.textContent).toBe('Nothing to do here');
    expect(line.hidden).toBe(false);
    hud.r3('');
    expect(line.hidden).toBe(true);
    hud.destroy();
  });
});

describe('a held button without a picture on the screen (#950)', () => {
  it('stands after the line of R3 in the same corner, also when that line comes later', () => {
    const hud = createControllerHUD(), line = hud.el.querySelector<HTMLElement>('.controller-r3')!, corner = line.parentElement!;
    const shown = () => [...corner.children].filter(el => !(el as HTMLElement).hidden).map(el => el.textContent);
    const map = hud.holdHint({ name: 'Touchpad', label: 'Map' });
    expect(map.badge.dataset.hold).toBe('Touchpad');
    expect(shown()).toEqual(['TouchpadMap']);
    hud.r3('R3 · Open');
    expect(shown()).toEqual(['R3 · Open', 'TouchpadMap']);
    const stop = hud.holdHint({ name: 'L3', label: 'Stop attacking' });
    expect(shown()).toEqual(['R3 · Open', 'TouchpadMap', 'L3Stop attacking']);
    expect(hud.el.querySelector('.controller-hud-notes')!.textContent).not.toMatch(/Map|Stop/);
    map.remove(); stop.remove();
    expect(shown()).toEqual(['R3 · Open']);
    hud.destroy();
  });
});

it('the corner knows when a note stands beside the hotkeys, and leaves it its room (#950)', () => {
  const hud = createControllerHUD(), noting = () => hud.el.dataset.noting === 'true';
  hud.update(0, ['exura', '', '', '', '', ''], () => 0, 0);
  expect(noting()).toBe(false);
  hud.prompt('Nothing to do here');
  expect(noting()).toBe(true);
  hud.tip(true);
  hud.prompt('');
  expect(noting()).toBe(true);
  hud.tip(false);
  expect(noting()).toBe(false);
  hud.destroy();
});

describe('a held set', () => {
  it.each([
    [1, 'L1', ['L1 + ✕ ', 'L1 + ○ ', 'L1 + □ ', 'L1 + △ ', 'L1 + R1 ', 'L1 + R2 ']],
    [2, 'L2', ['L2 + ✕ ', 'L2 + ○ ', 'L2 + □ ', 'L2 + △ ', 'L2 + R1 ', 'L2 + R2 ']],
    [3, 'L1 + L2', ['L1 + L2 + ✕ ', 'L1 + L2 + ○ ', 'L1 + L2 + □ ', 'L1 + L2 + △ ', 'L1 + L2 + R1 ', 'L1 + L2 + R2 ']],
  ])('set %i lights its badge and names the whole combination on every slot', (layer, name, prefixes) => {
    const words = loadBindings();
    for (let i = 0; i < 6; i++) words[layer * 6 + i] = 'exura';
    const hud = createControllerHUD();
    hud.update(layer, words, () => 0, 0);
    expect(hud.el.querySelector('strong')!.textContent).toBe(name);
    expect(hud.el.dataset.layer).toBe(String(layer));
    // Both tags light up while both are held.
    expect([1, 2].map(set => tag(hud, set).dataset.held)).toEqual([1, 2].map(set => String((layer & set) !== 0)));
    slots(hud).forEach((text, i) => expect(text).toBe(prefixes[i] + 'exura'));
    expect(emptyLine(hud).hidden).toBe(true);
    // Letting go returns to the plain button names.
    hud.update(0, words, () => 0, 1);
    expect(slots(hud)[0]).toMatch(/^✕ /);
    expect([1, 2].map(set => tag(hud, set).dataset.held)).toEqual(['false', 'false']);
    hud.destroy();
  });

  it('a partly filled held set keeps its dashes for the empty slots', () => {
    const hud = createControllerHUD();
    hud.update(1, partlyFilled(), () => 0, 0);
    expect(slots(hud)).toEqual(['L1 + ✕ exura gran', 'L1 + ○ —', 'L1 + □ exura', 'L1 + △ —', 'L1 + R1 Next target', 'L1 + R2 —']);
    expect(emptyLine(hud).hidden).toBe(true);
    hud.destroy();
  });

  it('an empty held set shows one line saying where to fill it, with the pad in use', () => {
    const hud = createControllerHUD();
    hud.update(2, loadBindings(), () => 0, 0);
    expect(items(hud).every(li => li.dataset.empty === 'true')).toBe(true);
    expect(emptyLine(hud).hidden).toBe(false);
    expect(emptyLine(hud).textContent).toBe('No hotkeys here yet. Options → Hotkeys');
    setDetectedPad(XBOX);
    hud.update(2, loadBindings(), () => 0, 1);
    expect(emptyLine(hud).textContent).toBe('No hotkeys here yet. Menu → Hotkeys');
    expect(hud.el.querySelector('strong')!.textContent).toBe('LT');
    expect([1, 2].map(set => tag(hud, set).textContent)).toEqual(['LB', 'LT']);
    hud.update(0, loadBindings(), () => 0, 2);
    expect(emptyLine(hud).hidden).toBe(true);
    hud.destroy();
  });

  it('casts exactly what the slot shows', () => {
    const words = partlyFilled();
    // The first frame only arms the layer; the slot fires on the next new press.
    const armed = mapFrame(idle(), {pressed: new Set(['l1'] as never), left: [0, 0], right: [0, 0]}, 'game', words, 0);
    const pressed = mapFrame(armed, {pressed: new Set(['l1', 'cross'] as never), left: [0, 0], right: [0, 0]}, 'game', words, 10);
    expect(pressed.layer).toBe(1);
    expect(pressed.actions).toEqual([{cast: 'exura gran'}]);
    expect(slotCombo(pressed.layer, 0)).toBe('L1 + ✕');
    const released = mapFrame(pressed, {pressed: new Set(), left: [0, 0], right: [0, 0]}, 'game', words, 20);
    const base = mapFrame(released, {pressed: new Set(['cross'] as never), left: [0, 0], right: [0, 0]}, 'game', words, 30);
    expect(base.layer).toBe(0);
    expect(base.actions).toEqual([{cast: words[0]}]);
  });
});

describe('the full layout (L1 + Create)', () => {
  const area = (panel: ReturnType<typeof openPadLayout>, name: string) =>
    [...panel.el.querySelectorAll<HTMLElement>('[data-area="' + name + '"] h3, [data-area="' + name + '"] li, [data-area="' + name + '"] p')]
      .map(el => el.textContent);

  it('draws each spell button with its four sets, and the sticks from the real bindings', () => {
    const panel = openPadLayout(partlyFilled(), undefined, defaultGestures(false));
    expect(panel.el.getAttribute('aria-label')).toBe('Controller layout');
    expect(area(panel, 'cross')).toEqual(['✕', '·exura', 'L1exura gran', 'L2—', 'L1 + L2—']);
    expect(area(panel, 'r1')).toEqual(['R1', '·utamo vita', 'L1Next target', 'L2—', 'L1 + L2—']);
    expect(area(panel, 'rstick')).toEqual(['R3', 'Press · Interact with tile', 'Hold · Tile actions']);
    expect(area(panel, 'rdir')).toEqual(['Right stick', '↑ Face north', '→ Face east', '↓ Face south', '← Face west', 'With L2 · Walk diagonally']);
    expect(area(panel, 'dpad')).toEqual(['D-pad · Left stick', 'Walk', 'Two D-pad directions · Walk diagonally']);
    expect(area(panel, 'lstick')).toEqual(['L3', 'Press · Next target', 'Hold · Stop attacking', 'L1 + L3 · Inventory']);
    expect(area(panel, 'centre')).toEqual(expect.arrayContaining(['Create · Chat, hold Quick phrases', 'L1 + Create · List of controls']));
    expect(document.activeElement?.textContent).toBe('Close');
    panel.close();
  });

  it('follows R3 picking the target and another pad family', () => {
    setDetectedPad(XBOX);
    const panel = openPadLayout(loadBindings(), undefined, defaultGestures(true));
    expect(area(panel, 'rstick')).toEqual(['RS', 'Press · Next target', 'Hold · —', 'LB + RS · Next target']);
    expect(area(panel, 'lstick')).toEqual(['LS', 'Press · Stop attacking', 'Hold · —', 'LB + LS · Stop attacking']);
    expect(area(panel, 'cross')[0]).toBe('A');
    expect(area(panel, 'rdir')).toContain('With LT · Walk diagonally');
    expect(area(panel, 'centre')).toContain('LB + View · List of controls');
    expect(area(panel, 'centre').some(line => line.startsWith('Touchpad'))).toBe(false);
    setFamilyChoice('playstation');
    expect(area(panel, 'cross')[0]).toBe('✕');
    panel.close();
  });
});

it('the list of controls opened from Settings goes back to its row', () => {
  const row = document.body.appendChild(document.createElement('button'));
  const panel = openPadLayout(loadBindings(), undefined, defaultGestures(false), row);
  expect(document.activeElement).not.toBe(row);
  panel.close();
  expect(document.activeElement).toBe(row);
  row.remove();
});

describe('the one-time spell sets tip', () => {
  const calm = {calm: true, layer: 0};
  it('shows once at a calm moment and is gone after the player holds a set', () => {
    const tip = createSpellSetsTip();
    expect(tip.update({...calm, calm: false, now: 0})).toBe(false); // In a fight, a menu or a pane.
    expect(tip.update({...calm, now: 10})).toBe(true);
    expect(tip.update({...calm, calm: false, now: 20})).toBe(false); // A fight starts: it steps aside.
    expect(tip.update({...calm, now: 30})).toBe(true);
    expect(tip.update({calm: true, layer: 1, now: 40})).toBe(false);
    expect(tip.update({...calm, now: 50})).toBe(false);
    expect(createSpellSetsTip().update({...calm, now: 60})).toBe(false); // Remembered next session.
  });

  it('never dismisses itself before it was seen, and counts as read after a while in view', () => {
    const tip = createSpellSetsTip();
    expect(tip.update({calm: true, layer: 1, now: 0})).toBe(false);
    expect(tip.update({...calm, now: 10})).toBe(true);
    expect(tip.update({...calm, now: 10 + SPELL_TIP_READ_MS - 1})).toBe(true);
    expect(tip.update({...calm, now: 10 + SPELL_TIP_READ_MS})).toBe(false);
    expect(tip.seen).toBe(true);
  });

  it('opening the full layout dismisses it, and Settings can show it again', () => {
    const tip = createSpellSetsTip();
    expect(tip.update({...calm, now: 0})).toBe(true);
    tip.dismiss();
    expect(tip.update({...calm, now: 10})).toBe(false);
    tip.showAgain();
    expect(createSpellSetsTip().seen).toBe(false);
    expect(tip.update({...calm, now: 20})).toBe(true);
  });

  it('the HUD words it with the pad in use', () => {
    const words = loadBindings(), gestures = defaultGestures(false);
    const hud = createControllerHUD(document.body, () => buttonFor('action:controls', words, gestures));
    hud.update(0, words, () => 0, 0);
    const box = hud.el.querySelector<HTMLElement>('.controller-hud-tip')!;
    expect(box.hidden).toBe(true);
    hud.tip(true);
    expect(box.hidden).toBe(false);
    expect(box.textContent).toBe('Hold L1, L2 or both for more hotkeys. L1 + Create shows all controls.');
    setDetectedPad(XBOX);
    hud.update(0, words, () => 0, 1);
    expect(box.textContent).toBe('Hold LB, LT or both for more hotkeys. LB + View shows all controls.');
    hud.tip(false);
    expect(box.hidden).toBe(true);
    hud.destroy();
  });

  it('looks up the controls shortcut again when the tip returns', () => {
    const words = loadBindings(), gestures = defaultGestures(false);
    const hud = createControllerHUD(document.body, () => buttonFor('action:controls', words, gestures));
    const box = hud.el.querySelector('.controller-hud-tip')!;
    gestures.l1Create.press = 'action:inventory';
    gestures.l1R3.press = 'action:controls';
    hud.tip(true);
    expect(box.textContent).toContain('L1 + R3 shows all controls.');
    hud.tip(false);
    gestures.l1R3.press = '';
    gestures.r3.hold = 'action:controls';
    hud.tip(true);
    expect(box.textContent).toContain('Hold R3 for all controls.');
    hud.tip(false);
    gestures.r3.hold = '';
    words[6] = 'action:controls';
    hud.tip(true);
    expect(box.textContent).toContain('L1 + ✕ shows all controls.');
    hud.tip(false);
    words[6] = '';
    hud.tip(true);
    expect(box.textContent).toContain('Settings → Controller → View controls');
    expect(box.textContent).not.toContain('L1 + Create');
    hud.destroy();
  });
});
