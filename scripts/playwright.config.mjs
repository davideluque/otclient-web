import { lettersRead } from './letters-read.mjs';
import { readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineConfig } from '@playwright/test';
import { mockRsaKey } from './mock-rsa-key.mjs';

const root = resolve(import.meta.dirname, '..');
const baseURL = 'http://127.0.0.1:15180';
const mockPorts = { OT_LOGIN_PORT: '17171', OT_GAME_PORT: '17172' };
// The 8.60 mock and its own proxy (ws://127.0.0.1:28090), for e2e-login-860.mjs.
const mock860Ports = { OT_LOGIN_PORT: '27171', OT_GAME_PORT: '27172' };
// Per-run RSA key: the 8.60 mock reads the private half, Vite gets the modulus.
const rsaKey = mockRsaKey();
const walkthroughTag = /@controller-walkthrough/;
// How Chromium draws without a graphics card. Its own SwiftShader works everywhere. CI sets E2E_DRAW=mesa: Mesa draws
// the same frame with a seventh of the processor time, and drawing was four fifths of it (scripts/README.md).
const mesa = process.env.E2E_DRAW === 'mesa';
if (mesa) {
  const drivers = '/usr/share/vulkan/icd.d', name = readdirSync(drivers).find(file => file.startsWith('lvp_icd'));
  if (!name) throw Error('E2E_DRAW=mesa needs the package mesa-vulkan-drivers');
  process.env.VK_ICD_FILENAMES = resolve(drivers, name);
}
const drawing = mesa ? ['--use-gl=angle','--use-angle=vulkan','--enable-features=Vulkan','--ignore-gpu-blocklist']
  : ['--use-angle=swiftshader','--enable-unsafe-swiftshader'];

export default defineConfig({
  testDir: '.',
  // A whole scenario. CI draws 1920x1080 in software, several tests at once, and took over a minute
  // for scenarios that need 30 seconds alone (#600). Each single check keeps its own 5 seconds.
  timeout: process.env.CI || process.env.E2E_BROWSER ? 180_000 : 60_000,
  // Another engine than Chromium has no fast software drawing: a frame can take a second.
  ...(process.env.E2E_BROWSER ? { expect: { timeout: 30_000 } } : {}),
  testMatch: process.env.TV_SMOKE === '1' ? 'e2e-controller.mjs' : 'e2e-*.mjs',
  projects: process.env.TV_SMOKE === '1' ? undefined : [
    {
      name: 'browser',
      grepInvert: walkthroughTag,
      // Playwright runs a teardown project even when an earlier scenario fails.
      // Full CI gives the software renderer to each long walkthrough in turn.
      teardown: process.env.E2E_FULL_BROWSER_GATE === '1' ? 'controller walkthroughs' : undefined,
    },
    {name: 'controller walkthroughs', grep: walkthroughTag, workers: 1},
  ],
  outputDir: '../test-results',
  use: {
    baseURL,
    storageState: { cookies: [], origins: [{ origin: baseURL, localStorage: [lettersRead, { name: 'otclient.chat.upright', value: 'open' }] }] },
    viewport: { width: 1100, height: 700 },
    screenshot: 'only-on-failure',
    // E2E_BROWSER=webkit runs the same tests in Safari's engine.
    browserName: process.env.E2E_BROWSER,
    launchOptions: {
      executablePath: process.env.PW_CHROME,
      args: process.env.E2E_BROWSER ? [] : drawing,
    },
  },
  webServer: [
    {
      command: 'npm exec -- tsx proxy/mockOtServer.ts',
      cwd: root,
      env: { ...mockPorts, MOCK_OCCLUSION_FIXTURE: '1', MOCK_PACING_FIXTURE: '1', TV_LAYOUT_FIXTURES: process.env.TV_SMOKE === '1' ? '1' : '0' },
      port: 17172,
    },
    {
      command: 'npm exec -- tsx proxy/mockOtServer.ts',
      cwd: root,
      env: { ...mock860Ports, MOCK_PROTOCOL: '860', MOCK_RSA_KEY_FILE: rsaKey.file },
      port: 27172,
    },
    {
      command: 'npm run proxy',
      cwd: root,
      env: { ...mock860Ports, WS_ALLOWED_ORIGINS: 'http://127.0.0.1:15180', OT_HOST: '127.0.0.1', WS_HOST: '127.0.0.1', WS_PORT: '28090',
        TELEMETRY_FILE: resolve(root, 'test-results/telemetry-860.jsonl') },
      port: 28090,
    },
    {
      command: 'npm run proxy',
      cwd: root,
      env: { ...mockPorts, TV_DIAGNOSTICS: '1', WS_ALLOWED_ORIGINS: 'http://127.0.0.1:15180',
        TV_REPORT_DIR: resolve(root, 'test-results/tv-diagnostics'), OT_HOST: '127.0.0.1', WS_HOST: '127.0.0.1', WS_PORT: '18090',
        PLAYTEST_FILE: resolve(root, 'test-results/playtest/results.jsonl') },
      port: 18090,
    },
    {
      command: process.env.TV_SMOKE === '1'
        ? 'npm exec -- vite preview --config vite.tv.config.ts --host 127.0.0.1 --port 15180 --strictPort'
        : 'npm run dev -- --host 127.0.0.1 --port 15180 --strictPort',
      cwd: root,
      // Pages without ?proxy= choose between these two (e2e-server-switch.mjs).
      env: { VITE_RSA_MODULUS: rsaKey.modulus, VITE_LIVE_SERVER: 'ws://127.0.0.1:18090', VITE_LOCAL_SERVER: 'ws://127.0.0.1:28090' },
      url: 'http://127.0.0.1:15180/play.html',
    },
  ],
});
