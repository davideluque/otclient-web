import { test } from '@playwright/test';
import { delayLine, random } from '../proxy/delayLine.ts';
import { turnAssets } from './mock-assets.mjs';

async function connect(page, link) {
  const rand = random(973);
  let game, offlineUntil = 0;
  await page.routeWebSocket(/\/(login|game)(\?|$)/, route => {
    if (performance.now() < offlineUntil) return route.close({ code: 1012 });
    const server = route.connectToServer();
    if (new URL(route.url()).pathname !== '/game') return;
    game = route;
    route.onMessage(delayLine(() => link, message => server.send(message), rand));
    server.onMessage(delayLine(() => link, message => route.send(message), rand));
  });
  for (const [file, body] of Object.entries(turnAssets)) {
    await page.route('**/assets/760/' + file, route => route.fulfill({ body }));
  }
  await page.goto('/play.html?tv=0&autologin=0&telemetry=0&proxy=ws://127.0.0.1:18090');
  await page.getByLabel('Account number', { exact: true }).fill('1');
  await page.getByLabel('Password', { exact: true }).fill('1');
  await page.getByRole('button', { name: 'Log in' }).click();
  await page.getByRole('button', { name: /Trinity/ }).click();
  await page.waitForFunction(() => window.jameraWorld && window.jameraWorld.tileRevision &&
    window.jameraPixi && window.jameraPixi.stage.children.length);

  return async () => {
    await page.evaluate(() => { window.beforeDrop = window.jameraWorld; });
    const dropped = performance.now();
    offlineUntil = dropped + 2000;
    await game.close({ code: 1012 });
    // A reconnect must bring back the same character without any input.
    await page.waitForFunction(() => {
      const world = window.jameraWorld;
      const self = world && world.getCreature(world.playerCreatureId);
      return world !== window.beforeDrop && self && self.name === 'Trinity' &&
        window.jameraPixi.stage.children.length && window.jameraClient.getState() === 'in_game';
    }, null, { timeout: 20_000 });
    const recoveredMs = Math.round(performance.now() - dropped);
    await page.keyboard.press('ArrowRight');
    await page.waitForFunction(() => window.jameraWorld.selfSteps > 0);
    return recoveredMs;
  };
}

// Both timestamps belong to the page. A trip back to Playwright can take several frames.
async function measure(page, action, press) {
  await page.evaluate(action => {
    const app = window.jameraPixi, root = app.stage.children[0], world = window.jameraWorld;
    const origin = root.x, startTile = world.playerX, stepMs = 200;
    const sprites = new Map();
    if (action === 'turn') {
      const visit = node => {
        if (node.texture && node.x === world.playerX * 32 && node.y === world.playerY * 32) sprites.set(node, node.texture);
        node.children.forEach(visit);
      };
      visit(root);
    }
    const cells = () => document.querySelectorAll('.container-pane .cell.filled').length;
    const changed = {
      turn: () => Array.from(sprites).some(([node, texture]) => node.texture && node.texture !== texture),
      attack: () => root.getChildByLabel('attack-target', true),
      open: () => cells() === 3,
      take: () => cells() === 2,
      walk: () => root.x !== origin,
    };
    window.picture = null;
    const event = action === 'open' || action === 'take' ? 'pointerdown' : 'keydown';
    window.addEventListener(event, () => {
      const start = performance.now();
      let first, previous = start, x = 0, moved = start, stillMs = 0, jumpsBack = 0, doubleSteps = 0;
      const afterRender = () => {
        const now = performance.now();
        if (first === undefined && changed[action]()) first = Math.round(now - start);
        if (action === 'walk') {
          const next = (origin - root.x) / 32, dx = next - x;
          if (dx) moved = now;
          else if (first !== undefined) stillMs = Math.max(stillMs, now - moved);
          if (dx < 0) jumpsBack++;
          // A skipped tile, or a burst above 1.5x normal speed allowing one world pixel of rounding.
          if (dx > 1 || dx > 1.5 * (now - previous) / stepMs + 1 / 32) doubleSteps++;
          previous = now;
          x = next;
          if (x < 20 - 1e-6 || world.playerX < startTile + 20) return;
          window.picture = { walkMs: first, longestStillMs: Math.round(stillMs), jumpsBack, doubleSteps };
        } else {
          if (first === undefined) return;
          window.picture = { [action + 'Ms']: first };
        }
        app.ticker.remove(afterRender);
      };
      app.ticker.add(afterRender, undefined, -100);
    }, { capture: true, once: true });
  }, action);
  await press();
  const result = await page.waitForFunction(() => window.picture, null, { timeout: 30_000 });
  return result.jsonValue();
}

const say = (page, text) => page.evaluate(words => {
  const client = window.jameraClient;
  client.send(client.getProtocol().chat.buildSay(words));
}, text);

for (const [rttMs, jitterMs] of [[100, 0], [150, 0], [200, 0], [150, 50]]) {
  test(`${rttMs} ms round trip, up to ${jitterMs} ms extra each way`, async ({ page }) => {
    const reconnect = await connect(page, { rttMs, jitterMs, hiccupMs: 0, hiccupEveryMs: 0 });
    await page.keyboard.down('Control');
    const turn = await measure(page, 'turn', () => page.keyboard.press('ArrowUp'));
    await page.keyboard.up('Control');
    const attack = await measure(page, 'attack', () => page.keyboard.press('Space'));
    await page.keyboard.press('Escape');
    await say(page, 'fixture loot');
    await page.waitForFunction(() => window.jameraWorld.getTile(100, 100, 7).items.some(item => item.id === 118));
    const [x, y] = await page.evaluate(() => ['--player-x', '--player-y'].map(key =>
      parseFloat(document.documentElement.style.getPropertyValue(key))));
    await page.mouse.click(x, y, { button: 'right' });
    const open = await measure(page, 'open', () =>
      page.locator('.action-sheet').getByRole('button', { name: 'Open', exact: true }).click());
    const pane = page.locator('.container-pane');
    const take = await measure(page, 'take', () => pane.locator('.cell.filled').nth(1).click());
    await pane.getByRole('button', { name: 'Close', exact: true }).click();
    await pane.locator('.window').waitFor({ state: 'hidden' });
    await say(page, 'fixture fast walk');
    await page.waitForFunction(() => window.jameraWorld.getCreature(window.jameraWorld.playerCreatureId).speed === 750);
    const walk = await measure(page, 'walk', async () => {
      await page.keyboard.down('ArrowRight');
      try {
        await page.waitForFunction(() => window.jameraPrewalk.steps.some(s => s.toX >= 120));
      } finally {
        await page.keyboard.up('ArrowRight');
      }
    });
    console.log({ rttMs, jitterMs, ...walk, ...turn, ...attack, ...open, ...take });
    console.log({ outageMs: 2000, autoReconnectMs: await reconnect(), walkedAgain: true });
  });
}
