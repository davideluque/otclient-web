import { expect, test } from '@playwright/test';
import { mockAssets } from './mock-assets.mjs';

test('keys tapped while the page is stalled still walk one tile each', async ({page}) => {
  for (const [file, body] of Object.entries(mockAssets)) await page.route('**/assets/760/'+file, route => route.fulfill({body}));
  await page.goto('/jamera.html?autologin=0&telemetry=0&proxy=ws://127.0.0.1:18090');
  await page.getByLabel('Account number',{exact:true}).fill('1');
  await page.getByLabel('Password',{exact:true}).fill('1');
  await page.getByRole('button',{name:'Log in'}).click();
  await page.getByRole('button',{name:/Trinity/}).click();
  await page.waitForFunction(() => window.jameraPixi?.stage.children[0]?.children.length);
  const x0 = await page.evaluate(() => {
    const x = window.jameraWorld.playerX;
    // After a stall the browser delivers all these events before any timer runs.
    for (const type of ['keydown','keyup','keydown','keyup']) document.body.dispatchEvent(new KeyboardEvent(type,{code:'ArrowRight',bubbles:true}));
    return x;
  });
  await expect.poll(() => page.evaluate(() => window.jameraWorld.playerX)).toBe(x0 + 2);
  await page.waitForTimeout(1000);
  expect(await page.evaluate(() => window.jameraWorld.playerX)).toBe(x0 + 2);
});
