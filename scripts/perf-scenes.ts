// Measures the TV build in the scenes that matter (#798): busy town, 50
// monsters, a big fight, haste while walking, panels opened in a fight, and
// walking where several floors are drawn, alone and in a fight.
//
//   npm run perf:scenes -- <built site> [<built site to compare>]
//
// Needs OTCLIENT_ASSETS_860 (the converted game files) and PLACES, a JSON file
// outside the repo that names a map and the places in it:
//   { "map": "world.otbm", "town": {"x": 1, "y": 2}, "field": {"x": 3, "y": 4},
//     "floors": { "houses": {"x": 5, "y": 6, "reach": 9}, "cave": {"x": 7, "y": 8, "z": 9} } }
// Add "items": "items.otb" where the map does not use the client's item ids.
// Each of the floors gives two scenes: its name, and its name with "-fight".
// The game server is its own, on 127.0.0.1. Options come from the environment:
//   RATE     how much slower the processor is made (default 4)
//   ROUNDS   how often each site is measured, in turns (default 2)
//   SCENES   some of them, by name, comma separated
//   MS       how long the player walks in a scene (default 10000)
//   ROAM     go through all places again and again for so many seconds, and
//            print the memory after each time instead of the scenes
//   RTT, JITTER, HICCUP   added delay in ms (see proxy/sceneServer.ts)
//   SHOTS    a folder for a screenshot of each scene, taken standing still
//   PROFILE  a folder for one processor profile per scene (*.cpuprofile)
//   OUT      a JSON file for the numbers
import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { writeFileSync } from 'node:fs';
import { connect } from 'node:net';
import { resolve } from 'node:path';
import { chromium, type CDPSession, type Page } from '@playwright/test';
import './perf-key.mjs'; // Before the server reads its key.
import { startSceneServer, type SceneServer } from '../proxy/sceneServer';
import { fakeController } from './controller-flow.mjs';
import { measureInPage, summarize, type FrameSample } from './lib/frameSamples';
import { crowd, readWorld, type Place, type SceneWorld } from './lib/sceneMap';

const root = resolve(import.meta.dirname, '..');
const env = (name: string, fallback: number) => Number(process.env[name] || fallback);
const RATE = env('RATE', 4), ROUNDS = env('ROUNDS', 2);
const PORTS = { login: 37171, game: 37172, proxy: 38090, site: 15380 };
const WALK_MS = env('MS', 10000);
const wait = (ms: number) => new Promise<void>(done => setTimeout(done, ms));

const X = 0, CIRCLE = 1, TOUCHPAD = 17;

type Sample = Record<string, number>;

class Player {
  readonly page: Page;
  readonly cdp: CDPSession;
  readonly server: SceneServer;
  constructor(page: Page, cdp: CDPSession, server: SceneServer) { this.page = page; this.cdp = cdp; this.server = server; }
  stick(x: number, y: number) { return this.page.evaluate(([x, y]) => { const pad = (window as never as { testPad: { axes: number[] } }).testPad; pad.axes[0] = x; pad.axes[1] = y; }, [x, y]); }
  button(index: number, down: boolean) {
    return this.page.evaluate(([i, on]) => { const b = (window as never as { testPad: { buttons: { pressed: boolean; value: number }[] } }).testPad.buttons[i as number]; b.pressed = !!on; b.value = on ? 1 : 0; }, [index, down]);
  }
  /** Waits for a few frames, however slow they are: the game looks at the controller once per frame. */
  private seen() {
    return this.page.evaluate(() => new Promise<void>(done => { let left = 4; const next = () => { if (--left) requestAnimationFrame(next); else done(); }; requestAnimationFrame(next); }));
  }
  /** The game takes a controller into use at its first press, and shows that one's button names from then on. */
  async takeController() {
    const generic = () => this.page.evaluate(() => document.querySelector('.controller-hud')?.textContent?.includes('Bottom') ?? true);
    for (let i = 0; i < 30 && await generic(); i++) { await this.tap(CIRCLE); await wait(200); }
    if (await generic()) throw new Error('The game did not take the controller into use');
  }
  async tap(index: number) { await this.button(index, true); await this.seen(); await this.button(index, false); await this.seen(); }
  say(text: string) {
    return this.page.evaluate((words) => {
      const { jameraClient: client } = window as never as { jameraClient?: { send(p: unknown): void; getProtocol(): { chat: { buildSay(t: string): unknown } } } };
      if (!client) throw new Error('Build the site with VITE_PERF_HOOKS=1');
      client.send(client.getProtocol().chat.buildSay(words));
    }, text);
  }
  /** Walks up and down the lane; turns at its ends and wherever it is stuck. */
  async walk(ms: number, from: number, to: number, meanwhile: (t: number) => Promise<void> = async () => {}) {
    const start = performance.now();
    let dir = 1, moved = this.server.steps.made, movedAt = start;
    await this.stick(dir, 0);
    while (performance.now() - start < ms) {
      await wait(50);
      const t = performance.now();
      if (this.server.steps.made !== moved) { moved = this.server.steps.made; movedAt = t; }
      const { x } = this.server.player;
      if ((dir > 0 && x >= to) || (dir < 0 && x <= from) || t - movedAt > 1500) { dir = -dir; movedAt = t; await this.stick(dir, 0); }
      await meanwhile(t - start);
    }
    await this.stick(0, 0);
  }
}

interface Scene { name: string; at: (world: SceneWorld) => Place; people?: number; monsters?: number; fight?: number; walks?: true; play(p: Player, place: Place): Promise<Record<string, number> | void> }
const REACH = 11;
const walkLane = (p: Player, { x, reach = REACH }: Place, ms = WALK_MS, meanwhile?: (t: number) => Promise<void>) => p.walk(ms, x - reach, x + reach, meanwhile);
const town = (world: SceneWorld) => world.town, field = (world: SceneWorld) => world.field;

/** The last step may still glide, longer on a slow link: its movement is no answer to the next press. */
const standStill = (page: Page) => page.evaluate(() => new Promise<void>((done) => {
  const root = (window as never as { jameraPixi: { stage: { children: { x: number; y: number }[] } } }).jameraPixi.stage.children[0];
  let { x, y } = root, since = performance.now();
  const look = () => {
    if (root.x !== x || root.y !== y) { ({ x, y } = root); since = performance.now(); }
    if (performance.now() - since > 900) done(); else requestAnimationFrame(look);
  };
  look();
}));

const SCENES: Scene[] = [
  { name: 'standing', at: field, play: () => wait(6000) },
  { name: 'haste', at: town, people: 12, walks: true, async play(p, place) {
    let cast = false;
    await walkLane(p, place, 11000, async t => { if (!cast && t > 1500) { cast = true; await p.say('utani hur'); } });
  } },
  { name: 'town', at: town, people: 40, walks: true, play: (p, place) => walkLane(p, place) },
  { name: 'monsters', at: field, monsters: 50, walks: true, play: (p, place) => walkLane(p, place) },
  { name: 'fight', at: field, monsters: 50, fight: 1000, walks: true, play: (p, place) => walkLane(p, place) },
  { name: 'panels', at: field, monsters: 30, fight: 1000, async play(p) {
    for (let i = 0; i < 2; i++) {
      await p.tap(TOUCHPAD); await wait(900); await p.tap(CIRCLE); await wait(500);
      await p.button(TOUCHPAD, true); await wait(900); await p.button(TOUCHPAD, false); await wait(500); await p.tap(CIRCLE); await wait(500);
      p.server.openShop(); await wait(1200); await p.tap(CIRCLE); await wait(500);
    }
  } },
  { name: 'press', at: field, monsters: 20, walks: true, async play(p) {
    // From the stick to the first moved picture, standing still before each.
    const delays: number[] = [];
    for (let i = 0; i < 12; i++) {
      await standStill(p.page);
      delays.push(await p.page.evaluate((x) => new Promise<number>((done) => {
        const w = window as never as { testPad: { axes: number[] }; jameraPixi: { stage: { children: { x: number; y: number }[] } } };
        const root = w.jameraPixi.stage.children[0], was = root.x, start = performance.now();
        w.testPad.axes[0] = x;
        const look = () => {
          const t = performance.now() - start;
          if (root.x !== was || t > 2000) { w.testPad.axes[0] = 0; done(t); } else requestAnimationFrame(look);
        };
        requestAnimationFrame(look);
      }), i % 2 ? -1 : 1));
    }
    delays.sort((a, b) => a - b);
    return { pressP50: Math.round(delays[6]), pressMax: Math.round(delays[11]) };
  } },
];

/** Where several floors are drawn, the player alone and in a fight. */
const floorScenes = (world: SceneWorld): Scene[] => Object.keys(world.floors).flatMap((name): Scene[] => {
  const scene: Scene = { name, at: w => w.floors[name], walks: true, play: (p, place) => walkLane(p, place) };
  return [scene, { ...scene, name: name + '-fight', monsters: 50, fight: 1000 }];
});

type Metrics = Record<string, number>;
const metrics = async (cdp: CDPSession): Promise<Metrics> => Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map(m => [m.name, m.value]));

/** A site left on the port by something else must not be measured by mistake. */
async function mustBeFree(port: number): Promise<void> {
  const socket = connect(port, '127.0.0.1');
  const used = await new Promise<boolean>(done => { socket.once('connect', () => done(true)).once('error', () => done(false)); });
  socket.destroy();
  if (used) throw new Error('Port ' + port + ' is in use');
}

async function stop(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return;
  child.kill();
  await once(child, 'exit');
}

/** Puts the player and the others of a scene in place, and gives the pictures time to load. */
async function enter({ server }: Player, scene: Scene, world: SceneWorld): Promise<Place> {
  const place = scene.at(world);
  server.fight(0);
  server.lane = place.y;
  server.place(place.x, place.y, place.z);
  server.populate([
    ...crowd(world, place, scene.people ?? 0, 'people', { x: 16, y: 8 }, 0x10000100),
    ...crowd(world, place, scene.monsters ?? 0, 'monsters', { x: 8, y: 6 }),
  ]);
  await wait(2500);
  return place;
}

const takeFrames = (page: Page) => page.evaluate(() => (window as never as { perf: { take(): FrameSample[] } }).perf.take());

async function measure(p: Player, scene: Scene, world: SceneWorld, runName: string): Promise<Sample> {
  const { server } = p, place = await enter(p, scene, world);
  if (process.env.SHOTS) await p.page.screenshot({ path: `${process.env.SHOTS}/${scene.name}-${runName}.png` });
  // Once along the lane before the clock starts: loading pictures is measured by nobody here.
  if (scene.walks) await walkLane(p, place, Math.min(5000, WALK_MS));
  server.fight(scene.fight ?? 0);
  if (process.env.PROFILE) { await p.cdp.send('Profiler.enable'); await p.cdp.send('Profiler.setSamplingInterval', { interval: 500 }); await p.cdp.send('Profiler.start'); }
  await takeFrames(p.page);
  const before = await metrics(p.cdp), start = performance.now(), walked = server.steps.made;
  const extra = await scene.play(p, place) ?? {};
  const seconds = (performance.now() - start) / 1000, after = await metrics(p.cdp), frames = await takeFrames(p.page), steps = server.steps.made - walked;
  server.fight(0);
  if (process.env.PROFILE) writeFileSync(`${process.env.PROFILE}/${scene.name}-${runName}.cpuprofile`, JSON.stringify((await p.cdp.send('Profiler.stop')).profile));
  if (scene.walks && steps < 5) throw new Error(`The player made ${steps} steps in "${scene.name}"`);
  const perSecond = (name: string) => Math.round((after[name] - before[name]) * 1000 / seconds);
  return {
    ...summarize(frames), steps, busyMs: perSecond('TaskDuration'), styleMs: perSecond('LayoutDuration') + perSecond('RecalcStyleDuration'),
    heapMb: +(after.JSHeapUsedSize / 2 ** 20).toFixed(1), ...extra,
  };
}

/** Walks through one place after the other and tells how much memory is left in use each time around. */
async function roam(p: Player, world: SceneWorld, seconds: number): Promise<void> {
  const places = [world.town, world.field, ...Object.values(world.floors)], end = performance.now() + seconds * 1000;
  await p.cdp.send('HeapProfiler.enable');
  for (let round = 1; performance.now() < end; round++) {
    for (const place of places) {
      await enter(p, { name: 'roam', at: () => place, people: 20, monsters: 20, play: async () => {} }, world);
      await walkLane(p, place, 3000);
    }
    // What the measuring itself keeps would look like a leak.
    await takeFrames(p.page);
    await p.page.evaluate(() => { (window as never as { mockReplies: { messages: string[] } }).mockReplies.messages.length = 0; });
    await p.cdp.send('HeapProfiler.collectGarbage');
    const { JSHeapUsedSize } = await metrics(p.cdp);
    const gpu = await p.page.evaluate(() => (window as never as { perf: { gpu(): { textures: number; mb: number } } }).perf.gpu());
    console.log(`round ${round}: heap ${(JSHeapUsedSize / 2 ** 20).toFixed(1)} MB, ${gpu.textures} textures with ${gpu.mb} MB`);
  }
}

async function run(dist: string, world: SceneWorld, scenes: Scene[], runName: string): Promise<Record<string, Sample>> {
  await mustBeFree(PORTS.site);
  const browser = await chromium.launch({ executablePath: process.env.PW_CHROME, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--enable-precise-memory-info'] });
  // A new server each time: every site gets the same start and the same chances.
  const server = await startSceneServer(world.map, world.town, PORTS);
  const site = spawn('node_modules/.bin/vite', ['preview', '--config', 'vite.tv.config.ts', '--outDir', resolve(dist), '--host', '127.0.0.1', '--port', String(PORTS.site), '--strictPort'], { cwd: root, stdio: 'ignore' });
  try {
    const page = await browser.newPage({ viewport: { width: env('WIDTH', 1280), height: env('HEIGHT', 720) } });
    page.setDefaultTimeout(120_000); // A slowed browser on a busy machine.
    page.on('pageerror', error => console.error('  page error:', error.message));
    await page.addInitScript('globalThis.__name = f => f'); // tsx marks functions with it.
    await page.addInitScript(fakeController);
    await page.addInitScript(measureInPage);
    const url = `http://127.0.0.1:${PORTS.site}/jamera.html?autologin=0&telemetry=0&tv=1&gamepad=1&proxy=ws://127.0.0.1:${PORTS.proxy}`;
    for (let i = 0; ; i++) try { await page.goto(url); break; } catch (error) { if (i > 40) throw error; await wait(250); }
    const start = performance.now();
    await page.locator('input[name=account]').fill('mock');
    const usable = performance.now() - start;
    await page.locator('input[name=password]').fill('mock');
    await page.getByRole('button', { name: 'Log in' }).click();
    const player = page.locator('.characters button').first();
    await player.waitFor();
    const enter = performance.now();
    await player.click();
    await page.waitForFunction(() => (window as never as { jameraWorld?: { tileRevision: number } }).jameraWorld?.tileRevision && (window as never as { jameraPixi?: { stage: { children: unknown[] } } }).jameraPixi?.stage.children.length);
    const entered = performance.now() - enter;
    await wait(3000);
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Performance.enable');
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: RATE });
    server.link = { rttMs: env('RTT', 0), jitterMs: env('JITTER', 0), hiccupMs: env('HICCUP', 0), hiccupEveryMs: env('HICCUP', 0) ? 5000 : 0 };
    const out: Record<string, Sample> = {};
    const p = new Player(page, cdp, server);
    await p.takeController();
    if (process.env.ROAM) await roam(p, world, env('ROAM', 0));
    else for (const scene of scenes) {
      out[scene.name] = { ...await measure(p, scene, world, runName), usable: Math.round(usable), entered: Math.round(entered) };
    }
    return out;
  } finally {
    await browser.close();
    await stop(site);
    await server.close();
  }
}

const COLUMNS = ['steps', 'frames', 'p50', 'p99', 'max', 'long', 'work50', 'work95', 'work99', 'workMax', 'busyMs', 'styleMs', 'rebuilds', 'rebuilt%', 'rebuildMs', 'repaintMax', 'draws', 'uploads', 'heapMb', 'pressP50', 'pressMax'];
const median = (values: number[]) => {
  const sorted = [...values].sort((a, b) => a - b), half = sorted.length / 2;
  return +((sorted[Math.ceil(half) - 1] + sorted[Math.floor(half)]) / 2).toFixed(1);
};

const sites = process.argv.slice(2);
if (!sites.length) { console.error('Usage: npm run perf:scenes -- <built site> [<built site to compare>]'); process.exit(2); }
const { OTCLIENT_ASSETS_860: assets, PLACES: places } = process.env;
if (!assets || !places) { console.error('Set OTCLIENT_ASSETS_860 and PLACES.'); process.exit(2); }
const world = await readWorld(assets, places);
const wanted = process.env.SCENES?.split(',');
const all = [...SCENES, ...floorScenes(world)], unknown = wanted?.filter(name => !all.some(s => s.name === name));
if (unknown?.length) { console.error(`No scene "${unknown.join('", "')}". There are: ${all.map(s => s.name).join(', ')}`); process.exit(2); }
const scenes = all.filter(s => !wanted || wanted.includes(s.name));
const proxy: ChildProcess = spawn('node_modules/.bin/tsx', ['proxy/server.ts'], {
  cwd: root, stdio: 'ignore',
  env: { ...process.env, OT_LOGIN_PORT: String(PORTS.login), OT_GAME_PORT: String(PORTS.game), OT_HOST: '127.0.0.1', WS_HOST: '127.0.0.1', WS_PORT: String(PORTS.proxy), WS_ALLOWED_ORIGINS: `http://127.0.0.1:${PORTS.site}`, TELEMETRY_FILE: '/dev/null' },
});
try {
  const runs = sites.map(() => [] as Record<string, Sample>[]);
  for (let round = 0; round < ROUNDS; round++) for (const [i, site] of sites.entries()) runs[i].push(await run(site, world, scenes, String.fromCharCode(65 + i) + (round + 1)));
  const results = sites.map((site, i) => ({ site, runs: runs[i] }));
  if (process.env.OUT) writeFileSync(process.env.OUT, JSON.stringify(results, null, 1));
  if (!process.env.ROAM) console.log(['scene'.padEnd(18), 'site'.padEnd(5), ...COLUMNS.map(c => c.padStart(11))].join(''));
  for (const scene of process.env.ROAM ? [] : scenes) for (const [i, { runs }] of results.entries()) {
    const cell = (c: string) => runs[0][scene.name][c] === undefined ? '' : String(median(runs.map(r => r[scene.name][c])));
    console.log([scene.name.padEnd(18), String.fromCharCode(65 + i).padEnd(5), ...COLUMNS.map(c => cell(c).padStart(11))].join(''));
  }
} finally {
  await stop(proxy);
}
process.exit(0);
