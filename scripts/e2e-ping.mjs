import { test, expect } from '@playwright/test';
import { mockAssets } from './mock-assets.mjs';

const PROXY = 'ws://127.0.0.1:18090';

/** The readout's numbers, in ms. */
async function numbers(page) {
  const rows = await page.locator('.game-metrics > div:not([hidden])').allTextContents();
  const of = label => {
    const [, value, unit] = rows.join('\n').match(new RegExp(`${label} ([\\d.]+) (ms|s)`)) ?? [];
    return value && Number(value) * (unit === 's' ? 1000 : 1);
  };
  return { ping: of('Ping'), busy: of('Busy') };
}

async function enter(page, extra = '') {
  for (const [file, body] of Object.entries(mockAssets)) await page.route('**/assets/760/' + file, r => r.fulfill({ body }));
  await page.addInitScript(() => localStorage.setItem('otclient.settings.device.showMetrics', 'true'));
  await page.addInitScript(() => localStorage.setItem('otclient.settings.device.showBusy', 'true'));
  await page.goto(`/play.html?autologin=0&telemetry=0&proxy=${PROXY}${extra}`);
  await page.getByLabel('Account number', { exact: true }).fill('1');
  await page.getByLabel('Password', { exact: true }).fill('1');
  await page.getByRole('button', { name: 'Log in' }).click();
  await page.getByRole('button', { name: /Trinity/ }).click();
}

test('a page that is busy raises its own number and not the ping', async ({ page }) => {
  await enter(page, '&tv=1');
  await expect(page.locator('.game-metrics')).toHaveText(/^FPS \d+Ping [\d.]+ m?sBusy [\d.]+ m?s$/, { timeout: 20_000 });
  await page.evaluate(() => {
    setInterval(() => { const end = performance.now() + 700; while (performance.now() < end); }, 1500);
  });
  await expect.poll(async () => (await numbers(page)).busy, { timeout: 20_000 }).toBeGreaterThan(500);
  // The first rough ping, timed by the page, has left the numbers by now.
  await expect.poll(async () => (await numbers(page)).ping, { timeout: 25_000 }).toBeLessThan(350);
  expect((await numbers(page)).busy).toBeGreaterThan(500);
});

test('the ping still shows, as an estimate, in a browser that gives no worker', async ({ page }) => {
  await page.addInitScript(() => { window.Worker = class { constructor() { throw Error('no workers here'); } }; });
  await enter(page);
  await expect(page.locator('.game-metrics')).toHaveText(/^FPS \d+Ping [\d.]+ m?sBusy/, { timeout: 20_000 });
});
