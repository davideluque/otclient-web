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
    const result = {frames:0, controllerRepaints:0, markedFrames:0, walkingPrompts:0};
    let frameId;
    let releasePoll = null;
    function observeFrame() {
      result.frames++;
      if (root.getChildByLabel('Controller interaction tile')?.visible) result.markedFrames++;
      const hint = document.querySelector('.controller-world-action');
      if (hint && !hint.hidden && hint.textContent) result.walkingPrompts++;
      if (releasePoll !== null && window.padPolls > releasePoll) {
        world.onChange = original;
        // A queued south step can still land after release (681 ms on the mock's grass).
        setTimeout(() => resolve({steps:world.selfSteps - start, ...result}), 800);
        return;
      }
      frameId = requestAnimationFrame(observeFrame);
    }
    world.onChange = () => {
      if (new Error().stack.includes('/gamepad/worldControls')) result.controllerRepaints++;
      original();
      // A server can confirm two steps between presentations. Release on the eighth confirmation.
      if (releasePoll === null && world.selfSteps - start >= 8) {
        window.testPad.axes[1] = 0;
        releasePoll = window.padPolls;
        // Sample the eighth tile after the pad processes neutral, before later idle hints.
        cancelAnimationFrame(frameId);
        frameId = requestAnimationFrame(observeFrame);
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
