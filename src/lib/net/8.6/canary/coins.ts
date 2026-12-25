import type { UseOnItself } from '../../common/types';

/** Client ids: gold, platinum and crystal coins. */
const GOLD = 3031, PLATINUM = 3035, CRYSTAL = 3043;

/**
 * Coins are changed by using them on themselves: today's game files mark them "use with", and the server refuses a
 * plain use. 100 become one of the next kind. Of fewer, the server changes one into 100 smaller coins, so that must be
 * asked for: it would fill a backpack by accident.
 */
export function useCoins(itemId: number, count: number): UseOnItself | null {
  switch (itemId) {
    case GOLD: return count >= 100 ? { label: 'Change to platinum', plain: true } : { label: null, plain: false };
    case PLATINUM: return count >= 100 ? { label: 'Change to crystal', plain: true } : { label: 'Change 1 to 100 gold', plain: false };
    case CRYSTAL: return { label: 'Change 1 to 100 platinum', plain: false };
    default: return null;
  }
}
