import type { Frags, FragsProtocol } from '../../frags/state';
import { skullAt } from './creatureParser';
import { choices } from './discover';

function whole(text: string): number {
  return /^\d+$/.test(text) ? Number(text) : NaN;
}

export const frags: FragsProtocol = {
  build: () => choices('kills'),
  parse(text) {
    if (text === 'can kills') return 'offer';
    if (text === 'kills later') return 'later';
    if (!text.startsWith('kills ')) return;
    const [header, ...entries] = text.slice(6).split(';');
    const fields = header.split(' ').map(whole);
    if (fields.length !== 10 || !fields.every(Number.isSafeInteger) || entries.length > 100) return;
    const [code, seconds, day, dayLimit, week, weekLimit, month, monthLimit, redDays, blackDays] = fields;
    if (!dayLimit || !weekLimit || !monthLimit) return;
    const skull = skullAt(code);
    const kills: Frags['kills'] = [];
    for (const entry of entries) {
      const colon = entry.indexOf(':');
      if (colon < 1 || colon === entry.length - 1) return;
      const ago = whole(entry.slice(0, colon));
      if (!Number.isSafeInteger(ago)) return;
      kills.push({ ago, name: entry.slice(colon + 1) });
    }
    return {
      skull: skull === 'White' || skull === 'Red' || skull === 'Black' ? skull : undefined,
      seconds, day, dayLimit, week, weekLimit, month, monthLimit, redDays, blackDays, kills,
    };
  },
};
