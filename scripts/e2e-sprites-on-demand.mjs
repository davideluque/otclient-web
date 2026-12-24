import { expect, test } from '@playwright/test';
import { buildPlaceholderAssets } from './lib/placeholderAssets.ts';
import { packWebAssets } from './lib/webAssets.ts';
import { DatAttr, parseDat } from '../src/lib/dat.ts';
import { OtbFlags, OtbGroups } from '../src/lib/otb.ts';
import { mockAssets } from './mock-assets.mjs';

// The 8.60 mock (MOCK_PROTOCOL=860) sits behind its own proxy; see playwright.config.mjs.
const PROXY_860 = 'ws://127.0.0.1:28090';
const set = new Map();

/** The mock server's items: the client has to agree on which of them carry a count. */
function mockItems() {
  const dat = mockAssets['Tibia.dat'];
  return parseDat(new Uint8Array(dat).buffer).items.map(({ id, attrs }) => ({
    serverId: id, clientId: id,
    flags: attrs.has(DatAttr.Stackable) ? OtbFlags.Stackable | OtbFlags.Pickupable : 0,
    group: attrs.has(DatAttr.Ground) ? OtbGroups.Ground : attrs.has(DatAttr.Splash) ? OtbGroups.Splash
      : attrs.has(DatAttr.FluidContainer) ? OtbGroups.Fluid : attrs.has(DatAttr.Container) ? OtbGroups.Container : 0,
    ...(attrs.has(DatAttr.Ground) ? { speed: 150 } : {}),
  }));
}

test.beforeAll(async () => {
  const assets = buildPlaceholderAssets(mockItems());
  const lists = ['floorChange', 'stairs', 'ladders', 'doors', 'closedDoors', 'food', 'scripted', 'distRead', 'useRead', 'useable', 'moveable'];
  const items = { format: 'otc-web-items-1', names: {}, ...Object.fromEntries(lists.map((list) => [list, []])) };
  await packWebAssets({
    things: assets.things, items, spriteCount: assets.sprites.length,
    readCell: (id) => assets.sprites[id - 1], emit: async (name, data) => { set.set(name, Buffer.from(data)); },
  });
});

test('8.60: play at once while the pictures load, and draw each when it arrives', async ({ page }, testInfo) => {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const sheetRequests = [];
  let release;
  const held = new Promise((resolve) => { release = resolve; });
  let failOnce = true;
  await page.route('**/assets/860/*', async (route) => {
    const name = new URL(route.request().url()).pathname.split('/').pop();
    const body = set.get(name);
    if (!body) return route.fulfill({ status: 404 });
    if (!name.endsWith('.png')) return route.fulfill({ body });
    sheetRequests.push(name);
    await held;
    if (failOnce) {
      failOnce = false;
      return route.fulfill({ status: 503 });
    }
    return route.fulfill({ contentType: 'image/png', body });
  });

  await page.goto('/jamera.html?version=860&autologin=0&telemetry=0&proxy=' + PROXY_860);
  await page.getByLabel('Account name',{exact:true}).fill('mockaccount');
  await page.getByLabel('Password', { exact: true }).fill('secret');
  await page.getByRole('button', { name: 'Log in' }).click();
  await page.getByRole('button', { name: /Trinity/ }).click();
  await page.waitForFunction(() => window.jameraWorld?.tileRevision > 0 && window.jameraPixi?.stage.children.length > 0);
  await expect(page.locator('.picture-progress')).toContainText(/Loading pictures… 0 of \d+/);

  // The whole map packet was understood.
  expect(await page.evaluate(() => Array.from(window.jameraWorld.tilesInRegion(80, 80, 120, 120, 7)).length)).toBe(18 * 14);

  // No sheet has arrived, and walking works.
  await page.keyboard.down('ArrowRight');
  try {
    await page.waitForFunction(() => window.jameraWorld.playerX > 101);
  } finally {
    await page.keyboard.up('ArrowRight');
  }
  expect(await page.evaluate(() => window.jameraAtlas.stream.stats.sheetsLoaded)).toBe(0);
  expect(sheetRequests.length).toBeLessThanOrEqual(5);

  release();
  await page.waitForFunction(() => window.jameraAtlas.stream.stats.firstPictureMs !== null);
  await expect(page.locator('.picture-progress')).toHaveCount(0);
  const stats = await page.evaluate(() => window.jameraAtlas.stream.stats);
  expect(stats.texturesResident).toBeGreaterThan(0);
  expect(stats.failures).toBe(1);
  // One request per sheet, and one more for the sheet that failed.
  expect(sheetRequests.length).toBe(new Set(sheetRequests).size + 1);

  // Pictures in panels: item icons and the outfit preview, known ids and unknown ones.
  const drawn = await page.evaluate(async () => {
    const { stream } = window.jameraAtlas;
    const look = { head: 1, body: 2, legs: 3, feet: 4 };
    const outfit = (lookType) => {
      const canvas = document.createElement('canvas');
      return stream.paintCreature(canvas, { ...look, lookType }, 2) ? canvas : null;
    };
    const canvases = [stream.thumbnail(100, 0), stream.thumbnail(60000, 0), outfit(8), outfit(60000)];
    const painted = (canvas) => canvas !== null && canvas.width > 0
      && canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data.some((value) => value > 0);
    for (let tries = 0; tries < 50 && !canvases.every(painted); tries++) await new Promise((resolve) => setTimeout(resolve, 100));
    return canvases.map(painted);
  });
  expect(drawn).toEqual([true, true, true, true]);

  // An id beyond the set, as a newer server may send.
  await page.evaluate(() => {
    const world = window.jameraWorld;
    const self = world.getCreature(world.playerCreatureId);
    self.outfit = { ...self.outfit, lookType: 60000 };
    world.creatureRevision++;
    world.magicEffects.push({ effectId: 60000, x: self.x, y: self.y, z: self.z, startedAt: performance.now() });
    world.onChange();
  });
  await page.waitForTimeout(300);
  await page.screenshot({ path: testInfo.outputPath('world.png') });
  expect(errors).toEqual([]);
});

test('8.60: coming back, the pictures of the place load before the game connection opens (#847)', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  let served = 0;
  let held = Promise.resolve();
  await page.route('**/assets/860/*', async (route) => {
    const name = new URL(route.request().url()).pathname.split('/').pop();
    const body = set.get(name);
    if (!body) return route.fulfill({ status: 404 });
    if (!name.endsWith('.png')) return route.fulfill({ body });
    await held;
    served++;
    return route.fulfill({ contentType: 'image/png', body });
  });
  /** How many sheets had been served when each game connection opened. */
  const gameOpenedAt = [];
  page.on('websocket', (socket) => { if (new URL(socket.url()).pathname.endsWith('/game')) gameOpenedAt.push(served); });
  const chooseCharacter = async () => {
    await page.goto('/jamera.html?version=860&autologin=0&telemetry=0&proxy=' + PROXY_860);
    await page.getByLabel('Account name', { exact: true }).fill('mockaccount');
    await page.getByLabel('Password', { exact: true }).fill('secret');
    await page.getByRole('button', { name: 'Log in' }).click();
    await page.getByRole('button', { name: /Trinity/ }).click();
  };

  // The first visit: nothing is known about the place, so its pictures load in the world.
  await chooseCharacter();
  await page.waitForFunction(() => window.jameraAtlas?.stream.stats.firstPictureMs != null);
  const needed = served;
  expect(needed).toBeGreaterThan(0);
  expect(gameOpenedAt).toEqual([0]);

  // Coming back, with no picture answered yet: the character must not be in the world.
  let release;
  held = new Promise((resolve) => { release = resolve; });
  served = 0;
  await chooseCharacter();
  await page.evaluate(() => {
    window.sawProgressInWorld = false;
    new MutationObserver(() => { window.sawProgressInWorld ||= !!document.querySelector('.picture-progress'); })
      .observe(document.body, { childList: true, subtree: true });
  });
  await expect(page.locator('.jamera-login [data-role=status]')).toHaveText(/Loading pictures… 0 of \d+/);
  await page.waitForTimeout(600);
  expect(gameOpenedAt).toHaveLength(1);
  expect(await page.evaluate(() => !!window.jameraWorld?.playerCreatureId)).toBe(false);

  release();
  await page.waitForFunction(() => window.jameraAtlas?.stream.stats.firstPictureMs != null);
  // Every sheet of the place was there before the connection, and the world needed no other.
  expect(gameOpenedAt).toHaveLength(2);
  expect(gameOpenedAt[1]).toBeGreaterThan(0);
  expect(gameOpenedAt[1]).toBeGreaterThanOrEqual(needed - 2); // Common effects load after the picture.
  // Complete in its first frames: far sooner than a picture that loads in the world.
  expect(await page.evaluate(() => window.jameraAtlas.stream.stats.firstPictureMs)).toBeLessThan(400);
  await page.waitForTimeout(700);
  expect(await page.evaluate(() => window.sawProgressInWorld)).toBe(false);
  await expect(page.locator('.login-backdrop')).toHaveCount(0);
  expect(errors).toEqual([]);
});
