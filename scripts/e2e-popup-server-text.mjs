/* global window, document, requestAnimationFrame, getComputedStyle, localStorage, console */
import {expect, test} from '@playwright/test';
import {openMenu} from './controller-flow.mjs';
import {hintsOff} from './letters-read.mjs';
import {mockAssets} from './mock-assets.mjs';

const server = (page,kind,text) => page.evaluate(async ({kind,text}) => {
  const {InputPacket} = await import('/src/lib/net/common/InputPacket.ts');
  const bytes = new Uint8Array([0xb4,kind,text.length,0,...Array.from(text,c => c.charCodeAt(0))]);
  window.jameraClient.getDispatcher().dispatch(new InputPacket(bytes.buffer));
}, {kind,text});

const messages = [
  [0x13,'news','news','You advanced a level.'],
  [0x12,'warning','warning','The gates will close soon. Return to town.'],
  [0x12,'restart','restart','The server restarts in 5 minutes.'],
  [0x17,'short','answer','There is no way.'],
  [0x15,'long','answer','Your depot contains 45 items. You can store more items here when you return from your next hunt. ' +
    'Remember to leave room in your backpack for food and supplies before you leave town.'],
];

const gap = (a,b) => Math.max(a.x-b.x-b.width,b.x-a.x-a.width,a.y-b.y-b.height,b.y-a.y-a.height);

for (const [width,height] of [[390,844],[360,640],[844,390],[1440,900]]) test.describe(width + 'x' + height, () => {
  const touch = width < 1000;
  test.use({viewport:{width,height}, hasTouch:touch, isMobile:touch, reducedMotion:'reduce'});

  async function login(page) {
    for (const [file,body] of Object.entries(mockAssets)) await page.route('**/assets/760/' + file,r => r.fulfill({body}));
    await page.goto('/play.html?autologin=0&telemetry=0&tv=0');
    await page.getByLabel('Account number',{exact:true}).fill('1');
    await page.getByLabel('Password',{exact:true}).fill('mock');
    await page.getByRole('button',{name:'Log in'}).click();
    await page.getByRole('button',{name:/Trinity/}).click();
    await expect(page.locator('.hud')).toBeVisible({timeout:30000});
    await page.waitForFunction(() => window.jameraWorld?.playerCreatureId && !document.querySelector('.login-backdrop'));
  }

  test('a popup and a server message both stay readable (#1248)', async ({page}, info) => {
    await login(page);
    // Keep the world still while the browser lays out the messages.
    await page.evaluate(() => { window.jameraPixi.ticker.stop(); return document.fonts.ready; });

    const popup = text => page.evaluate(async text => {
      const {showPopup, hidePopup} = await import('/src/lib/ui/popup.ts');
      if (text) showPopup(text, {ms:60000});
      else hidePopup();
    }, text);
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
      expect.soft(gap(a,b),step).toBeGreaterThanOrEqual(6);
    };

    // Even the small popup may move a message. Remember the actual placement without a popup.
    const original = new Map();
    for (const first of ['text','popup']) {
      for (const [kind,label,selector,text] of messages) {
        if (label === 'restart') continue;
        const line = page.locator('.game-message-overlay .' + selector);
        const step = first + '-first-' + kind;
        if (first === 'popup') await popup(long);
        await server(page,kind,text);
        await expect(line).toHaveText(text);
        if (first === 'text') {
          original.set(kind,await line.boundingBox());
          await popup('Saved.');
        }
        await check(line,step);
        if (first === 'popup') {
          if (kind !== 0x17) await page.screenshot({path:info.outputPath(selector + '.png')});
          await popup('Saved.');
          await check(line,step + '-shrunk');
        } else {
          await popup(long);
          await check(line,step + '-grown');
        }
        await popup('');
        const now = await line.boundingBox(), was = original.get(kind);
        // The browser may round the width of a text by less than a pixel.
        for (const side of ['x','y','width','height']) expect(Math.abs(now[side]-was[side]),side).toBeLessThan(1);
        if (selector !== 'answer') await line.evaluate(el => el.click());
      }
    }
  });

  test.describe('letter', () => {
    test.use({storageState:{cookies:[],origins:[]}});
    test('server messages while the welcome letter waits for OK (#1248)', async ({page}, info) => {
      await page.addInitScript(({name,value}) => localStorage.setItem(name,value),hintsOff);
      await login(page);
      // As in e2e-letters, give the postman a quiet moment without the Rat or Wolf.
      await openMenu(page);
      await page.locator('.game-menu-pane').getByRole('button',{name:'Chat',exact:true}).click();
      if (await page.locator('.quick-chat-expand').isVisible()) await page.locator('.quick-chat-expand').click();
      await page.locator('.full-chat-input-row input').fill('fixture calm');
      await page.locator('.full-chat-input-row button').click();
      await page.keyboard.press('Escape');
      await page.evaluate(() => { for (const c of window.jameraWorld.getAllCreatures()) if (c.name === 'Wolf') c.health = 0; });
      const letter = page.locator('.gp-panel.gp-popup.gp-letter');
      await expect(letter).toContainText(touch ? 'round stick' : 'arrow keys');
      await expect(letter.locator('img')).toBeVisible();
      await letter.locator('img').evaluate(img => img.decode());
      await expect(letter.getByRole('button',{name:'OK'})).toBeVisible();

      const player = await page.evaluate(async () => {
        await document.fonts.ready;
        const app = window.jameraPixi, canvas = app.canvas.getBoundingClientRect();
        app.ticker.stop();
        let name;
        const find = node => { if (node.text === 'Trinity') name = node.getBounds(); node.children?.forEach(find); };
        find(app.stage);
        const style = getComputedStyle(document.documentElement);
        const px = key => parseFloat(style.getPropertyValue(key)), tile = px('--world-tile');
        return {
          tile:{x:px('--player-x')-tile/2,y:px('--player-y')-tile/2,width:tile,height:tile},
          name:{x:canvas.x+name.x,y:canvas.y+name.y,width:name.width,height:name.height},
          controls:[...document.querySelectorAll('.hud,.hud-facts,.status-bar,.minimap,.menu-quick-btn,.game-menu-btn,.chat-open-btn')]
            .map(el => el.getBoundingClientRect().toJSON()),
        };
      });

      for (const [kind,label,selector,text] of messages) {
        await server(page,kind,text);
        const line = page.locator('.game-message-overlay .' + selector);
        await expect(line).toHaveText(text);
        await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
        await expect(letter).toBeVisible();
        const visible = await line.isVisible(), box = await line.evaluate(el => el.getBoundingClientRect().toJSON());
        const distance = gap(box,await letter.boundingBox());
        console.log(width + 'x' + height, label, visible ? 'visible' : 'waiting', distance.toFixed(2) + 'px');
        if ((width === 390 || width === 844) && (label === 'warning' || label === 'long')) {
          await page.screenshot({path:info.outputPath('letter-' + width + 'x' + height + '-' + (label === 'long' ? 'answer' : label) + '.png')});
        }
        if (label !== 'news') expect.soft(visible,label).toBe(true);
        if (visible) {
          await expect.soft(line).toBeInViewport({ratio:1});
          expect.soft(distance,label).toBeGreaterThanOrEqual(6);
          for (const other of [player.tile,player.name,...player.controls]) expect.soft(gap(box,other),label).toBeGreaterThanOrEqual(0);
        }
        if (visible && selector !== 'answer') await line.click();
      }
      // OK ignores accidental presses in the first second.
      await expect(async () => {
        if (await letter.isVisible()) await letter.getByRole('button',{name:'OK'}).click();
        expect(await letter.count()).toBe(0);
      }).toPass({timeout:3000});
      const answer = page.locator('.game-message-overlay .answer');
      await expect(answer).toBeVisible();
      expect(await answer.evaluate(el => [el.style.top,el.style.fontSize])).toEqual(['','']);
    });
  });
});
