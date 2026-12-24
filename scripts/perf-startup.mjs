import { readFileSync, writeFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
// Startup timeline for the TV build on the mock server with the real 7.6 data files.
// Needs Tibia.dat, Tibia.spr and items.otb in public/assets/760 (gitignored), then:
//   npm run tv:build && TV_SMOKE=1 npx playwright test --config scripts/perf.config.mjs --workers=1
// RATE sets the CDP CPU slowdown (default 6). NET=1 fetches the data through the
// preview server at 50 Mbit/s instead of fulfilling it in the test. OUT names the
// JSON result; CPU profiles are written next to it.
const real = new URL('../public/assets/760/', import.meta.url).pathname;
const RATE = Number(process.env.RATE || 6);
const LABEL = process.env.LABEL || 'run';
test('startup timeline', async ({ page }) => {
  const client = await page.context().newCDPSession(page);
  await client.send('Emulation.setCPUThrottlingRate', { rate: RATE });
  const bodies = {};
  if (process.env.NET) await client.send('Network.emulateNetworkConditions', { offline: false, latency: 5, downloadThroughput: 50e6 / 8, uploadThroughput: 20e6 / 8 });
  if (!process.env.NET) for (const n of ['Tibia.dat','Tibia.spr','items.otb']) {
    bodies[n] = readFileSync(real + n);
    await page.route('**/assets/760/' + n, r => r.fulfill({ contentType: 'application/octet-stream', body: bodies[n] }));
  }
  await page.addInitScript(() => {
    window.__lt = [];
    try { new PerformanceObserver(l => { for (const e of l.getEntries()) window.__lt.push([Math.round(e.startTime), Math.round(e.duration)]); }).observe({ entryTypes: ['longtask'] }); } catch {}
    window.addEventListener('tv-world-ready', () => { window.__worldReady = performance.now(); });
  });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await client.send('Profiler.enable');
  await client.send('Profiler.setSamplingInterval', { interval: 1000 });
  await client.send('Profiler.start');
  await page.goto('/jamera.html?autologin=0&telemetry=0&tv=1&proxy=ws://127.0.0.1:18090');
  await page.getByLabel('Account number',{exact:true}).waitFor({ state: 'visible', timeout: 120000 });
  const loginVisible = await page.evaluate(() => performance.now());
  // Let background asset work settle, then probe input responsiveness.
  const probe = await page.evaluate(async () => {
    const lags = []; const until = performance.now() + 8000 * 1;
    while (performance.now() < until) { const t = performance.now(); await new Promise(r => setTimeout(r, 0)); lags.push(performance.now() - t); }
    return Math.round(Math.max(...lags));
  });
  writeFileSync((process.env.OUT || 'perf') + '.pre.cpuprofile', JSON.stringify((await client.send('Profiler.stop')).profile));
  await client.send('Profiler.start');
  const nav = await page.evaluate(() => { const n = performance.getEntriesByType('navigation')[0]; return { dcl: Math.round(n.domContentLoadedEventEnd), load: Math.round(n.loadEventEnd) }; });
  const ltBeforeLogin = await page.evaluate(() => window.__lt.slice());
  const clickAt = await page.evaluate(() => performance.now());
  await page.getByLabel('Account number',{exact:true}).fill('1');
  await page.getByRole('textbox', { name: 'Password' }).fill('1');
  await page.getByRole('button', { name: 'Log in' }).click();
  await page.getByRole('button', { name: /Trinity/ }).waitFor();
  const characterClick = await page.evaluate(() => performance.now());
  await page.getByRole('button', { name: /Trinity/ }).click();
  await page.waitForFunction(() => window.__worldReady, null, { timeout: 180000 });
  const after = await page.evaluate(async () => {
    const ready = window.__worldReady;
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
    return { ready: Math.round(ready), frame: Math.round(performance.now()), lt: window.__lt.slice() };
  });
  writeFileSync((process.env.OUT || 'perf') + '.post.cpuprofile', JSON.stringify((await client.send('Profiler.stop')).profile));
  const resources = await page.evaluate(() => performance.getEntriesByType('resource').filter(e => /assets\/760\/(Tibia|items)/.test(e.name)).map(e => ({ name: e.name.split('/').pop(), start: Math.round(e.startTime), end: Math.round(e.responseEnd), transfer: e.transferSize })));
  const result = { resources, label: LABEL, rate: RATE, nav, loginVisible: Math.round(loginVisible), maxLoopLagOnLoginScreen: probe,
    longTasksBeforeLogin: ltBeforeLogin, loginClick: Math.round(clickAt), characterClick: Math.round(characterClick),
    worldReady: after.ready, secondFrame: after.frame,
    longTasksAfterLogin: after.lt.filter(([s]) => s >= clickAt), errors };
  console.log(JSON.stringify(result));
  writeFileSync(process.env.OUT || 'perf-result.json', JSON.stringify(result, null, 1));
  expect(errors).toEqual([]);
});
