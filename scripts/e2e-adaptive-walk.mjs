import { expect, test } from '@playwright/test';
import { fakeController, openMenu, tap } from './controller-flow.mjs';
import { mockAssets } from './mock-assets.mjs';
import { installClock } from './test-clock.mjs';

test('twenty 200 ms controller taps give ten tiles on road and ten on grass', async ({ page }) => {
  test.setTimeout(120_000);
  // Every fake frame is drawn in full; a small screen keeps thirty taps well inside the timeout.
  await page.setViewportSize({ width: 640, height: 360 });
  await installClock(page, { time: new Date('2030-01-01T00:00:00Z') });
  await page.addInitScript(fakeController);
  for (const [name, body] of Object.entries(mockAssets)) {
    await page.route('**/assets/760/' + name, route => route.fulfill({ body }));
  }
  await page.goto('/jamera.html?tv=1&autologin=0&telemetry=0&proxy=ws://127.0.0.1:18090');
  await page.getByLabel('Account number',{exact:true}).fill('1');
  await page.getByLabel('Password', { exact: true }).fill('1');
  await page.getByRole('button', { name: 'Log in' }).click();
  await page.getByRole('button', { name: /Trinity/ }).click();
  await openMenu(page);
  await page.locator('.game-menu-pane').getByRole('button', { name: 'Chat', exact: true }).click();
  if (await page.locator('.quick-chat-expand').isVisible()) await page.locator('.quick-chat-expand').click(); // Without a controller it opens small.
  await page.locator('.full-chat-input-row input').fill('fixture record steps');
  await page.locator('.full-chat-input-row button').click();
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => window.jameraWorld.getTile(100, 100, 7)?.items[0]?.id === 101);
  await tap(page, 10);
  await page.clock.pauseAt(new Date('2030-01-01T01:00:00Z'));

  async function move(index, x, y, ground) {
    async function press(value) {
      await page.evaluate(({ index, value }) => {
        const button = window.testPad.buttons[index];
        button.pressed = value;
        button.value = Number(value);
      }, { index, value });
    }
    await press(true);
    await page.clock.runFor(200);
    await press(false);
    await page.clock.runFor(32);
    const position = () => page.evaluate(() => {
      const w = window.jameraWorld;
      return [w.playerX, w.playerY, w.getTile(w.playerX, w.playerY, w.playerZ)?.items[0]?.id];
    });
    await expect.poll(position).toEqual([x, y, ground]);
    // The real paced server must have time to execute a second accidental
    // move before the next tap, on either terrain.
    await page.waitForTimeout(750);
    await page.clock.fastForward(800);
    expect(await position()).toEqual([x, y, ground]);
  }

  for (let i = 1; i <= 10; i++) await move(12, 100, 100 - i, 101);
  await move(15, 101, 90, 102);
  for (let i = 1; i <= 10; i++) await move(13, 101, 90 + i, 102);
});
