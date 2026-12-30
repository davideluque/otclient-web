import type { CarriedItemsProtocol } from '../common/types';
import { choices } from './discover';

/** Everything the character carries, closed bags too. Always the whole list: what is not in it is gone. */
export const carriedItems: CarriedItemsProtocol = {
  buildRequest: () => choices('items'),
  parse(text) {
    if (text === 'can items') return 'offer';
    if (text === 'items-off') return { amounts: null };
    if (!/^items( \d+:\d+)*$/.test(text)) return;
    return { amounts: new Map(text.split(' ').slice(1).map(pair => pair.split(':').map(Number) as [number, number])) };
  },
};
