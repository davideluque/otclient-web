/* global URL, window, getComputedStyle */
import { expect } from '@playwright/test';
import { fakeController, tap } from '../controller-flow.mjs';
import { mockAssets } from '../mock-assets.mjs';

const PROXY_860 = 'ws://127.0.0.1:28090';

export async function login860(page, tv = false) {
  if (tv) await page.addInitScript(fakeController);
  await page.route('**/assets/860/*', (route) => {
    const name = new URL(route.request().url()).pathname.split('/').pop();
    if (name === 'manifest.json') {
      return route.fulfill({ json: { files: { dat: 'Tibia.dat', spr: 'Tibia.spr', otb: 'items.otb' } } });
    }
    const body = mockAssets[name];
    return body ? route.fulfill({ contentType: 'application/octet-stream', body }) : route.fulfill({ status: 404 });
  });
  await page.goto(`/play.html?version=860&tv=${Number(tv)}&autologin=0&telemetry=0&proxy=${PROXY_860}`);
  await enter860(page, tv);
}

export async function enter860(page, tv) {
  if (tv) {
    await expect.poll(() => page.evaluate(() => window.padPolls)).toBeGreaterThan(0);
    await tap(page, 9);
  }
  await page.getByLabel('Account name',{exact:true}).fill('mockaccount');
  await page.getByLabel('Password', { exact: true }).fill('secret');
  await page.getByRole('button', { name: 'Log in' }).click();
  await page.getByRole('button', { name: /Trinity/ }).click();
  await expect(page.locator('.hud')).toBeVisible();
}

/** The strip has so many lines of text between the padding, with a gap between each two. */
export async function expectLines(log, lines) {
  await expect.poll(() => log.evaluate((el, lines) => {
    const css = getComputedStyle(el), unit = parseFloat(css.fontSize) / 17;
    const room = el.getBoundingClientRect().height - parseFloat(css.paddingTop) - parseFloat(css.paddingBottom);
    return Math.floor((room - (lines - 1) * 4 * unit) / parseFloat(css.lineHeight));
  }, lines)).toBe(lines);
}
