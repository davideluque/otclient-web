import type { LootPad } from '../../lib/gamepad/mapping';

/** What looting, or the Battle list, asks of the buttons in these situations of the table. looting.test.ts checks it against the real looting. */
export const lootPadIn = (now: ReadonlySet<string>): LootPad => ({
  button: 'cross',
  press: now.has('list') ? 'pick' : now.has('items') ? 'take' : now.has('kill') && !now.has('fight') ? 'loot' : 'none',
  dpad: now.has('list') || now.has('items') || now.has('bodies'),
  ...now.has('items') && !now.has('list') && { use: 'Eat' },
});
