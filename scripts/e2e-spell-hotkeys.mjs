import { expect, test } from '@playwright/test';
import { mockAssets } from './mock-assets.mjs';
import { saveHotkeys } from './controller-flow.mjs';

test('the mouse fills an empty hotkey, and its key casts it', async ({ page }) => {
  await page.addInitScript(saveHotkeys, {words:['', '', '', 'utevo lux', ...Array(20).fill('')]});
  for (const [name, body] of Object.entries(mockAssets)) {
    await page.route('**/assets/760/' + name, route => route.fulfill({ body }));
  }
  await page.goto('/play.html?autologin=0&telemetry=0&proxy=ws://127.0.0.1:18090');
  await page.getByLabel('Account number',{exact:true}).fill('1');
  await page.getByLabel('Password').fill('1');
  await page.getByRole('button', { name: 'Log in' }).click();
  await page.getByRole('button', { name: /Trinity/ }).click();

  const button = name => page.locator('.touch-hotkeys ul.on').getByRole('button',{name});
  await expect(button(/^Key 3: Light$/)).toBeVisible();
  await page.locator('.game-menu-btn').click();
  await page.getByRole('button',{name:'Hotkeys',exact:true}).click();
  await page.getByRole('tab',{name:'Ring',exact:true}).click();
  await page.locator('.pad-hotkeys').getByRole('button',{name:'Key 1: Empty'}).click();
  await expect(page.getByRole('heading',{name:'Key 1',exact:true})).toBeVisible();
  await page.getByRole('tab',{name:'Healing',exact:true}).click();
  await page.locator('.pad-choice').filter({hasText:'Light Healing'}).first().click();
  await page.getByRole('button',{name:'Close',exact:true}).click();
  await expect(button('Key 1: Light Healing')).toBeVisible();
  // Capture the cast echo and its bubble as they arrive: the bubble is short-lived and
  // can expire before a poll sees it when the host is under load.
  await page.evaluate(() => {
    window.__castEcho = { messages: [], bubbles: [] };
    window.jameraChat.manager.subscribe((msg) => {
      window.__castEcho.messages.push(msg.text);
      for (const b of window.jameraChat.manager.speechBubbles) window.__castEcho.bubbles.push(b.text);
    });
  });
  await page.keyboard.press('1');
  await page.waitForFunction(() => window.__castEcho.messages.includes('exura'));
  expect(await page.evaluate(() => window.__castEcho.bubbles.some(t => t.split('\n').includes('exura')))).toBe(true);
});
