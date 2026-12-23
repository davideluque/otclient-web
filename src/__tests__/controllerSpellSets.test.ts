// @vitest-environment happy-dom
// #695: the L1 / L2 spell sets are visible at rest, obvious when held, and taught once.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { loadBindings } from '../lib/gamepad/bindings';
import { resetButtonNames, setDetectedPad, setFamilyChoice, slotCombo } from '../lib/gamepad/buttonNames';
import { closeDialog } from '../lib/gamepad/focus';
import { defaultGestures } from '../lib/gamepad/gestures';
import { createControllerHUD, summarizeSet } from '../lib/gamepad/hud';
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
const badge = (hud: ReturnType<typeof createControllerHUD>, set: number) =>
  hud.el.querySelector<HTMLElement>('.controller-hud-set[data-set="' + set + '"]')!;
const slots = (hud: ReturnType<typeof createControllerHUD>) => [...hud.el.querySelectorAll('li')].map(li => li.textContent);
const emptyLine = (hud: ReturnType<typeof createControllerHUD>) => hud.el.querySelector<HTMLElement>('.controller-hud-empty')!;

describe('spell set badges at rest', () => {
  it('marks every extra set empty on a fresh profile, and keeps the base slots', () => {
    const hud = createControllerHUD();
    hud.update(0, loadBindings(), () => 0, 0);
    expect(hud.el.querySelector('strong')!.textContent).toBe('Base');
    expect([1, 2, 3].map(set => badge(hud, set).textContent)).toEqual(['L1empty', 'L2empty', 'L1 + L2empty']);
    expect([1, 2, 3].map(set => badge(hud, set).dataset.empty)).toEqual(['true', 'true', 'true']);
    expect([1, 2, 3].map(set => badge(hud, set).dataset.held)).toEqual(['false', 'false', 'false']);
    expect(slots(hud)[0]).toMatch(/^✕ /);
    expect(emptyLine(hud).hidden).toBe(true);
    hud.destroy();
  });

  it('previews a partly filled set with its spell art and names it in full for screen readers', () => {
    const hud = createControllerHUD();
    hud.update(0, partlyFilled(), () => 0, 0);
    const l1 = badge(hud, 1);
    expect(l1.dataset.empty).toBe('false');
    expect(l1.dataset.filled).toBe('3');
    expect(l1.querySelectorAll('img')).toHaveLength(2);
    expect(l1.textContent).toBe('L1+1'); // Two pictures, and one action without art.
    expect(l1.getAttribute('aria-label')).toBe('L1: Intense Healing, Light Healing, Target next monster');
    expect(badge(hud, 2).dataset.empty).toBe('true');
    expect(summarizeSet(partlyFilled(), 3)).toEqual({filled: 0, icons: [], labels: []});
    hud.destroy();
  });

  it('follows bindings changed in place by the editor', () => {
    const hud = createControllerHUD();
    const words = loadBindings();
    hud.update(0, words, () => 0, 0);
    expect(badge(hud, 2).dataset.empty).toBe('true');
    words[12] = 'exura';
    hud.update(0, words, () => 0, 1);
    expect(badge(hud, 2).dataset.empty).toBe('false');
    hud.destroy();
  });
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
    expect([1, 2, 3].map(set => badge(hud, set).dataset.held)).toEqual([1, 2, 3].map(set => String(set === layer)));
    slots(hud).forEach((text, i) => expect(text).toBe(prefixes[i] + 'exura'));
    expect(emptyLine(hud).hidden).toBe(true);
    // Letting go returns to the plain button names.
    hud.update(0, words, () => 0, 1);
    expect(slots(hud)[0]).toMatch(/^✕ /);
    expect(badge(hud, layer).dataset.held).toBe('false');
    hud.destroy();
  });

  it('a partly filled held set keeps its dashes for the empty slots', () => {
    const hud = createControllerHUD();
    hud.update(1, partlyFilled(), () => 0, 0);
    expect(slots(hud)).toEqual(['L1 + ✕ exura gran', 'L1 + ○ —', 'L1 + □ exura', 'L1 + △ —', 'L1 + R1 Target next monster', 'L1 + R2 —']);
    expect(emptyLine(hud).hidden).toBe(true);
    hud.destroy();
  });

  it('an empty held set shows one line saying where to fill it, with the pad in use', () => {
    const hud = createControllerHUD();
    hud.update(2, loadBindings(), () => 0, 0);
    expect(hud.el.querySelector('ul')!.hidden).toBe(true);
    expect(emptyLine(hud).hidden).toBe(false);
    expect(emptyLine(hud).textContent).toBe('No spells here yet. Options → Controller spells');
    setDetectedPad(XBOX);
    hud.update(2, loadBindings(), () => 0, 1);
    expect(emptyLine(hud).textContent).toBe('No spells here yet. Menu → Controller spells');
    expect(hud.el.querySelector('strong')!.textContent).toBe('LT');
    expect(badge(hud, 3).textContent).toBe('LB + LTempty');
    hud.update(0, loadBindings(), () => 0, 2);
    expect(hud.el.querySelector('ul')!.hidden).toBe(false);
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

describe('the full layout (Create)', () => {
  const area = (panel: ReturnType<typeof openPadLayout>, name: string) =>
    [...panel.el.querySelectorAll<HTMLElement>('[data-area="' + name + '"] h3, [data-area="' + name + '"] li, [data-area="' + name + '"] p')]
      .map(el => el.textContent);

  it('draws each spell button with its four sets, and the sticks from the real bindings', () => {
    const panel = openPadLayout(partlyFilled(), undefined, defaultGestures(false));
    expect(panel.el.getAttribute('aria-label')).toBe('Controller layout');
    expect(area(panel, 'cross')).toEqual(['✕', '·exura', 'L1exura gran', 'L2—', 'L1 + L2—']);
    expect(area(panel, 'r1')).toEqual(['R1', '·utamo vita', 'L1Target next monster', 'L2—', 'L1 + L2—']);
    expect(area(panel, 'rstick')).toEqual(['R3', 'Press · Interact with tile', 'Hold · Tile actions', 'L1 + R3 · Focus next pane']);
    expect(area(panel, 'rdir')).toEqual(['Right stick', '↑ Face north', '→ Face east', '↓ Face south', '← Face west']);
    expect(area(panel, 'lstick')).toEqual(['L3', 'Press · Target next monster', 'Hold · Stop attacking', 'L1 + L3 · Inventory']);
    expect(area(panel, 'centre')).toContain('Create · This layout');
    expect(document.activeElement?.textContent).toBe('Close');
    panel.close();
  });

  it('follows Classic sticks and another pad family', () => {
    setDetectedPad(XBOX);
    const panel = openPadLayout(loadBindings(), undefined, defaultGestures(true));
    expect(area(panel, 'rstick')).toEqual(['RS', 'Press · Target next monster', 'Hold · —', 'LB + RS · Target next monster']);
    expect(area(panel, 'lstick')).toEqual(['LS', 'Press · Stop attacking', 'Hold · —', 'LB + LS · Stop attacking']);
    expect(area(panel, 'cross')[0]).toBe('A');
    expect(area(panel, 'centre')).toContain('View · This layout');
    expect(area(panel, 'centre').some(line => line.startsWith('Touchpad'))).toBe(false);
    setFamilyChoice('playstation');
    expect(area(panel, 'cross')[0]).toBe('✕');
    panel.close();
  });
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
    const hud = createControllerHUD();
    hud.update(0, loadBindings(), () => 0, 0);
    const box = hud.el.querySelector<HTMLElement>('.controller-hud-tip')!;
    expect(box.hidden).toBe(true);
    hud.tip(true);
    expect(box.hidden).toBe(false);
    expect(box.textContent).toBe('Hold L1 or L2 (or both) for more spells. Create shows the full layout.');
    setDetectedPad(XBOX);
    hud.update(0, loadBindings(), () => 0, 1);
    expect(box.textContent).toBe('Hold LB or LT (or both) for more spells. View shows the full layout.');
    hud.tip(false);
    expect(box.hidden).toBe(true);
    hud.destroy();
  });
});
