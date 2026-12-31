import { expect, test } from '@playwright/test';
import { fakeController } from './controller-flow.mjs';
import { mockAssets } from './mock-assets.mjs';

test.describe.configure({ mode: 'parallel' }); // Ten minutes in a row, and each test has a page of its own.

// #691: while a predicted step waits for the server, the camera is ahead of
// the confirmed position the server's 18×14 window is centred on. Every
// frame, every tile on screen must be inside that window and painted.

// Delay every message from the server, in order, to model a round trip.
function delayServer(latencyMs) {
  const Native = window.WebSocket;
  const delayed = new WeakSet();
  window.WebSocket = class extends Native {
    constructor(...args) {
      super(...args);
      // Registered first, so it runs before the client's own listeners.
      this.addEventListener('message', (event) => {
        if (delayed.has(event)) return;
        event.stopImmediatePropagation();
        setTimeout(() => {
          const copy = new MessageEvent('message', { data: event.data });
          delayed.add(copy);
          this.dispatchEvent(copy);
        }, latencyMs);
      });
    }
  };
}

const SCREENS = [
  { name: 'Fill the screen 1280×720', width: 1280, height: 720, query: '', fill: true },
  { name: 'TV 1280×720', width: 1280, height: 720, query: '&tv=1' },
  { name: 'desktop 1280×720', width: 1280, height: 720, query: '' },
];
const LATENCIES = [150, 300];
const KEYS = ['ArrowLeft', 'Numpad7', 'ArrowUp', 'Numpad9', 'ArrowRight', 'Numpad3', 'ArrowDown', 'Numpad1'];

async function enter(page, screen, latency) {
  await page.setViewportSize({ width: screen.width, height: screen.height });
  if (screen.query) await page.addInitScript(fakeController);
  if (screen.fill) await page.addInitScript(() => localStorage.setItem('otclient.settings.device.fillWorld','true'));
  await page.addInitScript(delayServer, latency);
  for (const [name, body] of Object.entries(mockAssets)) {
    await page.route('**/assets/760/' + name, (route) => route.fulfill({ body }));
  }
  await page.goto(`/play.html?autologin=0&telemetry=0&proxy=ws://127.0.0.1:18090${screen.query}`);
  await page.getByLabel('Account number',{exact:true}).fill('1');
  await page.getByLabel('Password', { exact: true }).fill('1');
  await page.getByRole('button', { name: 'Log in' }).click();
  await page.getByRole('button', { name: /Trinity/ }).click();
  await page.waitForFunction(() => window.jameraWorld?.tileRevision > 0 && window.jameraPixi?.stage.children[0]?.children.length);
}

/** Records every frame with a tile on screen that the server has not sent or that is not painted. */
async function watchEdges(page) {
  await page.evaluate(async () => {
    const { liveViewCells } = await import('/src/lib/jamera/renderer.ts');
    const app = window.jameraPixi;
    const world = window.jameraWorld;
    window.edgeFrames = { frames: 0, key: '', bad: {}, ahead: {}, sawNewCell: false };
    // After the frame renders: what the player actually saw.
    app.ticker.add(() => {
      const view = liveViewCells();
      const root = app.stage.children[0];
      if (!view || !root) return;
      const a = root.toLocal({ x: 0, y: 0 });
      const b = root.toLocal({ x: app.screen.width, y: app.screen.height });
      // Ignore slivers under a hundredth of a tile (rounding at an exact fit).
      const eps = 0.01;
      const x1 = Math.floor(a.x / 32 + eps), x2 = Math.ceil(b.x / 32 - eps) - 1;
      const y1 = Math.floor(a.y / 32 + eps), y2 = Math.ceil(b.y / 32 - eps) - 1;
      const cells = new Map(view.cells.map((c) => [`${c.dx},${c.dy}`, c]));
      const { fromX, fromY } = world.getCreature(world.playerCreatureId) || {};
      window.edgeFrames.frames++;
      // How many tiles the picture is ahead of the confirmed position.
      const ahead = Math.max(Math.abs((a.x + b.x) / 64 - .5 - world.playerX), Math.abs(((a.y + b.y) / 64 - .5) - world.playerY));
      window.edgeFrames.ahead[window.edgeFrames.key] = Math.max(window.edgeFrames.ahead[window.edgeFrames.key] ?? 0, Math.round(ahead * 100) / 100);
      for (let y = y1; y <= y2; y++) {
        for (let x = x1; x <= x2; x++) {
          const cell = cells.get(`${x - world.playerX},${y - world.playerY}`);
          // Only the last step's new strip lies outside the previous window.
          if (!window.edgeFrames.sawNewCell && cell && fromX !== undefined && fromY !== undefined) {
            window.edgeFrames.sawNewCell = !cells.has(`${x - fromX},${y - fromY}`);
          }
          const kind = !cell ? 'unsent' : !cell.known ? 'missing' : !cell.painted ? 'unpainted' : null;
          if (kind) {
            // One count per frame, walking direction and kind of tile.
            const at = `${window.edgeFrames.key} ${kind}`;
            window.edgeFrames.bad[at] ??= { frames: new Set(), example: [x - world.playerX, y - world.playerY] };
            window.edgeFrames.bad[at].frames.add(window.edgeFrames.frames);
          }
        }
      }
    }, undefined, -100);
  });
}

async function expectNoBlack(page) {
  const result = await page.evaluate(() => ({
    frames: window.edgeFrames.frames,
    bad: Object.entries(window.edgeFrames.bad).map(([at, { frames, example }]) => `${at}: ${frames.size} frames, e.g. ${example}`),
  }));
  expect(result.frames).toBeGreaterThan(100);
  expect(result.bad).toEqual([]);
}

for (const screen of SCREENS) {
  for (const latency of LATENCIES) {
    test(`${screen.name}, ${latency} ms: no unsent or unpainted tile on screen while walking`, async ({ page }) => {
      test.setTimeout(120_000);
      await enter(page, screen, latency);
      if (screen.fill) await expect(page.locator('html')).toHaveClass(/fill-world/);
      await watchEdges(page);

      for (const key of KEYS) {
        const start = await page.evaluate((k) => { window.edgeFrames.key = k; return window.jameraWorld.selfSteps; }, key);
        await page.keyboard.down(key);
        try {
          await page.waitForFunction((s) => window.jameraWorld.selfSteps >= s + 3, start, { timeout: 20_000 });
        } finally {
          await page.keyboard.up(key);
        }
        await page.waitForTimeout(latency + 900);
      }
      await expectNoBlack(page);
    });
  }
}

// #1223: with haste a step is over before the ground was painted again.
for (const [width, height] of [[320, 568], [430, 932], [960, 540]]) for (const latency of [150, 400]) {
  test(`fast steps, ${width}x${height}, ${latency} ms: no unsent or unpainted tile on screen`, async ({ page }) => {
    test.setTimeout(120_000);
    await enter(page, { width, height, query: '' }, latency);
    if (width < height) await page.getByRole('button', { name: 'Close chat', exact: true }).click();
    await page.evaluate(() => window.jameraClient.send(window.jameraClient.getProtocol().chat.buildSay('fixture fast')));
    await page.waitForFunction(() => window.jameraWorld.getCreature(window.jameraWorld.playerCreatureId)?.speed === 750);
    await watchEdges(page);
    for (const key of KEYS) {
      const start = await page.evaluate(k => { window.edgeFrames.key = k; return window.jameraWorld.selfSteps; }, key);
      await page.keyboard.down(key);
      try {
        await page.waitForFunction(s => window.jameraWorld.selfSteps >= s + 6, start, { timeout: 20_000 });
      } finally {
        await page.keyboard.up(key);
      }
      await page.waitForTimeout(latency + 700);
    }
    await expectNoBlack(page);
    expect(await page.evaluate(() => window.edgeFrames.sawNewCell)).toBe(true);
  });
}

// #1130: a clicked route is drawn ahead as a whole, not step by step.
const ROUTES = { west:[-5,0], northwest:[-3,-3], north:[0,-3], northeast:[2,-3], east:[4,0], southeast:[3,3], south:[0,3], southwest:[-3,3] };
for (const latency of [0, 50, 150, 300]) {
  test(`clicked routes, ${latency} ms: no unsent or unpainted tile on screen while walking`, async ({ page }) => {
    test.setTimeout(120_000);
    await enter(page, { width: 960, height: 540, query: '' }, latency);
    // The routes to the south start where the action bar stands in so low a window.
    await page.addStyleTag({ content: '.action-bar { display:none!important }' });
    await watchEdges(page);
    for (const [name, [dx, dy]] of Object.entries(ROUTES)) {
      const from = await page.evaluate(name => {
        window.edgeFrames.key = name;
        const root = document.documentElement.style, [x, y, tile] = ['--player-x', '--player-y', '--world-tile'].map(key => parseFloat(root.getPropertyValue(key)));
        return { x, y, tile, at: [window.jameraWorld.playerX, window.jameraWorld.playerY] };
      }, name);
      await page.mouse.click(from.x + dx * from.tile, from.y + dy * from.tile);
      await page.waitForFunction(([x, y]) => window.jameraWorld.playerX === x && window.jameraWorld.playerY === y, [from.at[0] + dx, from.at[1] + dy], { timeout: 20_000 });
      await page.waitForTimeout(latency + 900);
    }
    // Another tile in the middle of the way, twice, early and late in a step.
    await page.evaluate(() => { window.edgeFrames.key = 'changed'; });
    const spot = await page.evaluate(() => ['--player-x', '--player-y', '--world-tile'].map(key => parseFloat(document.documentElement.style.getPropertyValue(key))));
    for (const [dx, dy, wait] of [[4,0,900],[0,-3,1150],[-4,0,0]]) {
      await page.mouse.click(spot[0] + dx * spot[2], spot[1] + dy * spot[2]);
      await page.waitForTimeout(wait);
    }
    await page.waitForTimeout(latency + 4500);
    await expectNoBlack(page);
  });
}

// Planned from the confirmed tile, the second way would take the first step twice.
for (const latency of [0, 150, 300]) {
  test(`a second click before the first step is confirmed ends on its tile, ${latency} ms`, async ({ page }) => {
    test.setTimeout(120_000);
    await enter(page, { width: 960, height: 540, query: '' }, latency);
    for (const [first, second] of [[[-3,0],[-3,0]], [[0,-3],[0,-3]], [[-3,0],[0,-3]], [[3,3],[3,3]], [[-2,-3],[4,0]]]) {
      const from = await page.evaluate(() => {
        const [x, y, tile] = ['--player-x', '--player-y', '--world-tile'].map(key => parseFloat(document.documentElement.style.getPropertyValue(key)));
        return { x, y, tile, at: [window.jameraWorld.playerX, window.jameraWorld.playerY] };
      });
      // In the page and in one go: a click of the test takes longer than a hurried player.
      const goal = await page.evaluate(async ({ from, first, second }) => {
        const canvas = window.jameraPixi.canvas, root = window.jameraPixi.stage.children[0];
        const click = (clientX, clientY) => {
          const at = { clientX, clientY, button: 0, bubbles: true, cancelable: true, detail: 1 };
          canvas.dispatchEvent(new PointerEvent('pointerdown', { ...at, buttons: 1, pointerId: 1, pointerType: 'mouse', isPrimary: true }));
          canvas.dispatchEvent(new MouseEvent('mousedown', { ...at, buttons: 1 }));
          canvas.dispatchEvent(new PointerEvent('pointerup', { ...at, pointerId: 1, pointerType: 'mouse', isPrimary: true }));
          canvas.dispatchEvent(new MouseEvent('mouseup', at));
          canvas.dispatchEvent(new MouseEvent('click', at));
        };
        const spot = ([dx, dy]) => [from.x + dx * from.tile, from.y + dy * from.tile];
        click(...spot(first));
        await new Promise(done => setTimeout(done, 100));
        const [x, y] = spot(second), tile = root.toLocal({ x, y });
        click(x, y);
        return [Math.floor(tile.x / 32), Math.floor(tile.y / 32)];
      }, { from, first, second });
      await page.waitForTimeout(latency + 5500);
      const end = await page.evaluate(() => [window.jameraWorld.playerX, window.jameraWorld.playerY]);
      expect(Math.max(Math.abs(end[0] - goal[0]), Math.abs(end[1] - goal[1])), `${first} then ${second} from ${from.at}: meant ${goal}, at ${end}`).toBe(0);
    }
  });
}
