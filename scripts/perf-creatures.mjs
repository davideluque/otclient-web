import { readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { expect, test } from '@playwright/test';
import { TraceMap, originalPositionFor } from '@jridgewell/trace-mapping';
import { stressAssets } from './mock-assets.mjs';
// Main-thread cost of the creature layer in the TV stress scene (30 creatures
// stepping every 400 ms). Run from the repository root:
//   npm run tv:build && TV_SMOKE=1 TV_STRESS=1 PERF_SPEC=perf-creatures.mjs \
//     npx playwright test --config scripts/perf.config.mjs --workers=1
// RATE sets the CDP CPU slowdown (default 4). OUT names the JSON result.
const RATE = Number(process.env.RATE || 4);
const SECONDS = Number(process.env.SECONDS || 8);
const root = new URL('..', import.meta.url).pathname;

test('creature layer cost', async ({ page }) => {
  test.setTimeout(180000);
  await page.setViewportSize({ width: 1280, height: 720 });
  for (const [name, body] of Object.entries(stressAssets)) {
    await page.route('**/assets/760/' + name, r => r.fulfill({ contentType: 'application/octet-stream', body }));
  }
  await page.goto('/jamera.html?autologin=0&telemetry=0&tv=1&proxy=ws://127.0.0.1:18090');
  await page.getByLabel('Account number',{exact:true}).fill('1');
  await page.getByRole('textbox', { name: 'Password' }).fill('1');
  await page.getByRole('button', { name: 'Log in' }).click();
  await page.getByRole('button', { name: /Trinity/ }).click();
  await page.locator('body > canvas').waitFor();
  await page.waitForTimeout(3000);
  const session = await page.context().newCDPSession(page);
  await session.send('Emulation.setCPUThrottlingRate', { rate: RATE });
  await session.send('Performance.enable');
  const metrics = async () => Object.fromEntries((await session.send('Performance.getMetrics')).metrics.map(m => [m.name, m.value]));
  await page.waitForTimeout(1000);
  await session.send('Profiler.enable');
  await session.send('Profiler.setSamplingInterval', { interval: 500 });
  await session.send('Profiler.start');
  const before = await metrics();
  const frames = await page.evaluate(async (seconds) => {
    const start = performance.now();
    let count = 0;
    await new Promise(resolve => {
      const tick = () => { count++; if (performance.now() - start >= seconds * 1000) resolve(); else requestAnimationFrame(tick); };
      requestAnimationFrame(tick);
    });
    return count * 1000 / (performance.now() - start);
  }, SECONDS);
  const after = await metrics();
  const { profile } = await session.send('Profiler.stop');
  const perSecond = name => +((after[name] - before[name]) * 1000 / SECONDS).toFixed(1);

  // Inclusive ms under the outermost frame from each source file.
  const maps = new Map();
  const sourceOf = (f) => {
    if (!f.url.includes('/assets/')) return '';
    const file = join(root, 'dist-tv/assets', basename(f.url) + '.map');
    try {
      if (!maps.has(file)) maps.set(file, new TraceMap(JSON.parse(readFileSync(file, 'utf8'))));
    } catch { return ''; }
    return originalPositionFor(maps.get(file), { line: f.lineNumber + 1, column: f.columnNumber }).source || '';
  };
  const byId = new Map(profile.nodes.map(n => [n.id, n]));
  const sampleMs = new Map();
  const deltas = profile.timeDeltas;
  profile.samples.forEach((id, i) => sampleMs.set(id, (sampleMs.get(id) || 0) + (deltas[i + 1] ?? 0) / 1000));
  const inclusive = new Map();
  const walk = (node, inside) => {
    const src = sourceOf(node.callFrame);
    const key = ['render/creatures.ts', 'jamera/renderer.ts', 'pixi.js/lib'].find(k => src.includes(k));
    const entered = new Set(inside);
    let own = sampleMs.get(node.id) || 0;
    for (const childId of node.children || []) own += walk(byId.get(childId), key ? new Set([...entered, key]) : entered);
    if (key && !inside.has(key)) inclusive.set(key, (inclusive.get(key) || 0) + own);
    return own;
  };
  walk(profile.nodes[0], new Set());
  const result = {
    label: process.env.LABEL || 'run', rate: RATE, seconds: SECONDS, fps: +frames.toFixed(1),
    taskMsPerSecond: perSecond('TaskDuration'), scriptMsPerSecond: perSecond('ScriptDuration'),
    layoutMsPerSecond: perSecond('LayoutDuration'),
    inclusiveMsPerSecond: Object.fromEntries([...inclusive].map(([k, v]) => [k, +(v / SECONDS).toFixed(1)])),
  };
  console.log(JSON.stringify(result));
  writeFileSync(process.env.OUT || 'perf-creatures.json', JSON.stringify(result, null, 1));
  expect(frames).toBeGreaterThan(0);
});
