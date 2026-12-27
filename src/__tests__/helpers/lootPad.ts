import type { LootPad } from '../../lib/gamepad/mapping';

/** What looting asks of the buttons in these situations of the table. looting.test.ts checks it against the real looting. */
export const lootPadIn = (now: ReadonlySet<string>): LootPad => ({
  button: 'cross',
  press: now.has('items') ? 'take' : now.has('kill') && !now.has('fight') ? 'loot' : 'none',
  dpad: now.has('items') || now.has('bodies'),
  ...now.has('items') && { use: 'Eat' },
});
