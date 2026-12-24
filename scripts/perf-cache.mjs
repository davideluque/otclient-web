// Relaunches the TV build three times at LAT ms latency and counts bundle requests
// that still reach the server. Run with PERF_SPEC=perf-cache.mjs (see perf-startup.mjs).
import { test } from '@playwright/test';
test('warm relaunch', async ({ page }) => {
  const client = await page.context().newCDPSession(page);
  await client.send('Network.enable');
  await client.send('Network.emulateNetworkConditions', { offline: false, latency: Number(process.env.LAT || 20), downloadThroughput: 50e6 / 8, uploadThroughput: 20e6 / 8 });
  const url = '/jamera.html?autologin=0&telemetry=0&tv=1&proxy=ws://127.0.0.1:18090';
  const out = [];
  for (let i = 0; i < 3; i++) {
    await page.goto(i ? 'about:blank' : url);
    if (i) await page.goto(url);
    await page.getByLabel('Account number',{exact:true}).waitFor({ state: 'visible' });
    const r = await page.evaluate(() => {
      const res = performance.getEntriesByType('resource').filter(e => /\/assets\/[^/]+\.(js|css)$/.test(e.name));
      return { loginVisible: Math.round(performance.now()), bundles: res.length, revalidated: res.filter(e => e.transferSize > 0).length,
        lastBundleEnd: Math.round(Math.max(...res.map(e => e.responseEnd))) };
    });
    out.push(r);
  }
  console.log(process.env.LABEL, JSON.stringify(out));
});
