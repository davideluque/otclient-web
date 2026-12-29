// #1085. A new player with the mock's rat two tiles south.
import {expect, test} from '@playwright/test';
import {fakeController, press, select, tap} from './controller-flow.mjs';
import {mockAssets} from './mock-assets.mjs';
import {installClock} from './test-clock.mjs';

async function play(page, tv) {
  await installClock(page);
  if (tv) await page.addInitScript(fakeController);
  let game;
  await page.routeWebSocket(/\/game(\?|$)/, socket => { game = socket; socket.connectToServer(); });
  for (const [file,body] of Object.entries(mockAssets)) await page.route('**/assets/*/' + file,r => r.fulfill({body}));
  await page.goto('/play.html?autologin=0&telemetry=0&tv=' + Number(tv));
  if (tv) { await expect.poll(() => page.evaluate(() => window.padPolls)).toBeGreaterThan(0); await tap(page,9); }
  await page.getByLabel('Account number',{exact:true}).fill('1');
  await page.getByLabel('Password',{exact:true}).fill('mock');
  await page.getByRole('button',{name:'Log in'}).click();
  await page.getByRole('button',{name:/Trinity/}).click();
  await expect(page.locator('.hud')).toBeVisible();
  await page.waitForFunction(() => window.jameraPixi?.stage.children.length);
  await page.evaluate(() => document.fonts.ready);
  return async fighting => {
    game.send(Buffer.from([2,0,0xa2,fighting ? 128 : 0]));
    await expect(page.locator('.status-bar .chip.on[data-bit="128"]')).toHaveCount(Number(fighting));
  };
}

async function checkLine(line) {
  const look = await line.evaluate(el => {
    const box = el.getBoundingClientRect();
    const px = key => parseFloat(document.documentElement.style.getPropertyValue(key));
    const covered = [...document.querySelectorAll('.hud,.status-bar,.battle-list,.game-menu-btn,.menu-quick-btn,.joystick,.touch-hotkeys,.touch-set,.controller-hud,.combat-buttons,.quick-chat,.chat-glance-stack')].filter(other => {
      const at = other.getBoundingClientRect();
      return at.width && at.height && getComputedStyle(other).visibility !== 'hidden'
        && at.left < box.right && at.right > box.left && at.top < box.bottom && at.bottom > box.top;
    }).map(other => other.className);
    return {covered, below:box.top >= px('--player-y') + px('--world-tile') / 2,
      inside:box.left >= 0 && box.top >= 0 && box.right <= innerWidth && box.bottom <= innerHeight,
      cut:el.scrollWidth > el.clientWidth || el.scrollHeight > el.clientHeight,
      through:document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2) === window.jameraPixi.canvas};
  });
  expect(look).toEqual({covered:[], below:true, inside:true, cut:false, through:true});
}

for (const [name,width,height,touch] of [['computer',1280,720,false],['TV',1920,1080,false],['phone sideways',844,390,true],['phone upright',390,844,true]]) {
  test.describe(name, () => {
    test.use({storageState:{cookies:[],origins:[]}, viewport:{width,height}, hasTouch:touch, isMobile:touch});
    test('a hint waits, goes away and stops after the first attack', async ({page,browserName}, info) => {
      test.setTimeout(120_000);
      const tv = name === 'TV', errors = [];
      page.on('pageerror', e => errors.push(e.message));
      const fight = await play(page,tv);
      const line = page.locator('.gp-hint-line'), menu = page.locator('.game-menu-pane');
      const shot = step => page.screenshot({path:info.outputPath(step + '.png'), animations:'disabled'});
      const words = tv ? 'Press R2 to attack.' : touch ? 'Tap the rat or the red button in the middle of your hotkeys to attack.' : 'Click the rat to attack it.';
      await expect(line).toHaveCount(0);
      await shot('01-rest');
      await expect(line).toHaveText(words,{timeout:12_000});
      await checkLine(line);
      const first = await line.boundingBox();
      await shot('02-hint');
      await page.clock.fastForward(8000);
      await expect(line).toHaveCount(0);
      await shot('03-expired');

      // It comes back while the rat attacks us, and goes for the menu.
      await fight(true);
      await page.clock.fastForward(21_000);
      await expect(line).toHaveText(words);
      await shot('04-fight');
      const button = page.locator('.game-menu-btn');
      const before = !tv && await button.screenshot();
      if (tv) {
        await press(page,9);
        await shot('05-pressed');
        await press(page,9,false);
      } else {
        const box = await button.boundingBox(), x = box.x + box.width / 2, y = box.y + box.height / 2;
        if (touch && browserName === 'chromium') {
          const session = await page.context().newCDPSession(page);
          await session.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y}]});
          await shot('05-pressed');
          await session.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
          await session.detach();
        } else {
          await page.mouse.move(x,y);
          await page.mouse.down();
          await shot('05-pressed');
          await page.mouse.up();
        }
      }
      await expect(menu).toBeVisible();
      await fight(false);
      await page.clock.fastForward(1000);
      await expect(line).toHaveCount(0);
      await shot('06-open');
      if (tv) await tap(page,1);
      else if (touch) await page.touchscreen.tap(20,height / 2); // Beside the open menu, which covers its own button.
      else await page.mouse.click(20,height / 2);
      await expect(menu).toBeHidden();
      if (!tv) expect(await button.screenshot()).toEqual(before);
      await shot('07-closed');
      await page.clock.fastForward(21_000);
      await expect(line).toHaveText(words);
      await checkLine(line);
      expect(await line.boundingBox()).toEqual(first);
      await shot('08-again');

      const rat = await page.evaluate(() => {
        const px = key => parseFloat(document.documentElement.style.getPropertyValue(key));
        return [px('--player-x'),px('--player-y') + 2 * px('--world-tile')];
      });
      if (tv) await tap(page,7);
      else if (touch) await page.touchscreen.tap(...rat);
      else await page.mouse.click(...rat);
      await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('otclient.letters')).hints.done.attack)).toBe(true);
      await expect(line).toHaveCount(0);
      await shot('09-attacked');
      await page.keyboard.press('Escape');
      await page.clock.fastForward(30_000);
      await expect(line).toHaveCount(0);
      await shot('10-stopped');

      const use = el => touch ? el.tap() : el.click();
      if (tv) {
        await tap(page,9);
        await select(page,'.game-menu-pane.open','Settings');
      } else {
        await use(button);
        await use(menu.getByRole('button',{name:'Settings',exact:true}));
      }
      const settings = page.locator('.settings-pane');
      const hints = settings.getByRole('switch',{name:'Hints',exact:true});
      await expect(hints).toHaveAttribute('aria-checked','true');
      if (tv) {
        const selected = settings.locator('.settings-row.selected');
        for (let i=0; i<20 && !await selected.getByRole('switch',{name:'Hints'}).count(); i++) await tap(page,13);
        await expect(selected).toContainText('Hints');
      } else await hints.scrollIntoViewIfNeeded();
      await shot('11-hints-on');
      if (tv) await tap(page,14); else await use(hints.locator('.off'));
      await expect(hints).toHaveAttribute('aria-checked','false');
      await shot('12-hints-off');
      if (tv) await tap(page,15); else await use(hints.locator('.on'));
      await expect(hints).toHaveAttribute('aria-checked','true');
      await shot('13-hints-on-again');
      if (tv) await tap(page,1); else await use(settings.getByRole('button',{name:'Close settings'}));
      await expect(settings).toBeHidden();
      await expect(line).toHaveCount(0);
      await shot('14-closed');
      expect(errors).toEqual([]);
    });
  });
}
