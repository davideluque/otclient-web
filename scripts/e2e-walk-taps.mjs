import { expect, test } from '@playwright/test';
import { fakeController, tap } from './controller-flow.mjs';
import { mockAssets } from './mock-assets.mjs';

test('ten short D-pad taps from rest produce ten confirmed east steps', async ({page}) => {
  await page.setViewportSize({width:1280, height:720});
  // Fixed times avoid racing a delayed Playwright command on software WebGL.
  await page.clock.install({ time: new Date('2030-01-01T00:00:00Z') });
  await page.addInitScript(fakeController);
  for (const [name, body] of Object.entries(mockAssets)) {
    await page.route('**/assets/760/' + name, route => route.fulfill({body}));
  }
  await page.goto('/jamera.html?tv=1&autologin=0&telemetry=0&proxy=ws://127.0.0.1:18090');
  await page.getByLabel('Account number').fill('1');
  await page.getByLabel('Password', {exact:true}).fill('1');
  await page.getByRole('button', {name:'Log in'}).click();
  await page.getByRole('button', {name:/Trinity/}).click();
  await page.waitForFunction(() => window.jameraPixi?.stage.children[0]?.children.length);
  await tap(page, 10); // activate the controller before the first measured tap

  // Freeze browser time after entering the world. Slow software rendering must
  // not turn the fixture's 100 ms tap into a long hold. The network stays real.
  await page.clock.pauseAt(new Date('2030-01-01T01:00:00Z'));
  async function setEast(pressed) {
    await page.evaluate(pressed => {
      const east = window.testPad.buttons[15];
      east.pressed = pressed;
      east.value = Number(pressed);
    }, pressed);
  }
  for (let step = 1; step <= 10; step++) {
    await setEast(true);
    await page.clock.runFor(100);
    await setEast(false);
    await page.clock.runFor(32);
    await expect.poll(() => page.evaluate(() => window.jameraWorld.playerX)).toBe(100 + step);
    // Grass costs about 681 ms at the mock character's speed. Let a queued
    // accidental follow-up execute before checking this tap's final position.
    await page.waitForTimeout(800);
    await page.clock.fastForward(800);
    expect(await page.evaluate(() => window.jameraWorld.playerX)).toBe(100 + step);
  }
});
