import { expect, test } from '@playwright/test';
import { fakeController, press, tap, tapStick } from './controller-flow.mjs';
import { mockAssets } from './mock-assets.mjs';

test('walking out of sight removes monsters from the open Battle list', async ({page}) => {
  await page.setViewportSize({width:1280,height:720});
  await page.addInitScript(fakeController);
  for (const [name, body] of Object.entries(mockAssets)) {
    await page.route('**/assets/760/' + name, route => route.fulfill({body}));
  }
  await page.goto('/jamera.html?tv=1&autologin=0&telemetry=0&proxy=ws://127.0.0.1:18090');
  await page.getByLabel('Account number').fill('1');
  await page.getByLabel('Password', {exact:true}).fill('1');
  await page.getByRole('button', {name:'Log in'}).click();
  await page.getByRole('button', {name:/Trinity/}).click();
  await page.locator('.game-menu-btn').click();
  await page.getByRole('button', {name:'Battle', exact:true}).click();
  const rat = page.locator('.battle-list').getByText('Rat', {exact:true});
  await expect(rat).toBeVisible();
  await tap(page, 11); // wake the pad before issuing the target command
  await tapStick(page, 10);
  await expect.poll(() => page.evaluate(() => window.mockReplies.messages.some(m => m.includes('Target 1073741825')))).toBe(true);
  await press(page, 15);
  try {
    await page.waitForFunction(() => window.jameraWorld.playerX >= 109);
  } finally {
    await press(page, 15, false);
  }
  await expect(rat).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => window.mockReplies.messages.some(m => m.includes('Target 0')))).toBe(true);
  await expect(page.locator('.battle-list')).toBeVisible();
});
