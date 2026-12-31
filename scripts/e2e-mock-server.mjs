import { readFile } from 'node:fs/promises';
import { expect } from '@playwright/test';
import { test } from './startup-test.mjs';
import { fakeController, openMenu } from './controller-flow.mjs';
import { mockAssets } from './mock-assets.mjs';
import { spawnMap } from '../src/__tests__/fixtures/spawnMap.ts';

test('login, render the mock world, walk east and exchange chat', async ({ page }, testInfo) => {
  await page.setViewportSize({width:1280,height:900}); // High enough to see four squares below the character.
  const errors = [];
  const consoleLog = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    consoleLog.push(message.type() + ': ' + message.text());
    if (/Unhandled opcode/i.test(message.text())) errors.push(message.text());
  });

  // Keep the shipped manifest, asset loader, parsers and renderer in the loop.
  for (const [filename, body] of Object.entries(mockAssets)) {
    await page.route('**/assets/760/' + filename, (route) =>
      route.fulfill({ contentType: 'application/octet-stream', body }));
  }

  try {
    await page.goto('/play.html?autologin=0&telemetry=0&proxy=ws://127.0.0.1:18090');
    await page.getByLabel('Account number',{exact:true}).fill('1');
    await page.getByLabel('Password').fill('1');
    await page.getByRole('button', { name: 'Log in' }).click();
    await page.getByRole('button', { name: /Trinity/ }).click();

    // Stage children are attached only when the map, atlas and renderer are ready.
    await page.waitForFunction(() => window.jameraWorld?.tileRevision > 0 && window.jameraPixi?.stage.children.length > 0);
    const initial = await page.evaluate(() => {
      const w = window.jameraWorld;
      return {
        position: [w.playerX, w.playerY, w.playerZ],
        tiles: Array.from(w.tilesInRegion(80, 80, 120, 120, 7)).length,
        names: w.getAllCreatures().map((c) => c.name),
      };
    });
    expect(initial.position).toEqual([100, 100, 7]);
    expect(initial.tiles).toBe(18 * 14);
    expect(initial.names).toContain('Trinity');
    await expect(page.locator('body > canvas')).toBeVisible();

    // Only this connection has a monster that dies as soon as it is attacked.
    await openMenu(page);
    await page.locator('.game-menu-pane').getByRole('button',{name:'Chat',exact:true}).click();
    if (await page.locator('.quick-chat-expand').isVisible()) await page.locator('.quick-chat-expand').click(); // Without a controller it opens small.
    await page.locator('.full-chat-input-row input').fill('fixture target loss');
    await page.locator('.full-chat-input-row button').click();
    await page.keyboard.press('Escape');
    await page.locator('.quick-chat.strip').getByRole('button',{name:'Server Log'}).click(); // The messages come there.
    await expect(page.locator('.touch-attack')).toBeHidden(); // The space bar does it with mouse and keyboard.
    // Each message shows for a moment only, and the second takes the place of the first: note them as they come.
    await page.evaluate(() => {
      const seen = window.targetsSeen = new Set();
      new MutationObserver(() => {
        for (const [text] of document.body.textContent.matchAll(/Target \d{10}/g)) seen.add(text);
      }).observe(document.body, {childList:true, subtree:true, characterData:true});
    });
    const targets = () => page.evaluate(() => [...window.targetsSeen]);
    await page.keyboard.press('Space');
    await page.waitForFunction(() => window.jameraWorld.getCreature(0x40000001)?.health === 0);
    await page.waitForTimeout(1500);
    expect(await targets()).toEqual(['Target 1073741825']);
    await page.keyboard.press('Space');
    await expect.poll(targets).toEqual(['Target 1073741825','Target 1073741826']);

    await openMenu(page);
    await page.getByRole('button',{name:'Character',exact:true}).click();
    await page.getByRole('button',{name:'Outfit',exact:true}).click();
    const outfit = page.getByRole('dialog',{name:'Change outfit'});
    const preview = outfit.locator('canvas');
    await expect(preview).toBeVisible();
    expect(await preview.evaluate(canvas => Array.from(canvas.getContext('2d').getImageData(0, 0, 1, 1).data)))
      .toEqual([200, 125, 50, 255]);
    await outfit.getByRole('option', {name:'Hunter'}).click();
    await expect(outfit.getByRole('option', {name:'Hunter'})).toHaveAttribute('aria-selected', 'true');
    await expect(preview).toBeHidden(); // The fixture has a picture for the Citizen only.
    await outfit.getByRole('option', {name:'Citizen'}).click();
    await expect(preview).toBeVisible();
    await outfit.getByRole('button', {name:'Head',exact:true}).click();
    await outfit.getByLabel('Colour 42', {exact:true}).click();
    const apply = outfit.getByRole('button', { name: 'OK' });
    // Hold across movement polls so a key that escapes the dialog would walk.
    await apply.focus();
    await apply.press('ArrowDown', { delay: 250 });
    expect(await page.evaluate(() => {
      const world = window.jameraWorld;
      return [world.playerX, world.playerY, world.playerZ];
    })).toEqual(initial.position);
    await apply.click();
    await page.waitForFunction(() => {
      const w = window.jameraWorld;
      return w.getCreature(w.playerCreatureId).outfit.head === 41;
    });

    await page.keyboard.press('Control+ArrowLeft');
    await page.waitForFunction(() => {
      const world = window.jameraWorld;
      return world.getCreature(world.playerCreatureId).direction === 3;
    });
    await page.keyboard.press('Shift+KeyS');
    await page.waitForFunction(() => {
      const world = window.jameraWorld;
      return world.getCreature(world.playerCreatureId).direction === 2;
    });
    expect(await page.evaluate(() => [window.jameraWorld.playerX,window.jameraWorld.playerY])).toEqual([100,100]);

    await page.keyboard.down('ArrowRight');
    try {
      await page.waitForFunction(() => window.jameraWorld.playerX > 100);
    } finally {
      await page.keyboard.up('ArrowRight');
    }

    const text = 'hello mock world';
    await page.keyboard.press('F10');
    await expect(page.getByRole('dialog',{name:'Keyboard controls'})).toBeVisible();
    await expect(page.getByRole('dialog',{name:'Keyboard controls'})).toContainText('Turn in place');
    await page.keyboard.press('Escape');
    // Capture the cast echo and its bubble as they arrive: the bubble is short-lived and
    // can expire before a poll sees it when the host is under load.
    await page.evaluate(() => {
      window.__castEcho = { messages: [], bubbles: [] };
      window.jameraChat.manager.subscribe((msg) => {
        window.__castEcho.messages.push(msg.text);
        for (const b of window.jameraChat.manager.speechBubbles) window.__castEcho.bubbles.push(b.text);
      });
    });
    await page.keyboard.press('1');
    await page.waitForFunction(() => window.__castEcho.messages.includes('exura'));
    expect(await page.evaluate(() => window.__castEcho.bubbles.some(t => t.split('\n').includes('exura')))).toBe(true);
    await page.keyboard.press('Enter');
    const chat = page.getByRole('region', { name: 'Quick chat' });
    await expect(chat.getByRole('textbox',{name:'Chat message'})).toBeFocused();
    await page.keyboard.type(text);
    await chat.getByRole('button', { name: 'Send message' }).click();
    await expect(chat.getByText(text, { exact: true })).toBeVisible();
    await page.waitForFunction((expected) =>
      window.jameraChat.manager.speechBubbles.some((bubble) => bubble.senderName === 'Trinity' && bubble.text.split('\n').includes(expected)), text);

    await page.screenshot({ path: process.env.E2E_SHOT ?? testInfo.outputPath('world.png') });
    expect(errors).toEqual([]);
  } catch (error) {
    console.error(consoleLog.slice(-30).join('\n'), errors);
    throw error;
  }
});

for (const [entry, damaged, expectedLabel] of [
  ['map.html', 'custom.dat', 'Asset loading failed'],
  ['play.html', 'custom.dat', 'Asset loading failed'],
  ['play.html', 'custom.spr', 'Sprite atlas build failed'],
]) {
  test(entry + ' identifies a truncated ' + damaged, async ({ page }) => {
    await page.route('**/assets/760/*', async route => {
      const name = new URL(route.request().url()).pathname.split('/').pop();
      if (name === 'manifest.json') return route.fulfill({ json: { files: {
        dat: damaged.endsWith('.dat') ? damaged : 'Tibia.dat', spr: damaged.endsWith('.spr') ? damaged : 'Tibia.spr', otb: 'items.otb', otbm: 'world.otbm',
      } } });
      await route.fulfill({ body: name === damaged ? Buffer.alloc(1) : mockAssets[name] ?? Buffer.alloc(4) });
    });
    await page.goto('/' + entry + '?autologin=0&telemetry=0&proxy=ws://127.0.0.1:18090');
    if (entry === 'play.html') {
      await page.getByLabel('Account number',{exact:true}).fill('1');
      await page.getByLabel('Password').fill('1');
      await page.getByRole('button', { name: 'Log in' }).click();
      await page.getByRole('button', { name: /Trinity/ }).click();
    }
    const message = page.getByText(/custom\.(?:dat|spr).*Truncated input/i);
    await expect(message).toBeVisible();
    await expect(message).toContainText(damaged);
    if (expectedLabel) {
      const [download] = await Promise.all([
        page.waitForEvent('download'),
        page.getByRole('link', { name: 'Save diagnostics' }).click(),
      ]);
      const text = await readFile(await download.path(), 'utf8');
      const entries = JSON.parse(text);
      expect(entries.length).toBeGreaterThan(0);
      for (const event of entries) {
        expect(event).toEqual({ level: 'error', message: expectedLabel, time: expect.any(String) });
      }
      expect(text).not.toContain(damaged);
      expect(text).not.toMatch(/truncated input/i);
    }
  });
}

for (const [label, failures, expectLogin] of [['one dropped module request', 1, true], ['a persistent module outage', Infinity, false]]) {
  test('startup recovers from ' + label + ' by reloading at most once', async ({ page }) => {
    let failed = 0;
    let documents = 0;
    page.on('request', request => { if (request.isNavigationRequest() && request.url().includes('/play.html')) documents++; });
    await page.route('**/src/lib/render/region.ts*', route => failed++ < failures ? route.abort('connectionreset') : route.continue());
    await page.goto('/play.html?autologin=0&telemetry=0&proxy=ws://127.0.0.1:18090');
    const account = page.getByLabel('Account number',{exact:true});
    if (expectLogin) await expect(account).toBeVisible();
    else await expect.poll(() => documents, { message: 'one reload, then give up' }).toBe(2);
    // Give a would-be reload loop time to show itself.
    await page.waitForTimeout(1500);
    expect(documents).toBe(2);
    expect(await account.isVisible()).toBe(expectLogin);
  });
}

test('tile and creature occlusion in the rendered mock world', async ({ page }, testInfo) => {
  await page.setViewportSize({width:1280,height:900}); // High enough to see four squares below the character.
  for (const [filename, body] of Object.entries(mockAssets)) {
    await page.route('**/assets/760/' + filename, route => route.fulfill({ body }));
  }
  await page.goto('/play.html?autologin=0&metrics=1&telemetry=0&proxy=ws://127.0.0.1:18090');
  await page.getByLabel('Account number',{exact:true}).fill('1');
  await page.getByLabel('Password').fill('1');
  await page.getByRole('button', { name: 'Log in' }).click();
  await page.getByRole('button', { name: /Trinity/ }).click();
  await page.waitForFunction(() => window.jameraPixi?.stage.children[0]?.children.length);
  const metrics = page.getByText(/^fps \d+\nstep/);
  await expect(metrics).toContainText(/repaint \d+ms/);
  // metrics=1 arms the latency probe; the real proxy answers it on the game socket.
  await expect(metrics).toContainText(/ping ~\d+.* ms · busy \d+.* ms\s+to proxy \d+.* ms · proxy to server ~\d+/);
  console.log('Occlusion fixture metrics:', await metrics.textContent());
  expect(await page.evaluate(() => [0x40000001, 0x40000002].map(id => {
    const creature = window.jameraWorld.getCreature(id);
    return [creature.name, creature.x, creature.y];
  }))).toEqual([['Rat', 100, 102], ['Wolf', 100, 104]]);
  const locations = await page.evaluate(() => {
    const root = window.jameraPixi.stage.children[0];
    return [[100, 102], [100, 104], [103, 98]].map(([x, y]) => {
      const point = root.toGlobal({ x: x * 32 + 16, y: y * 32 + 22 });
      return [Math.round(point.x), Math.round(point.y)];
    });
  });
  await page.addStyleTag({content:'.game-metrics{visibility:hidden}'}); // It lies over the east of the map.
  const colours = await samplePixels(page, testInfo, 'stationary.png', locations);
  // World lighting can darken flat colours by a few RGB levels.
  const expected = [[180, 40, 60], [30, 100, 210], [160, 65, 160]];
  colours.forEach((rgb, i) => rgb.forEach((channel, j) => {
    expect(Math.abs(channel - expected[i][j])).toBeLessThanOrEqual(6);
  }));

  // Capture a real walking frame. At this point the outfit overlaps the east
  // tile, while the center of the character still lies on the west tile.
  await page.evaluate(() => {
    const app = window.jameraPixi;
    const root = app.stage.children[0];
    const start = root.x;
    const capture = () => {
      const east = start - root.x;
      // Slow CI frames can miss this interval on the first tile.
      const progress = east % 32;
      if (progress < 3 || progress >= 16) return;
      app.ticker.remove(capture);
      app.ticker.stop();
      const eastColumn = 101 + Math.floor(east / 32);
      const point = root.toGlobal({ x: eastColumn * 32 + 1, y: 100 * 32 + 22 });
      window.walkPixel = [Math.round(point.x), Math.round(point.y)];
    };
    app.ticker.add(capture, undefined, -100);
  });
  await page.keyboard.down('ArrowRight');
  try {
    await page.waitForFunction(() => window.walkPixel);
  } finally {
    await page.keyboard.up('ArrowRight');
  }
  const [outfit] = await samplePixels(page, testInfo, 'east-step.png', [await page.evaluate(() => window.walkPixel)]);
  [200, 125, 50].forEach((channel, i) => expect(Math.abs(outfit[i] - channel)).toBeLessThanOrEqual(6));
});

for (const edit of ['tile edit', 'tile and roof edit']) {
  test('an idle ' + edit + ' reaches the canvas after the repaint throttle', async ({page}) => {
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
    // Read the existing Pixi scene before the browser discards its WebGL
    // drawing buffer. Rendering the stage does not run the world update.
    const tilePixel = () => page.evaluate(() => {
      const app = window.jameraPixi;
      const point = app.stage.children[0].toGlobal({x:98*32+16, y:100*32+16});
      app.render();
      const gl = app.renderer.gl;
      const x = Math.floor(point.x * gl.drawingBufferWidth / app.screen.width);
      const y = gl.drawingBufferHeight - 1 - Math.floor(point.y * gl.drawingBufferHeight / app.screen.height);
      const rgba = new Uint8Array(4);
      gl.readPixels(x, y, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, rgba);
      return Array.from(rgba);
    });
    await page.evaluate(async () => {
      const { setMetricsSink } = await import('/src/lib/jamera/metrics.ts');
      window.editedTilePainted = false;
      setMetricsSink({ report(name) {
        if (name === 'repaint' && window.jameraWorld.getTile(98,100,7)?.items[0]?.id === 105) {
          window.editedTilePainted = true;
        }
      }});
    });
    const grass = await tilePixel();
    expect(grass[1]).toBeGreaterThan(grass[0]);
    await openMenu(page);
    await page.locator('.game-menu-pane').getByRole('button', {name:'Chat',exact:true}).click();
    if (await page.locator('.quick-chat-expand').isVisible()) await page.locator('.quick-chat-expand').click(); // Without a controller it opens small.
    await page.locator('.full-chat-input-row input').fill('fixture idle ' + edit);
    await page.locator('.full-chat-input-row button').click();
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => window.jameraWorld.getTile(98,100,7)?.items[0]?.id === 105);
    // The fixture's new ground is purple. Reading the actual pixels catches a
    // world revision that reached the parser but never reached the tile layer.
    await page.waitForFunction(() => window.editedTilePainted, null, {timeout:5000});
    const [r,g,b] = await tilePixel();
    expect(Math.max(Math.abs(r-160), Math.abs(g-65), Math.abs(b-160))).toBeLessThanOrEqual(6);
  });
}

async function samplePixels(page, testInfo, name, locations) {
  const png = await page.locator('body > canvas').screenshot({ path: testInfo.outputPath(name) });
  return page.evaluate(async ({ png, locations }) => {
    const image = new Image();
    image.src = 'data:image/png;base64,' + png;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = image.width;
    canvas.height = image.height;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(image, 0, 0);
    return locations.map(([x, y]) => [...ctx.getImageData(x, y, 1, 1).data].slice(0, 3));
  }, { png: png.toString('base64'), locations });
}

test('offline night lighting samples the active underground floor', async ({ page }) => {
  // Hold the map response until the TileSource observer is installed.
  let release;
  const observed = new Promise(resolve => { release = resolve; });
  for (const [name, body] of Object.entries(mockAssets)) {
    await page.route('**/assets/760/' + name, route => route.fulfill({ body }));
  }
  await page.route('**/assets/760/world.otbm', async route => {
    await observed;
    await route.fulfill({ body: Buffer.from(spawnMap(['Rookgaard'], [8], 8)) });
  });
  await page.goto('/map.html', { waitUntil: 'domcontentloaded' });
  try {
    await page.evaluate(async () => {
      const { TileMap } = await import('/src/lib/tileMap.ts');
      const read = TileMap.prototype.tilesInRegion;
      window.floorReads = [];
      TileMap.prototype.tilesInRegion = function (x1, y1, x2, y2, z) {
        window.floorReads.push({ width: x2 - x1 + 1, z });
        return read.call(this, x1, y1, x2, y2, z);
      };
    });
  } finally {
    release();
  }
  // Lighting gathers a wider rectangle than terrain to include nearby torches.
  await expect.poll(() => page.evaluate(() => new Set(window.floorReads.map(r => r.width)).size)).toBeGreaterThan(1);
  expect(await page.evaluate(() => [...new Set(window.floorReads.map(r => r.z))])).toEqual([8]);
});

test('the old address leads to the game and keeps what stands behind it', async ({ page }) => {
  await page.goto('/jamera.html?autologin=0&telemetry=0#here');
  await expect(page).toHaveURL(/\/play\.html\?autologin=0&telemetry=0#here$/);
  await expect(page.locator('.login-panel')).toBeVisible();
});
