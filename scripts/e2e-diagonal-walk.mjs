import { expect, test } from '@playwright/test';
import { fakeController, tap } from './controller-flow.mjs';
import { mockAssets } from './mock-assets.mjs';

// The paced mock charges a diagonal twice the tile (lastStepCost = 2) and
// confirms it as one frame with a row and a column slice, like the server.
const position = page => page.evaluate(() => [window.jameraWorld.playerX, window.jameraWorld.playerY]);

async function enterWorld(page) {
  await page.setViewportSize({width:1280, height:720});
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

const setPad = (page, {up = false, east = false, left = [0, 0], right = [0, 0]}) => page.evaluate(([up, east, left, right]) => {
  for (const [index, down] of [[12, up], [15, east]]) {
    window.testPad.buttons[index].pressed = down;
    window.testPad.buttons[index].value = Number(down);
  }
  [window.testPad.axes[0], window.testPad.axes[1]] = left;
  [window.testPad.axes[2], window.testPad.axes[3]] = right;
}, [up, east, left, right]);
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

test('the left stick never walks diagonally, not even pushed into a corner', async ({page}) => {
  await enterWorld(page);
  await setPad(page, {left:[.5, -.866]});
  await expect.poll(async () => (await position(page))[1], {timeout: 10_000}).toBeLessThanOrEqual(98);
  expect((await position(page))[0]).toBe(100);
  // Drifting into the corner keeps going north.
  await setPad(page, {left:[.72, -.69]});
  const [, cornerY] = await position(page);
  await expect.poll(async () => (await position(page))[1], {timeout: 10_000}).toBeLessThanOrEqual(cornerY - 2);
  expect((await position(page))[0]).toBe(100);
  // A clear push east turns: from there on only the column changes.
  await setPad(page, {left:[1, 0]});
  await expect.poll(async () => (await position(page))[0], {timeout: 10_000}).toBeGreaterThanOrEqual(101);
  const [x, y] = await position(page);
  await expect.poll(async () => (await position(page))[0], {timeout: 10_000}).toBeGreaterThanOrEqual(x + 2);
  expect((await position(page))[1]).toBe(y);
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

test('with "Walk diagonally with the right stick" on, the right stick bends a held D-pad walk diagonally and letting go walks straight', async ({page}) => {
  await page.addInitScript(() => localStorage.setItem('jamera.controller.bendWalk', 'true'));
  await enterWorld(page);
  // Up with the right stick pushed right: north-east, every step.
  await setPad(page, {up:true, right:[1, 0]});
  await expect.poll(async () => (await position(page))[1], {timeout: 10_000}).toBeLessThanOrEqual(98);
  const [steeredX, steeredY] = await position(page);
  expect(steeredX - 100).toBe(100 - steeredY);
  // Let the stick go: straight north from the next step on. At most the
  // one diagonal already sent when the stick returned still walks.
  await setPad(page, {up:true});
  await expect.poll(async () => (await position(page))[1], {timeout: 10_000}).toBeLessThanOrEqual(steeredY - 3);
  await setPad(page, {});
  const [x] = await position(page);
  expect(x).toBeGreaterThanOrEqual(steeredX);
  expect(x).toBeLessThanOrEqual(steeredX + 1);
  await page.waitForTimeout(1600);
  expect((await position(page))[0]).toBe(x);
});
