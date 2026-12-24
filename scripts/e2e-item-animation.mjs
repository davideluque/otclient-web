import {expect, test} from '@playwright/test';
import {stressAssets} from './mock-assets.mjs';
import {installClock} from './test-clock.mjs';

const phaseMs = 500;
const observationMs = 5000;

test('an idle patch of animated ground shows both phases in the live game', async ({page}) => {
  await installClock(page, {time: new Date('2030-01-01T00:00:00Z')});
  await page.setViewportSize({width:1280, height:720});
  for (const [name, body] of Object.entries(stressAssets)) {
    await page.route('**/assets/760/' + name, route => route.fulfill({body}));
  }
  await page.goto('/jamera.html?tv=1&autologin=0&telemetry=0&proxy=ws://127.0.0.1:18090');
  await page.getByLabel('Account number',{exact:true}).fill('1');
  await page.getByLabel('Password', {exact:true}).fill('1');
  await page.getByRole('button', {name:'Log in'}).click();
  await page.getByRole('button', {name:/Trinity/}).click();
  await page.waitForFunction(() => window.jameraPixi?.stage.children[0]?.children.length);
  await page.clock.pauseAt(new Date('2030-01-01T01:00:00Z'));
  const observation = await page.evaluateHandle(phaseMs => {
    const app = window.jameraPixi;
    const gl = app.renderer.gl;
    // Choose the rendered ground sprite. Sampling the full WebGL buffer on
    // every frame stalls SwiftShader and can skip a whole animation phase.
    const nodes = [...app.stage.children];
    let ground;
    while (nodes.length) {
      const node = nodes.pop();
      if (node.texture && node.x === 98*32 && node.y === 100*32) {
        ground = node;
        break;
      }
      nodes.push(...node.children);
    }
    if (!ground) throw Error('Expected animated ground in the rendered scene');
    const readPixel = () => {
      const p = app.stage.children[0].toGlobal({x:98*32+16,y:100*32+16});
      const pixel = new Uint8Array(4);
      gl.readPixels(Math.floor(p.x * gl.drawingBufferWidth / app.screen.width),
        gl.drawingBufferHeight - 1 - Math.floor(p.y * gl.drawingBufferHeight / app.screen.height),
        1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
      return Array.from(pixel);
    };
    const colours = [];
    const trace = [];
    let lastTexture;
    const record = event => {
      const timeMs = performance.now();
      const frame = Math.floor(timeMs / phaseMs);
      const sample = {event, timeMs, frame, clockPhase: frame % 2, texture: ground.texture?.uid ?? null};
      trace.push(sample);
      return sample;
    };
    // Read one pixel only on a texture change during the actual screen pass.
    const runner = app.renderer.runners.postrender;
    const observer = {
      postrender({container}) {
        if (container !== app.stage) return;
        const pass = record('screen');
        if (ground.texture === lastTexture) return;
        lastTexture = ground.texture;
        pass.rgba = readPixel();
        const [red, green] = pass.rgba;
        if (green > red + 30) colours.push('grass');
        else if (red > green + 40) colours.push('orange');
        else colours.push('unexpected colour');
      },
    };
    runner.add(observer);
    return {
      step() {
        record('clock');
        return colours.length >= 2;
      },
      finish() {
        runner.remove(observer);
        return {colours: colours.sort(), trace};
      },
    };
  }, phaseMs);

  // A busy software renderer can present a frame only every two phases.
  // Give the real animation timer and Pixi ticker time inside each phase.
  const stepMs = phaseMs / 2;
  for (let elapsed = 0; elapsed < observationMs; elapsed += stepMs) {
    await page.clock.fastForward(stepMs);
    if (await observation.evaluate(probe => probe.step())) break;
  }
  const {colours, trace} = await observation.evaluate(probe => probe.finish());
  await observation.dispose();
  expect(colours, 'Ground animation: ' + JSON.stringify(trace)).toEqual(['grass', 'orange']);
});
