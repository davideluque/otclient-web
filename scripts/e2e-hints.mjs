// #1085. A new player with the mock's rat two tiles south.
import {expect, test} from '@playwright/test';
import {fakeController, openHotkeys, press, saveHotkeys, select, tap} from './controller-flow.mjs';
import {differentPixels} from './lib/pictures.mjs';
import {waitForBounces} from './lib/pressBounce.mjs';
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
    const covered = [...document.querySelectorAll('.side,.hud,.status-bar,.battle-list,.game-menu-btn,.menu-quick-btn,.joystick,.action-bar,.touch-hotkeys,.touch-set,.controller-hud,.combat-buttons,.quick-chat,.chat-glance-stack')].filter(other => {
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

for (const input of ['mouse','keyboard','controller','TV']) test('empty hotkeys in a fight with the ' + input, async ({page},info) => {
  test.setTimeout(120_000);
  const tv = input === 'TV', pad = tv || input === 'controller';
  await page.setViewportSize(tv ? {width:1920,height:1080} : {width:1280,height:720});
  await page.addInitScript(saveHotkeys,{words:Array(24).fill('')});
  if (pad && !tv) await page.addInitScript(fakeController);
  const fight = await play(page,tv);
  await fight(true);
  const keys = page.locator(pad ? '.controller-hud ul.on' : '.action-bar');
  if (pad) {
    await press(page,4);
    await expect(keys).toBeVisible();
    await press(page,4,false);
  }
  const slot = keys.locator(pad ? '[data-key=square]' : '[data-key=Digit2]');
  await expect(slot).toHaveAttribute('data-empty','true');
  await page.clock.fastForward(5000);
  const hint = page.locator('.gp-popup',{hasText:'Nothing on this hotkey yet. Menu, then Hotkeys.'});
  const shot = name => page.screenshot({path:info.outputPath(name + '.png')});
  // Only the world behind the buttons moves.
  const picture = () => keys.screenshot({style:'body > canvas { visibility:hidden !important }'});
  const before = await picture();
  await shot('01-rest');
  if (input === 'mouse') await slot.hover();
  const down = () => pad ? press(page,2) : input === 'mouse' ? page.mouse.down() : page.keyboard.down('2');
  const up = () => pad ? press(page,2,false) : input === 'mouse' ? page.mouse.up() : page.keyboard.up('2');
  await down();
  await shot('02-pressed');
  await up();
  if (input === 'mouse') {
    const chosen = page.locator('.key-board [aria-pressed=true]');
    for (const round of [1,2]) {
      if (round === 2) await slot.click();
      await expect(chosen).toHaveAccessibleName('2: Empty');
      await expect(hint).toBeHidden();
      await shot('edit-' + round);
      await page.keyboard.press('Escape');
      await expect(page.locator('.pad-editor')).toHaveCount(0);
      await waitForBounces(page);
      await shot('closed-' + round);
      expect(await differentPixels(page,before,await picture())).toBeLessThan(60);
    }
    return;
  }
  // On a slow computer a picture can take as long as the hint.
  await expect(hint).toBeVisible({timeout:1000});
  await checkLine(hint);
  await shot('03-hint');
  await page.clock.fastForward(4500);
  await expect(hint).toBeHidden();
  await waitForBounces(page);
  await shot('04-gone');
  expect(await differentPixels(page,before,await picture())).toBeLessThan(60);
  await down();
  await up();
  await waitForBounces(page);
  await expect(page.locator('.pad-editor,.hotkey-slots [data-pressed=true],.action-bar [data-pressed=true]')).toHaveCount(0);
  await expect(hint).toBeHidden();
  await shot('05-again');
  for (const round of [1,2]) {
    if (pad) await openHotkeys(page);
    else {
      await page.locator('.game-menu-btn').click();
      await page.getByRole('button',{name:'Hotkeys',exact:true}).click();
      await page.getByRole('tab',{name:'Ring',exact:true}).click();
    }
    const editor = page.locator('.pad-hotkeys');
    await expect(editor).toBeVisible();
    await shot('hotkeys-' + round);
    if (pad) await select(page,'.pad-hotkeys','✕: Empty');
    else await editor.getByRole('button',{name:'Key 1: Empty'}).click();
    await expect(page.locator('.pad-editor').getByRole('tab',{name:'Healing'})).toBeVisible();
    await shot('choice-' + round);
    if (pad) await tap(page,1);
    else await page.locator('.pad-editor').getByRole('button',{name:'Back',exact:true}).click();
    await expect(editor).toBeVisible();
    await shot('back-' + round);
    if (pad) await tap(page,9);
    else await editor.getByRole('button',{name:'Close',exact:true}).click();
    await expect(editor).toBeHidden();
    await shot('closed-' + round);
    expect(await differentPixels(page,before,await picture())).toBeLessThan(60);
  }
});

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
      if (name === 'computer') await expect(page.locator('.side-right .battle-list')).toBeVisible();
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
      if (tv) await tap(page,14); else await use(hints);
      await expect(hints).toHaveAttribute('aria-checked','false');
      await shot('12-hints-off');
      if (tv) await tap(page,15); else await use(hints);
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
