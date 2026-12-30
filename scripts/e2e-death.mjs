// #1280. Dying: Ok brings the same character back, Cancel goes to the characters, with a mouse, keys, a finger and a controller.
import { expect, test } from '@playwright/test';
import { fakeController, tap } from './controller-flow.mjs';
import { mockAssets } from './mock-assets.mjs';

for (const [width, height, tv = false] of [[1280, 720], [390, 844], [844, 390], [1920, 1080, true]]) {
  const phone = width < 900;
  test.describe(`at ${width}x${height}`, () => {
    test.use({ viewport: { width, height }, hasTouch: phone, isMobile: phone });
    test('after a death Ok goes on playing and Cancel goes to the characters', async ({ page }, info) => {
      test.setTimeout(150_000);
      let game, games = 0;
      await page.routeWebSocket(/\/game(\?|$)/, route => { game = route; games++; const server = route.connectToServer(); route.onMessage(data => server.send(data)); });
      if (tv) await page.addInitScript(fakeController);
      for (const [name, body] of Object.entries(mockAssets)) await page.route('**/assets/*/' + name, r => r.fulfill({ body }));
      await page.goto(`/play.html?autologin=0&telemetry=0&tv=${Number(tv)}`);
      if (tv) { await expect.poll(() => page.evaluate(() => window.padPolls)).toBeGreaterThan(0); await tap(page, 9); }
      await page.getByLabel('Account number', { exact: true }).fill('1');
      await page.getByLabel('Password', { exact: true }).fill('mock');
      await page.getByRole('button', { name: 'Log in', exact: true }).click();
      const characters = page.locator('.characters button'), dead = page.getByRole('alertdialog', { name: 'You are dead' });
      await characters.first().click();
      const playing = () => page.waitForFunction(() => window.jameraClient?.getState() === 'in_game' && window.jameraWorld?.getCreature(0x40000001)?.health > 0);
      await playing();
      if (tv) await tap(page, 10);

      async function die(closed) {
        await page.evaluate(() => window.jameraClient.send(window.jameraClient.getProtocol().chat.buildSay('fixture death')));
        await expect(dead).toBeVisible();
        // The server closes the game after a death, at once or a little later.
        if (closed) { await game.close(); await expect.poll(() => page.evaluate(() => window.jameraClient.getState())).toBe('character_list'); }
        if (!phone) await expect(dead.getByRole('button', { name: 'Ok' })).toBeFocused();
        await page.screenshot({ path: info.outputPath(`dead-${closed ? 'closed' : 'open'}.png`) });
        await page.waitForTimeout(1000); // Presses that were meant for the fight do nothing.
      }
      const choose = async (label) => {
        const button = dead.getByRole('button', { name: label });
        if (tv) await tap(page, label === 'Ok' ? 0 : 1);
        else if (phone) await button.tap();
        else if (label === 'Ok') await page.keyboard.press('Enter');
        else await page.keyboard.press('Escape');
        await expect(dead).toHaveCount(0);
      };

      for (const closed of [false, true]) {
        const before = games;
        await die(closed);
        await choose('Ok');
        await expect.poll(() => games).toBe(before + 1);
        await playing();
        expect(games).toBe(before + 1);
      }
      await page.screenshot({ path: info.outputPath('again.png') });
      const before = games;
      await die(true);
      await choose('Cancel');
      await expect(characters.first()).toBeVisible();
      await page.waitForTimeout(800);
      expect(games).toBe(before);
      await expect(characters.first()).toBeVisible();
      await page.screenshot({ path: info.outputPath('characters.png') });
    });
  });
}
