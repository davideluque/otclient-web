import { test, expect } from '@playwright/test';
import { mockAssets } from './mock-assets.mjs';

test('Show metrics survives reload, while a launch override lasts one visit', async ({page}) => {
  for (const [file,body] of Object.entries(mockAssets)) {
    await page.route('**/assets/760/' + file, r => r.fulfill({body}));
  }
  const url = '/play.html?tv=1&autologin=0&telemetry=0&proxy=ws://127.0.0.1:18090';
  async function enter(extra = '') {
    await page.goto(url + extra);
    await page.getByLabel('Account number',{exact:true}).fill('1');
    await page.getByLabel('Password',{exact:true}).fill('1');
    await page.getByRole('button',{name:'Log in'}).click();
    await page.getByRole('button',{name:/Trinity/}).click();
    await expect(page.locator('.game-menu-btn')).toBeVisible();
  }
  const readout = page.locator('.game-metrics');
  await enter(); // On from the start (#1226).
  await expect(readout).toBeVisible();
  await enter('&metrics=0');
  await expect(readout).toHaveCount(0);
  await enter();
  await expect(readout).toBeVisible();
  await page.locator('.game-menu-btn').click();
  await page.getByRole('button',{name:'Settings',exact:true}).click();
  await page.getByRole('tab',{name:'Display',exact:true}).click();
  await page.getByRole('switch',{name:'Show FPS and ping'}).click();
  await page.keyboard.press('Escape'); // On a TV the hint line shows Back instead of a close button.
  await expect(readout).toHaveCount(0);
  await enter('&metrics=1');
  await expect(readout).toBeVisible();
  await enter(); // Switched off stays off.
  await expect(readout).toHaveCount(0);
});
