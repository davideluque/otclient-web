import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { mockAssets } from './mock-assets.mjs';

const reason = 'Mock refusal: the server is closed for maintenance.';

test('a game-server refusal returns to the login form with its reason', async ({ page }) => {
  for (const [filename, body] of Object.entries(mockAssets)) {
    await page.route('**/assets/760/' + filename, (route) =>
      route.fulfill({ contentType: 'application/octet-stream', body }));
  }
  await page.goto('/jamera.html?autologin=0&telemetry=0&proxy=ws://127.0.0.1:18090');

  // proxy/mockOtServer.ts refuses every game login for account 49001.
  await page.getByLabel('Account number',{exact:true}).fill('49001');
  await page.getByLabel('Password', { exact: true }).fill('mock');
  await page.getByRole('button', { name: 'Log in' }).click();
  await page.getByRole('button', { name: /Trinity/ }).click();

  await expect(page.locator('[data-role=error]')).toHaveText(reason);
  await expect(page.locator('.jamera-login')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Log in' })).toBeEnabled();
  expect(await page.evaluate(() => window.jameraWorld === undefined)).toBe(true);

  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('link', { name: 'Save diagnostics' }).click(),
  ]);
  const text = await readFile(await download.path(), 'utf8');
  expect(JSON.parse(text)).toContainEqual({ level: 'error', message: 'Game login refused', time: expect.any(String) });
  expect(text).not.toContain('maintenance');

  await page.getByRole('button',{name:'Dismiss diagnostics'}).click();
  await expect(page.getByRole('link',{name:'Save diagnostics'})).toHaveCount(0);

  // A fresh login with an admitted account enters the world.
  await page.getByLabel('Account number',{exact:true}).fill('1');
  await page.getByLabel('Password', { exact: true }).fill('1');
  await page.getByRole('button', { name: 'Log in' }).click();
  await expect(page.locator('[data-role=error]')).toHaveText('');
  await page.getByRole('button', { name: /Trinity/ }).click();
  await expect(page.locator('.jamera-login')).toBeHidden();
  await page.waitForFunction(() => window.jameraWorld?.getCreature(window.jameraWorld.playerCreatureId)?.name === 'Trinity');
});
