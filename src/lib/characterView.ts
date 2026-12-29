import type { Vocation } from './spells';

export interface CharacterCard {
  name: string;
  level: number | null;
  /** Null as long as nobody knows. */
  vocation: Vocation | null;
  /** Draws the figure, now or when its pictures are there. */
  paint(canvas: HTMLCanvasElement): void;
}

/** Who one is, above the entries of the menu's Character view: the figure, the name, and the level with the vocation. */
export function createCharacterCard({ name, level, vocation, paint }: CharacterCard): HTMLElement {
  const el = document.createElement('div'), frame = document.createElement('div'), canvas = document.createElement('canvas');
  el.className = 'character-card';
  frame.className = 'figure';
  frame.append(canvas);
  const words = document.createElement('div'), title = document.createElement('b'), facts = document.createElement('span');
  title.textContent = name;
  facts.textContent = [
    level === null ? '' : 'Level ' + level,
    vocation === 'none' ? 'No vocation' : vocation ? vocation[0].toUpperCase() + vocation.slice(1) : '',
  ].filter(Boolean).join(' · ');
  words.append(title, facts);
  el.append(frame, words);
  paint(canvas);
  return el;
}
