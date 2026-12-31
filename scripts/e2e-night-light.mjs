import { expect, test } from '@playwright/test';
import { nightAssets } from './mock-assets.mjs';

test('the live map at night shows blue moonlight away from a warm lamp', async ({ page }, testInfo) => {
  await page.setViewportSize({width:1280,height:900}); // High enough to see four squares below the character.
  for (const [name, body] of Object.entries(nightAssets)) {
    await page.route('**/assets/760/' + name, route => route.fulfill({ body }));
  }
  await page.goto('/play.html?autologin=0&telemetry=0&proxy=ws://127.0.0.1:18090');
  await page.getByLabel('Account number',{exact:true}).fill('1');
  await page.getByLabel('Password', {exact:true}).fill('1');
  await page.getByRole('button', {name:'Log in'}).click();
  await page.getByRole('button', {name:/Trinity/}).click();
  await page.waitForFunction(() => window.jameraPixi?.stage.children[0]?.children.length);
  await page.locator('.game-menu-btn').click();
  await page.locator('.game-menu-pane').getByRole('button', {name:'Chat', exact:true}).click();
  if (await page.locator('.quick-chat-expand').isVisible()) await page.locator('.quick-chat-expand').click(); // Without a controller it opens small.
  await page.locator('.full-chat-input-row input').fill('fixture night');
  await page.locator('.full-chat-input-row button').click();
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => window.jameraWorld.worldLight.level === 40);
  const pixels = await page.evaluate(() => {
    const app = window.jameraPixi;
    const root = app.stage.children[0];
    const gl = app.renderer.gl;
    app.render();
    function pixel(x, y) {
      const point = root.toGlobal({x:x*32+16, y:y*32+16});
      const rgb = new Uint8Array(4);
      gl.readPixels(Math.floor(point.x * gl.drawingBufferWidth / app.screen.width),
        gl.drawingBufferHeight - 1 - Math.floor(point.y * gl.drawingBufferHeight / app.screen.height),
        1, 1, gl.RGBA, gl.UNSIGNED_BYTE, rgb);
      return Array.from(rgb.subarray(0, 3));
    }
    return {unlit:pixel(96,100), besideLamp:pixel(99,104)};
  });
  // Generated grass RGB (40,95,50) multiplied by moonlight RGB (64,72,104), which 20 % brightness lifts to (102,109,134).
  [16,41,26].forEach((channel, i) => expect(Math.abs(pixels.unlit[i] - channel)).toBeLessThanOrEqual(1));
  expect(pixels.besideLamp[0]).toBeGreaterThan(pixels.unlit[0] + 5);
  await page.locator('body > canvas').screenshot({path:testInfo.outputPath('live-night.png')});
});
