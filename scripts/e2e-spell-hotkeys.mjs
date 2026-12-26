import { expect, test } from '@playwright/test';
import { mockAssets } from './mock-assets.mjs';

test('the old touch spells stay on F1, F2 and F3, and the mouse fills an empty one', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('jamera.spellSlots', JSON.stringify(['exura sio', 'utevo lux', 'exori']));
  });
  for (const [name, body] of Object.entries(mockAssets)) {
    await page.route('**/assets/760/' + name, route => route.fulfill({ body }));
  }
  await page.goto('/jamera.html?autologin=0&telemetry=0&proxy=ws://127.0.0.1:18090');
  await page.getByLabel('Account number',{exact:true}).fill('1');
  await page.getByLabel('Password').fill('1');
  await page.getByRole('button', { name: 'Log in' }).click();
  await page.getByRole('button', { name: /Trinity/ }).click();

  // The first of them needed a name and never worked: its button is empty.
  const button = name => page.locator('.touch-hotkeys ul.on').getByRole('button',{name});
  await expect(button(/^F2: Light$/)).toBeVisible();
  await button('F1: Empty').click();
  await expect(page.getByRole('heading',{name:'Hotkey for F1'})).toBeVisible();
  await page.getByRole('tab',{name:'Healing',exact:true}).click();
  await page.locator('.pad-choice').filter({hasText:'Light Healing'}).first().click();
  await page.getByRole('button',{name:'Close',exact:true}).click();
  await expect(button('F1: Light Healing')).toBeVisible();
  // Capture the cast echo and its bubble as they arrive: the bubble is short-lived and
  // can expire before a poll sees it when the host is under load.
  await page.evaluate(() => {
    window.__castEcho = { messages: [], bubbles: [] };
    window.jameraChat.manager.subscribe((msg) => {
      window.__castEcho.messages.push(msg.text);
      for (const b of window.jameraChat.manager.speechBubbles) window.__castEcho.bubbles.push(b.text);
    });
  });
  await page.keyboard.press('F1');
  await page.waitForFunction(() => window.__castEcho.messages.includes('exura'));
  expect(await page.evaluate(() => window.__castEcho.bubbles.some(t => t.split('\n').includes('exura')))).toBe(true);
});
