// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { hudFacts, hudSkillSettings, loadHudSkills, type HudNumbers } from '../lib/hudSkills';
import type { SkillName } from '../lib/skillPane';

const character = (magicLevel: number, skills: Partial<Record<SkillName, number>>): HudNumbers =>
  ({ magicLevel, capacity: 432.7, skills: new Map(Object.entries(skills) as [SkillName, number][]) });
const knight = character(5, { Fist: 12, Axe: 82, Sword: 30, Distance: 14, Shielding: 80 });
const mage = character(63, { Fist: 11, Axe: 10, Distance: 12, Shielding: 22 });
const paladin = character(18, { Fist: 11, Distance: 90, Shielding: 70 });

beforeEach(() => localStorage.clear());

describe('the line under the bars (#814)', () => {
  it('suggests what suits the character', () => {
    const auto = { first: 'auto', second: 'auto', capacity: false } as const;
    expect(hudFacts(auto, knight)).toEqual([{ name: 'Axe', value: '82' }, { name: 'Shielding', value: '80' }]);
    expect(hudFacts(auto, mage)).toEqual([{ name: 'Magic', value: '63' }]);
    expect(hudFacts(auto, paladin).map(f => f.name)).toEqual(['Distance', 'Shielding']);
  });

  it('shows a chosen skill once, with Automatic filling the other place', () => {
    expect(hudFacts({ first: 'auto', second: 'Axe', capacity: true }, knight)).toEqual(
      [{ name: 'Shielding', value: '80' }, { name: 'Axe', value: '82' }, { name: 'Cap', value: '432' }]);
    expect(hudFacts({ first: 'magic', second: 'magic', capacity: false }, mage)).toHaveLength(1);
  });

  it('starts with what a beginner has, and saves the choice (#909)', () => {
    expect(hudFacts(loadHudSkills(), knight).map(fact => fact.name)).toEqual(['Fist', 'Magic', 'Cap']);
    const changed = vi.fn();
    const [first, , capacity] = hudSkillSettings(changed);
    if (first.kind === 'choice') first.set(1);
    if (capacity.kind === 'toggle') capacity.set(false);
    expect(changed).toHaveBeenCalledTimes(2);
    expect(loadHudSkills()).toEqual({ first: 'auto', second: 'magic', capacity: false });
    localStorage.setItem('otclient.hud.skills', '{"first":"nonsense"}');
    expect(loadHudSkills()).toEqual({ first: 'Fist', second: 'magic', capacity: true });
  });
});
