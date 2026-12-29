import { isBigScreen } from '../screenLayout';
import type { Buttons, Facts, Way } from './letters';

export const SHOW_MS = 8000;
export const PAUSE_MS = 20_000;
const AFTER_LETTER_MS = 300_000;

export type Deed = 'attack' | 'loot' | 'ladder' | 'rope' | 'door' | 'talk' | 'eat' | 'hotkey' | 'map' | 'depot';
export interface HintMemory {
  enabled: boolean;
  counts: Record<string, number>;
  done: Partial<Record<Deed, boolean>>;
  lettersAt: Record<string, number>;
  next: number;
}

export interface HintFacts extends Facts {
  now: number;
  playing: number;
  free: boolean;
  fighting: boolean;
  hp: number;
  maxHp: number;
  enemy: string;
  nearFor: number;
  bodyFor: number;
  ladder: string;
  rope: 'with' | 'bag' | 'without' | null;
  door: boolean;
  npc: string;
  food: boolean;
  item: string;
}

interface Hint {
  id: Deed | 'no-rope';
  letter: string;
  needs?: keyof Buttons;
  when(facts: HintFacts): boolean;
  text(facts: HintFacts, way: Way, buttons: Buttons, click: string): string;
}

export const HINTS: readonly Hint[] = [
  {
    id: 'attack', letter: 'attack', needs: 'attack', when: f => !!f.enemy && f.nearFor >= 8000,
    text: ({ enemy }, way, { attack }, click) => way === 'pad' ? `Press ${attack} to attack.`
      : way === 'touch' && !isBigScreen() ? `Tap the ${enemy.toLowerCase()} or the red button in the middle of your hotkeys to attack.`
      : `${click} the ${enemy.toLowerCase()} to attack it.`,
  },
  {
    id: 'loot', letter: 'loot', needs: 'loot', when: f => f.body && f.bodyFor >= 8000,
    text: (_, way, { loot }, click) => way === 'pad' ? `Press ${loot} to open the body.` : `${click} the body to see what's in it.`,
  },
  {
    id: 'ladder', letter: 'ladder', needs: 'use', when: f => !!f.ladder,
    text: ({ ladder }, way, { use }, click) => (way === 'pad' ? `Press ${use}` : `${click} the ${ladder}`) + (ladder === 'ladder' ? ' to climb.' : ' to climb down.'),
  },
  {
    id: 'rope', letter: 'ladder', needs: 'use', when: f => f.rope === 'with' || f.rope === 'bag',
    text: ({ rope }, way, { use }, click) => {
      if (rope === 'bag') return way === 'pad' ? `Hold your rope in your hand, then press ${use} to climb.`
        : `Open your bag, then ${click.toLowerCase()} the rope spot.`;
      return (way === 'pad' ? `Press ${use}.` : `${click} the rope spot.`) + ' Your rope pulls you up.';
    },
  },
  {
    id: 'no-rope', letter: 'ladder', when: f => f.rope === 'without',
    text: () => 'You need a rope to get up here.',
  },
  {
    id: 'door', letter: 'ladder', needs: 'use', when: f => f.door,
    text: (_, way, { use }, click) => way === 'pad' ? `Press ${use} to open the door.` : `${click} the door to open it.`,
  },
  {
    id: 'talk', letter: 'talk', needs: 'use', when: f => !!f.npc,
    text: ({ npc }, way, { use }, click) => way === 'pad' ? `Press ${use} to talk to ${npc}.` : `${click} ${npc} to talk.`,
  },
  {
    id: 'eat', letter: 'heal-early', when: f => f.hp < f.maxHp && f.food,
    text: (_, way, _buttons, click) => 'You heal faster after eating. ' + (way === 'touch' ? 'Tap the food, then Eat.'
      : way === 'pad' ? 'Choose the food in your bag.' : `${click} the food in your bag.`),
  },
  {
    id: 'hotkey', letter: 'new-spells', when: f => !!f.item,
    text: ({ item }, way, _buttons, click) => way === 'pad' ? `In your bag, choose the ${item}, then More, then Put on a hotkey.`
      : `${way === 'touch' ? 'Tap' : click === 'Click' ? 'Right-click' : 'Left-click'} the ${item}, then Put on a hotkey.`,
  },
  {
    id: 'map', letter: 'welcome', when: f => f.playing >= 300_000,
    text: (_, way) => way === 'keys' ? 'Lost? Press M for the map.' : 'Lost? Open Menu, then Map.',
  },
  {
    id: 'depot', letter: 'depot', needs: 'use', when: f => f.depot,
    text: (_, way, { use }, click) => 'This is your depot. What you leave here is safe. ' + (way === 'pad' ? `Press ${use} to open.` : `${click} it to open.`),
  },
];

export interface Showing { hint: Hint; since: number }

/** A hint keeps its turn while its reason lasts. Its last showing counts at the start. */
export function chooseHint(facts: HintFacts, memory: HintMemory, way: Way, buttons: Buttons, classic: boolean, showing: Showing | null) {
  const { now, hp, maxHp } = facts;
  if (!memory.enabled || facts.target || hp <= 0 || hp * 2 < maxHp) return null;
  // The server's sign for a fight stays for a minute, long after the last monster is gone.
  const fight = facts.hurt || facts.fighting && facts.monster;
  if (showing ? now - showing.since >= SHOW_MS : now < memory.next) return null;
  const fits = (one: Hint) => !memory.done[one.id === 'no-rope' ? 'rope' : one.id]
    && (showing || (memory.counts[one.id] ?? 0) < 3)
    && (!fight || one.id === 'attack') // Somebody who is attacked and does nothing needs it most.
    && now - (memory.lettersAt[one.letter] ?? -Infinity) >= AFTER_LETTER_MS
    && (!one.needs || buttons[one.needs] !== null) && one.when(facts);
  const hint = showing ? (fits(showing.hint) ? showing.hint : null) : HINTS.find(fits);
  const click = way === 'touch' ? 'Tap' : classic ? 'Right-click' : 'Click';
  return hint && facts.free ? { hint, text: hint.text(facts, way, buttons, click) } : null;
}
