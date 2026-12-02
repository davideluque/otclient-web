import {expect, test} from '@playwright/test';
import {mockAssets} from './mock-assets.mjs';
import {fakeController, tap} from './controller-flow.mjs';

for (const highlight of [false,true]) test((highlight ? 'opt-in: ' : 'default: ') + 'walking eight confirmed tiles adds no controller repaint requests or persistent marker', async ({page}) => {
  await page.setViewportSize({width:1280,height:720});
  await page.addInitScript(fakeController);
  if (highlight) await page.addInitScript(() => localStorage.setItem('jamera.controller.highlightTile','true'));
  for (const [file,body] of Object.entries(mockAssets)) await page.route('**/assets/760/' + file,r => r.fulfill({body}));
  await page.goto('/jamera.html?tv=1&autologin=0&telemetry=0&proxy=ws://127.0.0.1:18090');
  await expect.poll(() => page.evaluate(() => window.padPolls)).toBeGreaterThan(0);
  await tap(page,9);
  await page.getByLabel('Account number').fill('1');
  await page.getByLabel('Password',{exact:true}).fill('mock');
  await page.getByRole('button',{name:'Log in'}).click();
  await page.getByRole('button',{name:/Trinity/}).click();
  await page.waitForFunction(() => window.jameraPixi?.stage.children.length && window.jameraWorld?.playerCreatureId);
  const counts = await page.evaluate(() => new Promise(resolve => {
    const world = window.jameraWorld;
    const start = world.selfSteps;
    const original = world.onChange;
    const root = window.jameraPixi.stage.children[0];
    const result = {steps:0, frames:0, controllerRepaints:0, markedFrames:0, walkingPrompts:0};
    let frameId;
    function observeFrame() {
      result.frames++;
      if (root.getChildByLabel('Controller interaction tile')?.visible) result.markedFrames++;
      const hint = document.querySelector('.controller-world-action');
      if (hint && !hint.hidden && hint.textContent) result.walkingPrompts++;
      frameId = requestAnimationFrame(observeFrame);
    }
    world.onChange = () => {
      if (new Error().stack.includes('/gamepad/worldControls')) result.controllerRepaints++;
      original();
      // A server can confirm two steps between presentations. Release on the eighth confirmation.
      result.steps = world.selfSteps - start;
      if (result.steps >= 8) {
        window.testPad.axes[1] = 0;
        world.onChange = original;
        cancelAnimationFrame(frameId);
        resolve(result);
      }
    };
    frameId = requestAnimationFrame(observeFrame);
    window.testPad.axes[1] = 1; // Pass the Rat and Wolf two and four tiles south.
  }));
  console.log('Controller interaction walk', JSON.stringify(counts));
  expect(counts.steps).toBe(8);
  expect(counts.frames).toBeGreaterThan(0);
  expect(counts.walkingPrompts).toBe(0);
  if (highlight) {
    expect(counts.controllerRepaints).toBeGreaterThan(0);
    expect(counts.markedFrames).toBeGreaterThan(0);
  } else {
    expect(counts.controllerRepaints).toBe(0);
    expect(counts.markedFrames).toBe(0);
  }
});
