// @vitest-environment happy-dom
import { afterEach, expect, it } from 'vitest';
import { createHud } from '../lib/hud';

afterEach(() => document.body.replaceChildren());
const stats = { health: 185, maxHealth: 185, mana: 90, maxMana: 90, level: 8, levelPercent: 63 };

it('shows level, health, mana and experience, moving the bars by transform only', () => {
  const hud = createHud(stats);
  const text = (selector: string) => hud.el.querySelector(selector)!.textContent;
  const bar = (selector: string) => hud.el.querySelector<HTMLElement>(selector)!.style;
  expect([text('.hud-level'), text('.hp .num'), text('.mp .num'), text('.xp .num')]).toEqual(['8', '185 / 185', '90 / 90', '63% XP']);
  hud.setStats({ ...stats, health: 37, mana: 45 });
  expect([bar('.hp .fill').transform, bar('.hp .trail').transform, bar('.mp .fill').transform, bar('.xp .fill').transform])
    .toEqual(['scaleX(0.2)', 'scaleX(0.2)', 'scaleX(0.5)', 'scaleX(0.63)']);
  expect(bar('.hp .fill').width).toBe('');
  hud.destroy();
});

it('warns at a quarter of health and below, not before the server says how much there is', () => {
  const hud = createHud({ ...stats, health: 0, maxHealth: 0 });
  const low = () => hud.el.classList.contains('low');
  expect(low()).toBe(false);
  hud.setStats({ ...stats, health: 25, maxHealth: 100 });
  expect(low()).toBe(true);
  hud.setStats({ ...stats, health: 26, maxHealth: 100 });
  expect(low()).toBe(false);
  hud.destroy();
});
