import { expect, test } from '@playwright/test';
import { fakeController, tap } from './controller-flow.mjs';
import { mockAssets } from './mock-assets.mjs';
import { installClock } from './test-clock.mjs';

// The paced mock charges a diagonal twice the tile (lastStepCost = 2) and
// confirms it as one frame with a row and a column slice, like the server.
const position = page => page.evaluate(() => [window.jameraWorld.playerX, window.jameraWorld.playerY]);

async function enterWorld(page) {
  await page.setViewportSize({width:1280, height:720});
  await page.addInitScript(fakeController);
  for (const [name, body] of Object.entries(mockAssets)) {
    await page.route('**/assets/760/' + name, route => route.fulfill({body}));
  }
  await page.goto('/play.html?tv=1&autologin=0&telemetry=0&proxy=ws://127.0.0.1:18090');
  await page.getByLabel('Account number',{exact:true}).fill('1');
  await page.getByLabel('Password', {exact:true}).fill('1');
  await page.getByRole('button', {name:'Log in'}).click();
  await page.getByRole('button', {name:/Trinity/}).click();
  await page.waitForFunction(() => window.jameraPixi?.stage.children[0]?.children.length);
  await tap(page, 10); // activate the controller
}

test('a numpad 9 tap is one north-east step and nothing follows', async ({page}) => {
  await enterWorld(page);
  expect(await position(page)).toEqual([100, 100]);
  await page.keyboard.down('Numpad9');
  await page.waitForTimeout(60);
  await page.keyboard.up('Numpad9');
  await expect.poll(() => position(page)).toEqual([101, 99]);
  // Longer than a doubled grass step: an accidental follow-up would have walked.
  await page.waitForTimeout(1600);
  expect(await position(page)).toEqual([101, 99]);
  await page.keyboard.down('Numpad1');
  await page.waitForTimeout(60);
  await page.keyboard.up('Numpad1');
  await expect.poll(() => position(page)).toEqual([100, 100]);
});

const setPad = (page, {up = false, east = false, l2 = false, left = [0, 0], right = [0, 0]}) => page.evaluate(([up, east, l2, left, right]) => {
  for (const [index, down] of [[12, up], [15, east], [6, l2]]) {
    window.testPad.buttons[index].pressed = down;
    window.testPad.buttons[index].value = Number(down);
  }
  [window.testPad.axes[0], window.testPad.axes[1]] = left;
  [window.testPad.axes[2], window.testPad.axes[3]] = right;
}, [up, east, l2, left, right]);
const facing = page => page.evaluate(() => window.jameraWorld.getCreature(window.jameraWorld.playerCreatureId).direction);

test('the right stick rolled in circles leaves a held D-pad walk straight, and the walk ends facing it', async ({page}) => {
  await enterWorld(page);
  await setPad(page, {up:true});
  let degrees = 0;
  const roll = setInterval(() => {
    degrees = (degrees + 30) % 360;
    const r = degrees * Math.PI / 180;
    void setPad(page, {up:true, right:[Math.sin(r), -Math.cos(r)]}).catch(() => {});
  }, 50);
  try {
    await expect.poll(async () => (await position(page))[1], {timeout: 10_000}).toBeLessThanOrEqual(96);
  } finally {
    clearInterval(roll);
  }
  expect((await position(page))[0]).toBe(100);
  // Let go of the walk with the right stick held east: the character stops and faces east.
  await setPad(page, {right:[1, 0]});
  await expect.poll(() => facing(page)).toBe(1);
  const [x, y] = await position(page);
  await page.waitForTimeout(1200);
  expect(await position(page)).toEqual([x, y]);
});

test('the left stick walks diagonally only when held into a corner', async ({page}) => {
  await enterWorld(page);
  await setPad(page, {left:[.24, -.97]});
  await expect.poll(async () => (await position(page))[1], {timeout: 10_000}).toBeLessThanOrEqual(98);
  expect((await position(page))[0]).toBe(100);
  // Drifting towards the corner keeps going north.
  await setPad(page, {left:[.4, -.9]});
  const [, cornerY] = await position(page);
  await expect.poll(async () => (await position(page))[1], {timeout: 10_000}).toBeLessThanOrEqual(cornerY - 2);
  expect((await position(page))[0]).toBe(100);
  // A clear push east turns: from there on only the column changes.
  await setPad(page, {left:[1, 0]});
  await expect.poll(async () => (await position(page))[0], {timeout: 10_000}).toBeGreaterThanOrEqual(101);
  const [x, y] = await position(page);
  await expect.poll(async () => (await position(page))[0], {timeout: 10_000}).toBeGreaterThanOrEqual(x + 2);
  expect((await position(page))[1]).toBe(y);
  // Held into the corner every step goes both ways.
  await setPad(page, {});
  await page.waitForTimeout(1600);
  const from = await position(page);
  await setPad(page, {left:[-.72, .69]});
  await expect.poll(async () => (await position(page))[0], {timeout: 10_000}).toBeLessThanOrEqual(from[0] - 2);
  await setPad(page, {});
  await page.waitForTimeout(1600);
  const to = await position(page);
  expect(from[0] - to[0]).toBe(to[1] - from[1]);
});

test('two D-pad directions held together walk diagonally, every step', async ({page}) => {
  await enterWorld(page);
  await setPad(page, {up:true, east:true});
  await expect.poll(async () => (await position(page))[1], {timeout: 10_000}).toBeLessThanOrEqual(98);
  await setPad(page, {});
  await page.waitForTimeout(1600);
  const [x, y] = await position(page);
  expect(x - 100).toBe(100 - y);
});

test('L2 and a flick of the right stick is exactly one diagonal step', async ({page}) => {
  test.setTimeout(180_000); // Three steps of frozen time take a busy machine long.
  // Frozen time: a software-rendering stall must not swallow or stretch the 100 ms flick.
  await installClock(page, { time: new Date('2030-01-01T00:00:00Z') });
  await enterWorld(page);
  await page.clock.pauseAt(new Date('2030-01-01T01:00:00Z'));
  const pose = async (pad, ms) => { await setPad(page, pad); await page.clock.runFor(ms); };
  await pose({l2:true}, 100);
  // Almost straight: it waits.
  await pose({l2:true, right:[.17, -.98]}, 600);
  await pose({l2:true}, 100);
  await page.waitForTimeout(300);
  expect(await position(page)).toEqual([100, 100]);
  for (const step of [1, 2, 3]) {
    await pose({l2:true, right:[.8, -.6]}, 100);
    await pose({l2:true}, 48);
    await pose({}, 48);
    await expect.poll(() => position(page)).toEqual([100 + step, 100 - step]);
    // Longer than a doubled grass step: an accidental follow-up would have walked.
    await page.waitForTimeout(1500);
    await page.clock.runFor(1500);
    expect(await position(page)).toEqual([100 + step, 100 - step]);
  }
});

test('holding L2 and the right stick keeps walking diagonally, and the right stick alone only turns', async ({page}) => {
  await enterWorld(page);
  // It wins over a left stick that points elsewhere.
  await setPad(page, {l2:true, left:[0, -1]});
  await setPad(page, {l2:true, left:[0, -1], right:[-.7, .7]});
  await expect.poll(async () => (await position(page))[0], {timeout: 10_000}).toBeLessThanOrEqual(98);
  await setPad(page, {});
  await page.waitForTimeout(1600);
  const [x, y] = await position(page);
  // At most the one step north that the left stick may have started first.
  expect(200 - x - y).toBeGreaterThanOrEqual(0);
  expect(200 - x - y).toBeLessThanOrEqual(1);

  // Without L2 the right stick only turns.
  await setPad(page, {right:[.8, -.6]});
  await expect.poll(() => facing(page)).toBe(1);
  await page.waitForTimeout(800);
  expect(await position(page)).toEqual([x, y]);
});
