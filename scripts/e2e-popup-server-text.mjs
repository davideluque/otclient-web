/* global window, document, requestAnimationFrame */
import {expect, test} from '@playwright/test';
import {mockAssets} from './mock-assets.mjs';

for (const [width,height] of [[390,844],[844,390],[1440,900]]) test.describe(width + 'x' + height, () => {
  const touch = width < 1000;
  test.use({viewport:{width,height}, hasTouch:touch, isMobile:touch, reducedMotion:'reduce'});

  test('a popup and a server message both stay readable (#1248)', async ({page}, info) => {
    for (const [file,body] of Object.entries(mockAssets)) await page.route('**/assets/760/' + file,r => r.fulfill({body}));
    await page.goto('/play.html?autologin=0&telemetry=0&tv=0');
    await page.getByLabel('Account number',{exact:true}).fill('1');
    await page.getByLabel('Password',{exact:true}).fill('mock');
    await page.getByRole('button',{name:'Log in'}).click();
    await page.locator('.login-row').first().click();
    await expect(page.locator('.hud')).toBeVisible();
    await page.waitForFunction(() => window.jameraWorld?.playerCreatureId && !document.querySelector('.login-backdrop'));
    // Keep the world still while the browser lays out the messages.
    await page.evaluate(() => { window.jameraPixi.ticker.stop(); return document.fonts.ready; });

    const popup = text => page.evaluate(async text => {
      const {showPopup, hidePopup} = await import('/src/lib/ui/popup.ts');
      if (text) showPopup(text, {ms:60000});
      else hidePopup();
    }, text);
    const server = (kind,text) => page.evaluate(async ({kind,text}) => {
      const {InputPacket} = await import('/src/lib/net/common/InputPacket.ts');
      const bytes = new Uint8Array([0xb4,kind,text.length,0,...Array.from(text,c => c.charCodeAt(0))]);
      window.jameraClient.getDispatcher().dispatch(new InputPacket(bytes.buffer));
    }, {kind,text});
    const notice = page.locator('.gp-popup');
    const long = 'Your controller is disconnected. Connect it again and press a button, or use the controls on the screen. ' +
      'To change how you play, open the menu and choose a different way to move and use your spells.';
    const check = async (line,step) => {
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      for (const box of [notice,line]) {
        await expect(box).toBeVisible();
        await expect(box).toBeInViewport({ratio:1});
      }
      const a = await notice.boundingBox(), b = await line.boundingBox();
      const gap = Math.max(a.x-b.x-b.width,b.x-a.x-a.width,a.y-b.y-b.height,b.y-a.y-a.height);
      expect.soft(gap,step).toBeGreaterThanOrEqual(6);
    };

    for (const first of ['popup','text']) {
      for (const [kind,selector,text] of [
        [0x13,'news','You advanced a level.'],
        [0x12,'warning','The gates will close soon. Return to town.'],
        [0x17,'answer','There is no way.'],
        [0x15,'answer','Your depot contains 45 items. You can store more items here when you return from your next hunt. ' +
          'Remember to leave room in your backpack for food and supplies before you leave town.'],
      ]) {
        const line = page.locator('.game-message-overlay .' + selector);
        const step = first + '-first-' + kind;
        if (first === 'popup') await popup(long);
        await server(kind,text);
        await expect(line).toHaveText(text);
        let original = await line.boundingBox();
        if (first === 'text') await popup('Saved.');
        await check(line,step);
        if (first === 'popup') {
          if (kind !== 0x17) await page.screenshot({path:info.outputPath(selector + '.png')});
          await popup('Saved.');
          await check(line,step + '-shrunk');
          original = await line.boundingBox();
        } else {
          await popup(long);
          await check(line,step + '-grown');
        }
        await popup('');
        expect(await line.boundingBox()).toEqual(original);
        if (selector !== 'answer') await line.evaluate(el => el.click());
      }
    }
  });
});
