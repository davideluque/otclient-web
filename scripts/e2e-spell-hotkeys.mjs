import { expect, test } from '@playwright/test';
import { mockAssets } from './mock-assets.mjs';

test('a saved argument spell is disabled until replaced in Hotkeys', async ({ page }) => {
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

  await expect(page.locator('.spell-bar button[title*="player name"]')).toBeDisabled();
  await page.locator('.game-menu-btn').click();
  await page.getByRole('button', { name: 'Touch spells', exact: true }).click();
  const editor = page.locator('.spell-customizer');
  await editor.locator('.slot').first().click();
  await expect(editor.locator('.pick').filter({ hasText: 'Heal Friend' })).toBeDisabled();
  await editor.locator('.pick').filter({ has: page.getByText('exura', { exact: true }) }).click();
  await editor.getByRole('button', { name: 'Close' }).click();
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
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('jamera.spellSlots'))[0])).toBe('exura');
});
