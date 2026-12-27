import { expect, test } from '@playwright/test';
import { mockAssets } from './mock-assets.mjs';

test('party invite, revoke, join and leave from the Battle list', async ({page}) => {
  for (const [name, body] of Object.entries(mockAssets)) {
    await page.route('**/assets/760/' + name, route => route.fulfill({body}));
  }
  await page.goto('/jamera.html?autologin=0&telemetry=0&proxy=ws://127.0.0.1:18090');
  await page.getByLabel('Account number',{exact:true}).fill('1');
  await page.getByLabel('Password').fill('1');
  await page.getByRole('button', {name:'Log in'}).click();
  await page.getByRole('button', {name:/Trinity/}).click();
  await page.locator('.game-menu-btn').click();
  await page.getByRole('button', {name:'Battle',exact:true}).click();
  const player = page.locator('.battle-list button.entry').filter({hasText:'Other player'});
  await expect(player).toBeVisible();
  const sheetButton = name => page.locator('.action-sheet button', {hasText:name});
  const act = async name => {
    await player.click({button:'right'});
    await sheetButton(name).click();
  };

  await act('Invite to party');
  await expect(player.locator('.markers')).toHaveText('⛨ Invited');
  await act('Revoke invitation');
  await expect(player.locator('.markers')).toHaveCount(0);

  await page.locator('.game-menu-btn').click();
  await page.locator('.game-menu-pane').getByRole('button', {name:'Chat',exact:true}).click();
  if (await page.locator('.quick-chat-expand').isVisible()) await page.locator('.quick-chat-expand').click(); // Without a controller it opens small.
  await page.locator('.full-chat-input-row input').fill('fixture party invitation');
  await page.locator('.full-chat-input-row button').click();
  await page.keyboard.press('Escape');
  await expect(player.locator('.markers')).toHaveText('⛨ Inviting you');
  await act('Join party');
  await expect(player.locator('.markers')).toHaveText('⛨ Leader');
  const leave = page.locator('.battle-list .leave-party');
  await expect(leave).toBeVisible();
  await leave.click();
  await expect(player.locator('.markers')).toHaveCount(0);
  await expect(leave).toBeHidden();
});
