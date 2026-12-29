import {expect, test} from '@playwright/test';
import {saveHotkeys} from './controller-flow.mjs';
import {mockAssets} from './mock-assets.mjs';

test.use({hasTouch:true, isMobile:true, viewport:{width:390,height:844}});

test('the same pictures and name after switching apps without losing the connection', async ({page}) => {
  await page.addInitScript(saveHotkeys, {words:['exura', ...Array(23).fill('')]});
  for (const [file,body] of Object.entries(mockAssets)) await page.route('**/assets/760/' + file,r => r.fulfill({body}));
  await page.goto('/play.html?autologin=0&telemetry=0&proxy=ws://127.0.0.1:18090');
  await page.getByLabel('Account number',{exact:true}).fill('1');
  await page.getByLabel('Password',{exact:true}).fill('mock');
  await page.getByRole('button',{name:'Log in'}).tap();
  await page.getByRole('button',{name:/Trinity/}).tap();
  await page.waitForFunction(() => window.jameraWorld?.playerCreatureId && !document.querySelector('.login-backdrop'));
  if (await page.locator('.quick-chat').isVisible()) await page.locator('.chat-open-btn').tap();
  await page.evaluate(async () => {
    const {InputPacket} = await import('/src/lib/net/common/InputPacket.ts');
    const client = window.jameraClient;
    client.getDispatcher().dispatch(new InputPacket(new Uint8Array([0xa2,64]).buffer)); // Hasted.
    document.querySelector('.hud').classList.add('low'); // Show the heart too.
    client.send(client.getProtocol().chat.buildSay('fixture inventory'));
    await document.fonts.ready;
  });
  await page.locator('.menu-quick-btn').tap();
  await page.locator('.inventory-pane .slot.filled').tap();
  await expect(page.locator('.container-pane .cell canvas')).toHaveCount(3);
  await expect(page.locator('.touch-hotkeys ul.on img').first()).toBeVisible();

  const result = await page.evaluate(async () => {
    const selectors = ['.game-menu-btn canvas', '.menu-quick-btn canvas', '.chat-open-btn canvas', '.touch-attack canvas',
      '.status-bar .chip.on[data-bit="64"] canvas', '.hud-heart', '.inventory-pane .slot canvas', '.container-pane .cell canvas'];
    const pictures = selectors.flatMap(selector => {
      const canvases = [...document.querySelectorAll(selector)];
      if (!canvases.length) throw Error('Missing ' + selector);
      return canvases.map((canvas, i) => {
        const {width,height} = canvas, ctx = canvas.getContext('2d');
        const read = () => ctx.getImageData(0,0,width,height).data;
        const before = read();
        if (!before.some(Boolean)) throw Error('Already empty: ' + selector);
        return {label:selector + ' ' + i, before, read, wipe:() => { canvas.width = width; }};
      });
    });
    const art = document.querySelector('.touch-hotkeys ul.on img'), slot = art.parentElement;
    const app = window.jameraPixi, {gl,canvasText} = app.renderer;
    let name;
    const find = node => { if (node.text === 'Trinity') name = node; node.children.forEach(find); };
    find(app.stage);
    app.render();
    const box = name.getBounds(), scale = gl.drawingBufferWidth / app.screen.width;
    const w = Math.ceil(box.width * scale), h = Math.ceil(box.height * scale);
    const readName = () => {
      const pixels = new Uint8Array(w * h * 4);
      gl.readPixels(Math.floor(box.x * scale), gl.drawingBufferHeight - Math.floor(box.y * scale) - h, w,h, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
      return pixels;
    };
    const before = readName();
    const same = (a,b) => a.length === b.length && a.every((value,i) => value === b[i]);
    const visibility = hidden => {
      Object.defineProperties(document, {
        hidden:{configurable:true,value:hidden},
        visibilityState:{configurable:true,value:hidden ? 'hidden' : 'visible'},
      });
      document.dispatchEvent(new Event('visibilitychange'));
    };
    try {
      visibility(true);
      for (const picture of pictures) picture.wipe();
      // Upload the blank backing canvas into the texture the world is actually showing.
      const {source} = canvasText.getManagedTexture(name);
      canvasText.decreaseReferenceCount(name.styleKey);
      const canvas = source.resource;
      canvas.getContext('2d').clearRect(0,0,canvas.width,canvas.height);
      source.update();
      app.render();
      const erased = pictures.every(p => !p.read().some(Boolean)) && !same(before, readName());
      visibility(false);
      const restored = same(before, readName());
      const changed = pictures.filter(p => !same(p.before,p.read())).map(p => p.label);
      const until = performance.now() + 5000;
      while (slot.querySelector('img') === art && performance.now() < until) await new Promise(requestAnimationFrame);
      const fresh = slot.querySelector('img');
      return {
        erased, changed, name:restored,
        hotkey:fresh !== art && fresh?.src === art.src && fresh.alt === art.alt,
      };
    } finally {
      delete document.hidden;
      delete document.visibilityState;
    }
  });
  expect(result).toEqual({erased:true, changed:[], name:true, hotkey:true});
  await page.locator('.touch-hotkeys ul.on img').first().evaluate(image => image.decode());
  // Turned while it was away, or after it: nothing stays empty.
  const empty = () => page.evaluate(() => [...document.querySelectorAll('canvas.button-icon, .touch-attack canvas, .chip.on canvas')]
    .filter(el => el.getClientRects().length && !el.getContext('2d').getImageData(0,0,el.width,el.height).data.some(Boolean)).length);
  for (const size of [{width:844,height:390},{width:390,height:844}]) {
    await page.setViewportSize(size);
    await expect.poll(empty).toBe(0);
  }
});
