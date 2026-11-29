import {expect, test} from '@playwright/test';
import {stressAssets} from './mock-assets.mjs';

test('an idle patch of animated ground shows both phases in the live game', async ({page}) => {
  await page.setViewportSize({width:1280, height:720});
  for (const [name, body] of Object.entries(stressAssets)) {
    await page.route('**/assets/760/' + name, route => route.fulfill({body}));
  }
  await page.goto('/jamera.html?tv=1&autologin=0&telemetry=0&proxy=ws://127.0.0.1:18090');
  await page.getByLabel('Account number').fill('1');
  await page.getByLabel('Password', {exact:true}).fill('1');
  await page.getByRole('button', {name:'Log in'}).click();
  await page.getByRole('button', {name:/Trinity/}).click();
  await page.waitForFunction(() => window.jameraPixi?.stage.children[0]?.children.length);
  const colours = await page.evaluate(async () => {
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
    const sample = () => {
      const p = app.stage.children[0].toGlobal({x:98*32+16,y:100*32+16});
      const pixel = new Uint8Array(4);
      gl.readPixels(Math.floor(p.x * gl.drawingBufferWidth / app.screen.width),
        gl.drawingBufferHeight - 1 - Math.floor(p.y * gl.drawingBufferHeight / app.screen.height),
        1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
      if (pixel[1] > pixel[0] + 30) return 'grass';
      if (pixel[0] > pixel[1] + 40) return 'orange';
      return 'unexpected colour';
    };
    // Observe the normal screen pass, while the WebGL buffer is still valid.
    return new Promise(resolve => {
      const colours = [];
      let lastTexture;
      const runner = app.renderer.runners.postrender;
      function finish() {
        runner.remove(observer);
        clearTimeout(timeout);
        resolve(colours.sort());
      }
      const observer = {
        postrender({container}) {
          if (container !== app.stage || ground.texture === lastTexture) return;
          lastTexture = ground.texture;
          colours.push(sample());
          if (colours.length === 2) finish();
        },
      };
      const timeout = setTimeout(finish, 5000);
      runner.add(observer);
    });
  });
  expect(colours).toEqual(['grass', 'orange']);
});
