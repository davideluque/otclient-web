import { lootLimit, type LootListProtocol } from '../../loot/lootList';
import { choices } from './discover';

function items(words: string[]) {
  if (!words.every(word => /^[1-9]\d{0,4}$/.test(word))) return;
  const ids = words.map(Number);
  if (ids.every(id => id <= 65535) && new Set(ids).size === ids.length) return ids;
}

export const lootList: LootListProtocol = {
  coins: [3031, 3035, 3043],
  parse(text) {
    if (text === 'can loot-list') return 'offer';
    if (text === 'refused loot wait') return 'wait';
    if (text.startsWith('refused loot ')) return 'refused';
    const saved = /^saved loot (\d+)$/.exec(text);
    if (saved) return { revision: saved[1] };
    if (!text.startsWith('part loot ')) return;
    const [, , revision, choice, header, ...words] = text.split(' ');
    if (!/^\d+$/.test(revision) || choice !== 'all' && choice !== 'except' && choice !== 'only' || header !== 'never') return;
    const at = words.indexOf('only');
    if (at < 0 || words.length > lootLimit + 1) return;
    const never = items(words.slice(0, at)), only = items(words.slice(at + 1));
    if (never && only) return { revision, state: { choice, never, only } };
  },
  build(revision, { choice, never, only }) {
    return choices(['put loot', revision, choice, 'never', ...never, 'only', ...only].join(' '));
  },
};
