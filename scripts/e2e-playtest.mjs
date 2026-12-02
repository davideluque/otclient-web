import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { expect, test } from '@playwright/test';
import { mockAssets } from './mock-assets.mjs';
import { parseLines, summarize } from './playtest-report.mjs';

// Matches the proxy webServer's PLAYTEST_FILE in playwright.config.mjs.
const resultsFile = resolve(import.meta.dirname, '../test-results/playtest/results.jsonl');

async function resultsSince(from) {
  try {
    return parseLines(await readFile(resultsFile, 'utf8')).filter((e) => e.received >= from);
  } catch {
    return [];
  }
}

test('playtest mode lists the checks, keeps /pt local and saves verdicts and taps on the host', async ({ page }) => {
  const started = Date.now();
  await page.clock.install();
  const sent = [];
  let eastReplies = 0;
  await page.routeWebSocket('**/game', (socket) => {
    const server = socket.connectToServer();
    server.onMessage((message) => {
      if (Buffer.isBuffer(message) && message[2] === 0x66) eastReplies++;
      socket.send(message);
    });
    socket.onMessage((message) => {
      sent.push(Buffer.isBuffer(message) ? message : Buffer.from(String(message)));
      server.send(message);
    });
  });
  for (const [name, body] of Object.entries(mockAssets)) {
    await page.route('**/assets/760/' + name, (route) => route.fulfill({ body }));
  }
  await page.goto('/jamera.html?autologin=0&telemetry=0&playtest=1&proxy=ws://127.0.0.1:18090');
  // Defer periodic game work during the measured tap. Browser time and the
  // real socket keep running while both keyboard events reach the game.
  await page.evaluate(() => {
    const schedule = window.setInterval.bind(window);
    window.setInterval = (callback, delay, ...args) => {
      if (typeof callback !== 'function') return schedule(callback, delay, ...args);
      return schedule(() => { if (!window.delayPlaytestPolls) callback.apply(window, args); }, delay);
    };
  });
  await page.getByLabel('Account number').fill('1');
  await page.getByLabel('Password', { exact: true }).fill('1');
  await page.getByRole('button', { name: 'Log in' }).click();
  const character = page.getByRole('button', {name:/Trinity/});
  await character.click({trial:true});
  const reminder = page.locator('.game-message-overlay .message').filter({hasText:'Playtest mode: open the Playtest tab'});
  // Observe the actual visible reminder during admission. World rendering may finish after it expires.
  await Promise.all([
    expect(reminder).toBeVisible(),
    character.click(),
  ]);
  await page.clock.fastForward(5000);
  expect(await reminder.count()).toBe(0);
  await page.waitForFunction(() => window.jameraPixi?.stage.children[0]?.children.length);

  await page.locator('.game-menu-btn').click();
  await page.locator('.game-menu-pane').getByRole('button', { name: 'Chat', exact: true }).click();
  // Default stays selected (#536); the checklist lives in its own tab.
  await expect(page.locator('.full-chat-tabs button.active')).toHaveText('Default');
  await page.locator('.full-chat-tabs').getByRole('button', { name: 'Playtest' }).click();
  await expect(page.locator('.full-chat-messages')).toContainText('[tap] Stand still. Tap a direction once');
  await expect(page.locator('.full-chat-messages')).toContainText('When done type: /pt tap ok');

  await page.locator('.full-chat-input-row input').fill('/pt tap ok');
  await page.locator('.full-chat-input-row button').click();
  await expect(page.locator('.full-chat-messages')).toContainText('Saved: tap ok');
  await page.locator('.full-chat-close').click();

  // One short arrow-key tap from rest.
  const tap = await page.evaluateHandle(() => {
    window.delayPlaytestPolls = true;
    const trace = { x: window.jameraWorld.playerX, focus: document.activeElement?.tagName, keys: [] };
    for (const type of ['keydown', 'keyup']) {
      window.addEventListener(type, e => {
        trace.keys.push({ type, code: e.code, target: e.target.tagName, prevented: e.defaultPrevented });
      }, { once: true });
    }
    return trace;
  });
  await page.keyboard.down('ArrowRight');
  await page.waitForTimeout(100);
  await page.keyboard.up('ArrowRight');
  await page.evaluate(() => { window.delayPlaytestPolls = false; });
  const { x, focus, keys } = await tap.jsonValue();
  await expect.poll(async () => ({
    x: await page.evaluate(() => window.jameraWorld.playerX),
    eastRequests: sent.filter(m => m.length === 3 && m[2] === 0x66).length,
    eastReplies,
  }), { message: `Post-verdict tap from ${focus} with ${JSON.stringify(keys)}` })
    .toEqual({ x: x + 1, eastRequests: 1, eastReplies: 1 });

  // The verdict flushes immediately; the tap after its settle window and the next batch.
  await expect.poll(async () => (await resultsSince(started)).filter((e) => e.kind === 'verdict').map((e) => [e.check, e.data.ok]),
    { timeout: 10_000 }).toEqual([['tap', true]]);
  await expect.poll(async () => (await resultsSince(started)).filter((e) => e.kind === 'tap').map((e) => e.data),
    { timeout: 15_000 }).toEqual([expect.objectContaining({ dir: 'e', source: 'key', sends: 1, steps: 1 })]);

  const events = await resultsSince(started);
  expect(events.some((e) => e.check === 'session' && e.kind === 'start')).toBe(true);
  for (const e of events) expect(Object.keys(e)).toEqual(['received', 'session', 't', 'check', 'kind', 'data']);
  // Nothing typed after /pt ever reached the game server.
  expect(sent.length).toBeGreaterThan(0);
  expect(sent.some((m) => m.includes('/pt') || m.includes('tap ok'))).toBe(false);
  console.log(summarize(events));
});
