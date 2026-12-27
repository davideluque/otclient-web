import { writeFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { stressAssets } from './mock-assets.mjs';
import { formatLongFrames, summarizeLongFrames } from '../src/lib/frameSpans.ts';
// Long frames (#690) in a scripted TV session on the mock server: night
// light, 30 walking creatures, a running fight, a container opening and a
// walk loop with pauses, under CDP CPU throttling. Prints the count of
// frames ≥ 50 ms, frame percentiles and the playtest long-frame attribution.
// Run from the repository root:
//   npm run tv:build && TV_SMOKE=1 TV_STRESS=1 PERF_SPEC=perf-long-frames.mjs \
//     npx playwright test --config scripts/perf.config.mjs --workers=1
// RATE sets the CPU slowdown (default 4), SECONDS the measured play time
// (default 60), OUT a JSON file for the result.
const RATE = Number(process.env.RATE || 4);
const SECONDS = Number(process.env.SECONDS || 60);

async function say(page, text) {
  await page.locator('.game-menu-btn').click();
  await page.getByRole('button', { name: 'Chat', exact: true }).click();
  if (await page.locator('.quick-chat-expand').isVisible()) await page.locator('.quick-chat-expand').click(); // Without a controller it opens small.
  await page.locator('.full-chat-input-row input').fill(text);
  await page.locator('.full-chat-input-row button').click();
  await page.keyboard.press('Escape');
}

test('long frames in a scripted session', async ({ page }) => {
  test.setTimeout(SECONDS * 1000 + 180000);
  await page.setViewportSize({ width: Number(process.env.W || 1280), height: Number(process.env.H || 720) });
  for (const [name, body] of Object.entries(stressAssets)) {
    await page.route('**/assets/760/' + name, r => r.fulfill({ contentType: 'application/octet-stream', body }));
  }
  const events = [];
  await page.route('**/playtest', async (route) => {
    try { events.push(...JSON.parse(route.request().postData() || '[]')); } catch { /* not a batch */ }
    await route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*' } });
  });
  await page.goto('/jamera.html?autologin=0&telemetry=0&tv=1&metrics=1&playtest=1&proxy=ws://127.0.0.1:18090');
  await page.getByLabel('Account number',{exact:true}).fill('1');
  await page.getByRole('textbox', { name: 'Password' }).fill('1');
  await page.getByRole('button', { name: 'Log in' }).click();
  await page.getByRole('button', { name: /Trinity/ }).click();
  await page.locator('body > canvas').waitFor();
  await page.waitForTimeout(3000);
  await say(page, 'fixture night');
  await say(page, 'fixture combat');
  await page.waitForTimeout(1000);

  const session = await page.context().newCDPSession(page);
  await session.send('Emulation.setCPUThrottlingRate', { rate: RATE });
  // TRACE_OUT=<file> also records a Chrome trace of the measured play.
  const traceChunks = [];
  if (process.env.TRACE_OUT) {
    session.on('Tracing.dataCollected', ({ value }) => traceChunks.push(...value));
    await session.send('Tracing.start', {
      categories: 'devtools.timeline,v8,v8.execute,blink.user_timing,disabled-by-default-devtools.timeline',
      transferMode: 'ReportEvents',
    });
  }
  // Only events recorded from here on count.
  const startAt = Date.now();
  await page.evaluate(() => {
    const w = window;
    w.perfFrames = [];
    // Main-thread tasks ≥ 50 ms: what the TV's long frames are made of
    // (the software GPU here adds frame time the TV does not have).
    w.perfLongTasks = [];
    new PerformanceObserver(list => { for (const e of list.getEntries()) w.perfLongTasks.push(e.duration); })
      .observe({ entryTypes: ['longtask'] });
    let last = performance.now();
    const tick = (now) => { w.perfFrames.push(now - last); last = now; if (!w.perfStop) requestAnimationFrame(tick); };
    requestAnimationFrame((now) => { last = now; requestAnimationFrame(tick); });
  });

  // Walk a rectangle with pauses; open a container part-way.
  const legs = [['ArrowRight', 2400], [null, 1500], ['ArrowDown', 900], ['ArrowLeft', 2400], [null, 1500], ['ArrowUp', 900]];
  const end = Date.now() + SECONDS * 1000;
  let leg = 0;
  let opened = false;
  while (Date.now() < end) {
    const [key, ms] = legs[leg++ % legs.length];
    if (key) await page.keyboard.down(key);
    await page.waitForTimeout(Math.min(ms, Math.max(0, end - Date.now())));
    if (key) await page.keyboard.up(key);
    if (!opened && Date.now() > end - SECONDS * 500) {
      opened = true;
      await say(page, 'fixture container');
    }
  }
  const { frames, longTasks } = await page.evaluate(() => {
    window.perfStop = true;
    return { frames: window.perfFrames, longTasks: window.perfLongTasks };
  });
  if (process.env.TRACE_OUT) {
    const done = new Promise(resolve => session.once('Tracing.tracingComplete', resolve));
    await session.send('Tracing.end');
    await done;
    writeFileSync(process.env.TRACE_OUT, JSON.stringify({ traceEvents: traceChunks }));
  }
  await session.send('Emulation.setCPUThrottlingRate', { rate: 1 });
  // Let the recorder flush its last batch (every 3 s).
  await page.waitForTimeout(3500);

  const sorted = [...frames].sort((a, b) => a - b);
  const pct = p => +sorted[Math.min(sorted.length - 1, Math.ceil(p / 100 * sorted.length) - 1)].toFixed(1);
  const long = events.filter(e => e.kind === 'longframe' && e.t >= startAt).map(e => e.data);
  const attribution = summarizeLongFrames(long);
  const result = {
    label: process.env.LABEL || 'run', rate: RATE, seconds: SECONDS,
    frames: frames.length, fps: +(frames.length / SECONDS).toFixed(1),
    long50: frames.filter(f => f >= 50).length, p50: pct(50), p90: pct(90), p99: pct(99), max: pct(100),
    longTasks: longTasks.length, longTaskMs: Math.round(longTasks.reduce((a, b) => a + b, 0)),
    longTaskMax: Math.round(Math.max(0, ...longTasks)),
    attribution,
  };
  console.log(JSON.stringify({ ...result, attribution: undefined }));
  for (const line of formatLongFrames(attribution)) console.log('  ' + line);
  if (process.env.OUT) writeFileSync(process.env.OUT, JSON.stringify({ ...result, longFrames: long }, null, 1));
  expect(frames.length).toBeGreaterThan(0);
});
