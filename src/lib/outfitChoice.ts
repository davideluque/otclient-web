import type { OutfitChoice, PlayerOutfit } from './net/common/types';
import { HSI_H_STEPS, PALETTE_SIZE } from './outfitColors';

export type ColourPart = 'head' | 'body' | 'legs' | 'feet';
export const COLOUR_PARTS: readonly ColourPart[] = ['head', 'body', 'legs', 'feet'];

/** The next place in a line of `count`. A new press past an end wraps; holding stops there. */
export function stepIn(count: number, at: number, by: 1 | -1, repeat: boolean): number {
  const next = at + by;
  if (next >= 0 && next < count) return next;
  return repeat ? at : (next + count) % count;
}

/** The next colour in Tibia's grid of 19 by 7. */
export function moveColour(index: number, way: 'up' | 'right' | 'down' | 'left', repeat: boolean): number {
  const column = index % HSI_H_STEPS, row = Math.floor(index / HSI_H_STEPS);
  const by = way === 'up' || way === 'left' ? -1 : 1;
  return way === 'left' || way === 'right'
    ? row * HSI_H_STEPS + stepIn(HSI_H_STEPS, column, by, repeat)
    : stepIn(PALETTE_SIZE / HSI_H_STEPS, row, by, repeat) * HSI_H_STEPS + column;
}

/** Any of the offered outfits in any colours, with every addon the player has for it. */
export function randomOutfit(current: PlayerOutfit, choices: readonly OutfitChoice[], random = Math.random): PlayerOutfit {
  const below = (count: number): number => Math.floor(random() * count);
  const { lookType, addons } = choices[below(choices.length)];
  return { ...current, lookType, addons, head: below(PALETTE_SIZE), body: below(PALETTE_SIZE), legs: below(PALETTE_SIZE), feet: below(PALETTE_SIZE) };
}
