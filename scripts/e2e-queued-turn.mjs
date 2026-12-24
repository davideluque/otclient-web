import { expect, test } from '@playwright/test';
import { mockAssets } from './mock-assets.mjs';
import { installClock } from './test-clock.mjs';

test('a confirmed turn that replaces a queued east step keeps the camera continuous', async ({ page }) => {
  // Hold one early move until the next intent arrives, as Jamera's single
  // queued movement task does. The mock processes the winning packet and
  // returns its real north row; no client state or render response is faked.
  let replaced = false;
  let waitingEast = false;
  await page.routeWebSocket(/\/game(\?|$)/, socket => {
    const server = socket.connectToServer();
    socket.onMessage(message => {
      if (!replaced && Buffer.isBuffer(message) && message.length === 3) {
        if (message[2] === 0x66) { waitingEast = true; return; }
        if (message[2] === 0x65 && waitingEast) replaced = true;
      }
      server.send(message);
    });
  });
  // Fixed times avoid racing a delayed Playwright command on software WebGL.
  await installClock(page, { time: new Date('2030-01-01T00:00:00Z') });
  await page.setViewportSize({ width: 1280, height: 720 });
  for (const [name, body] of Object.entries(mockAssets)) {
    await page.route('**/assets/760/' + name, route => route.fulfill({ body }));
  }
  await page.goto('/jamera.html?tv=1&autologin=0&telemetry=0&proxy=ws://127.0.0.1:18090');
  await page.getByLabel('Account number',{exact:true}).fill('1');
  await page.getByLabel('Password', { exact: true }).fill('1');
  await page.getByRole('button', { name: 'Log in' }).click();
  await page.getByRole('button', { name: /Trinity/ }).click();
  await page.waitForFunction(() => window.jameraPixi?.stage.children[0]?.children.length);
  await page.clock.pauseAt(new Date('2030-01-01T01:00:00Z'));
  await page.evaluate(() => {
    const world = window.jameraWorld;
    const camera = window.jameraPixi.stage.children[0];
    const update = world.onChange;
    let previousY = world.playerY;
    window.turnOffset = null;
    world.onChange = () => {
      const previousX = camera.x;
      update();
      if (world.playerY !== previousY) window.turnOffset = Math.abs(camera.x - previousX);
      previousY = world.playerY;
    };
  });
  await page.keyboard.down('ArrowRight');
  await page.clock.runFor(110);
  await page.keyboard.up('ArrowRight');
  await page.keyboard.down('ArrowUp');
  await page.clock.runFor(100);
  await page.keyboard.up('ArrowUp');
  await expect.poll(() => page.evaluate(() => window.turnOffset)).not.toBeNull();
  expect(replaced).toBe(true);
  expect(await page.evaluate(() => [window.jameraWorld.playerX, window.jameraWorld.playerY])).toEqual([100, 99]);
  // At this speed a frame advances less than one world pixel. Allow two
  // for a dispatch just before the next animation frame.
  expect(await page.evaluate(() => window.turnOffset)).toBeLessThan(2);
});
