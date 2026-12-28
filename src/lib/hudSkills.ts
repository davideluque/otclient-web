import type { Explained, SettingsChoice, SettingsToggle } from './settingsPane';
import type { SkillName } from './skillPane';

/**
 * Up to two skills and the capacity in a line under the bars (#814). The
 * server never says which vocation the player has, so "Automatic" reads it
 * from the skills: a mage's magic level is above every weapon skill.
 */
type Pick = 'off' | 'auto' | 'magic' | SkillName;
const picks: readonly Pick[] = ['off', 'auto', 'magic', 'Sword', 'Axe', 'Club', 'Distance', 'Fist', 'Shielding', 'Fishing'];
const labels: Partial<Record<Pick, string>> = { off: 'Off', auto: 'Automatic', magic: 'Magic level' };
const WEAPONS: readonly SkillName[] = ['Sword', 'Axe', 'Club', 'Distance', 'Fist'];
const KEY = 'otclient.hud.skills';

export interface HudSkillChoice { first: Pick; second: Pick; capacity: boolean }
/** What a new player sees: everybody starts with bare fists and without a vocation (#909). */
const START: HudSkillChoice = { first: 'Fist', second: 'magic', capacity: true };
export interface HudNumbers { magicLevel: number; capacity: number; skills: ReadonlyMap<SkillName, number> }
export interface HudFact { name: string; value: string }

export function loadHudSkills(): HudSkillChoice {
  const choice = { ...START };
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? 'null');
    if (picks.includes(saved?.first)) choice.first = saved.first;
    if (picks.includes(saved?.second)) choice.second = saved.second;
    if (typeof saved?.capacity === 'boolean') choice.capacity = saved.capacity;
  } catch { /* Storage is optional. */ }
  return choice;
}

/** What suits this character: magic level for a mage, else the best weapon skill and shielding. */
export function suggestedSkills({ magicLevel, skills }: HudNumbers): Pick[] {
  const best = WEAPONS.reduce((a, b) => (skills.get(b) ?? 0) > (skills.get(a) ?? 0) ? b : a);
  return magicLevel > (skills.get(best) ?? 0) ? ['magic'] : [best, 'Shielding'];
}

export function hudFacts(choice: HudSkillChoice, numbers: HudNumbers): HudFact[] {
  const shown: Pick[] = [];
  const add = (pick: Pick | undefined) => { if (pick && pick !== 'off' && pick !== 'auto' && !shown.includes(pick)) shown.push(pick); };
  const wanted = [choice.first, choice.second];
  const free = suggestedSkills(numbers).filter(pick => !wanted.includes(pick));
  for (const pick of wanted) add(pick === 'auto' ? free.shift() : pick);
  const facts = shown.map(pick => pick === 'magic' ? { name: 'Magic', value: String(numbers.magicLevel) }
    : { name: pick, value: String(numbers.skills.get(pick as SkillName) ?? '–') });
  if (choice.capacity) facts.push({ name: 'Cap', value: String(Math.floor(numbers.capacity)) });
  return facts;
}

/** Settings → Display → Character stats. */
export function hudSkillSettings(changed: () => void): Array<Explained<SettingsChoice | SettingsToggle>> {
  const save = (part: Partial<HudSkillChoice>) => {
    try { localStorage.setItem(KEY, JSON.stringify({ ...loadHudSkills(), ...part })); } catch { /* Storage is optional. */ }
    changed();
  };
  const options = picks.map((pick, value) => ({ value, label: labels[pick] ?? pick }));
  const choice = (label: string, slot: 'first' | 'second'): Explained<SettingsChoice> => ({
    kind: 'choice', section: 'Display', group: 'Character stats', label, defaultValue: picks.indexOf(START[slot]), options,
    hint: 'Shown under the bars. Automatic picks what suits your character.',
    get: () => picks.indexOf(loadHudSkills()[slot]),
    set: value => save({ [slot]: picks[value] ?? 'off' }),
  });
  return [choice('First skill', 'first'), choice('Second skill', 'second'), {
    kind: 'toggle', section: 'Display', group: 'Character stats', label: 'Capacity', defaultValue: START.capacity,
    hint: 'How much weight you can still carry.',
    get: () => loadHudSkills().capacity, set: capacity => save({ capacity }),
  }];
}
