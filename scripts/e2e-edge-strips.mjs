import { expect, test } from '@playwright/test';
import { fakeController } from './controller-flow.mjs';
import { mockAssets } from './mock-assets.mjs';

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
  { name: 'TV 1280×720', width: 1280, height: 720, query: '&tv=1' },
  { name: 'desktop 1280×720', width: 1280, height: 720, query: '' },
];
const LATENCIES = [150, 300];
const KEYS = ['ArrowLeft', 'Numpad7', 'ArrowUp', 'Numpad9', 'ArrowRight', 'Numpad3', 'ArrowDown', 'Numpad1'];

for (const screen of SCREENS) {
  for (const latency of LATENCIES) {
    test(`${screen.name}, ${latency} ms: no unsent or unpainted tile on screen while walking`, async ({ page }) => {
      test.setTimeout(120_000);
      await page.setViewportSize({ width: screen.width, height: screen.height });
      if (screen.query) await page.addInitScript(fakeController);
      await page.addInitScript(delayServer, latency);
      for (const [name, body] of Object.entries(mockAssets)) {
        await page.route('**/assets/760/' + name, (route) => route.fulfill({ body }));
      }
      await page.goto(`/jamera.html?autologin=0&telemetry=0&proxy=ws://127.0.0.1:18090${screen.query}`);
      await page.getByLabel('Account number',{exact:true}).fill('1');
      await page.getByLabel('Password', { exact: true }).fill('1');
      await page.getByRole('button', { name: 'Log in' }).click();
      await page.getByRole('button', { name: /Trinity/ }).click();
      await page.waitForFunction(() => window.jameraWorld?.tileRevision > 0 && window.jameraPixi?.stage.children[0]?.children.length);

      await page.evaluate(async () => {
        const { liveViewCells } = await import('/src/lib/jamera/renderer.ts');
        const app = window.jameraPixi;
        const world = window.jameraWorld;
        window.edgeFrames = { frames: 0, key: '', bad: {} };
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
          window.edgeFrames.frames++;
          for (let y = y1; y <= y2; y++) {
            for (let x = x1; x <= x2; x++) {
              const cell = cells.get(`${x - world.playerX},${y - world.playerY}`);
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
      const result = await page.evaluate(() => ({
        frames: window.edgeFrames.frames,
        bad: Object.entries(window.edgeFrames.bad).map(([at, { frames, example }]) => `${at}: ${frames.size} frames, e.g. ${example}`),
      }));
      expect(result.frames).toBeGreaterThan(100);
      expect(result.bad).toEqual([]);
    });
  }
}
