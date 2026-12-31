/* global document, window, getComputedStyle, Buffer, localStorage */
import { expect, test } from '@playwright/test';
import { fakeController, press, saveHotkeys, tap } from './controller-flow.mjs';
import { differentPixels, hideMetricValues, stillPicture } from './lib/pictures.mjs';
import { waitForBounces } from './lib/pressBounce.mjs';
import { choose } from './lib/settings.mjs';
import { mockAssets } from './mock-assets.mjs';

test.describe.configure({mode:'serial'});

async function play(page, device) {
  test.setTimeout(180_000);
  const tv = device === 'tv', pad = tv || device.endsWith('pad');
  if (pad) await page.addInitScript(fakeController);
  await page.addInitScript(saveHotkeys, {words:[
    'exura','utamo vita','exana pox','utevo lux','','utani hur',
    'exura gran','action:map','exura vita','','','action:loot-nearby',...Array(12).fill(''),
  ]});
  await page.addInitScript(() => localStorage.setItem('otclient.hotkeysPage','ring'));
  for (const [file,body] of Object.entries(mockAssets)) await page.route('**/assets/*/' + file,r => r.fulfill({body}));
  const casts = [];
  page.on('websocket', socket => socket.on('framesent', ({payload}) => {
    if (Buffer.isBuffer(payload) && payload[2] === 0x96) casts.push(payload.subarray(6).toString());
  }));
  await page.goto('/play.html?autologin=0&telemetry=0&tv=' + Number(tv) + '&gamepad=' + Number(pad));
  if (tv) { await page.waitForFunction(() => window.padPolls > 2); await tap(page,9); }
  await page.getByLabel('Account number',{exact:true}).fill('1');
  await page.getByLabel('Password',{exact:true}).fill('mock');
  await page.getByRole('button',{name:'Log in'}).click();
  await page.locator('.characters button').first().click();
  await page.waitForFunction(() => window.jameraWorld?.tileRevision && window.jameraPixi?.stage.children.length);
  await expect(page.locator('.login-backdrop,.game-message-overlay .message,.gp-popup')).toHaveCount(0,{timeout:15000});
  await page.addStyleTag({content:hideMetricValues});
  await page.evaluate(() => document.fonts.ready);
  await page.mouse.move(1,1);
  let step = 0;
  const {width,height} = page.viewportSize();
  async function shot(name, down = false) {
    if (!down) {
      await waitForBounces(page);
      await expect(page.locator('.action-bar [data-pressed=true],.hotkey-slots [data-pressed=true],button:active')).toHaveCount(0);
    }
    const file = ['bar',device,width + 'x' + height,String(++step).padStart(2,'0'),name].join('-');
    return page.screenshot({path:'test-results/final/' + file + '.png'});
  }
  async function cast(words, use) {
    const before = casts.length;
    await use();
    await expect.poll(() => casts.slice(before)).toEqual([words]);
  }
  return { shot, cast };
}

async function fits(bar) {
  expect(await bar.evaluate(el => {
    const issues = [], frame = el.getBoundingClientRect();
    const beside = '.quick-chat.open,.battle-list,.minimap,.touch-hotkeys,.container-pane .window,.inventory-pane';
    for (const other of document.querySelectorAll(beside)) {
      const b = other.getBoundingClientRect();
      if (b.width && b.height && b.left < frame.right && b.right > frame.left && b.top < frame.bottom - .5 && b.bottom > frame.top)
        issues.push(other.className);
    }
    const buttons = [...el.querySelectorAll('button')].filter(button => button.getClientRects().length);
    const boxes = buttons.map(button => button.getBoundingClientRect());
    for (const [i,button] of buttons.entries()) {
      const b = boxes[i], key = button.querySelector('.pad-key');
      if (b.left < frame.left || b.right > frame.right || b.top < frame.top || b.bottom > frame.bottom ||
        b.top !== boxes[0].top || b.width !== b.height || !button.contains(document.elementFromPoint(b.x+b.width/2,b.y+b.height/2)))
        issues.push('square ' + i);
      if (i && Math.abs(b.left - boxes[i-1].right - b.width * (i === 6 || i === 12 ? .5 : .14)) > 1) issues.push('gap ' + i);
      if (!key) continue;
      const k = key.getBoundingClientRect();
      if (parseFloat(getComputedStyle(key).fontSize) < 13 || k.left < b.left || k.right > b.right || k.bottom > b.bottom ||
        key.scrollWidth > key.clientWidth + 1 || key.scrollHeight > key.clientHeight + 1) issues.push('label ' + i);
    }
    return issues;
  })).toEqual([]);
}

test.describe('computer with a touchscreen', () => {
  test.use({hasTouch:true});
  for (const [width,height] of [[1280,720],[1440,900]]) test('action bar at ' + width, async ({page}) => {
    await page.setViewportSize({width,height});
    // Chromium with hasTouch otherwise reports a tablet. The mouse is the primary pointer here.
    await page.addInitScript(() => {
      const query = window.matchMedia.bind(window);
      window.matchMedia = media => query(/^\(pointer:\s*coarse\)$/.test(media) ? 'not all' : media);
    });
    const {shot,cast} = await play(page,'computer');
    const bar = page.locator('.action-bar'), ring = page.locator('.touch-hotkeys'), html = page.locator('html');
    const key = place => bar.locator('[data-key="' + place + '"]');
    const heal = key('Digit1'), shift = key('Shift+Digit1');
    await expect(html).toHaveClass(/computer/);
    await expect(ring).toBeHidden();
    await expect(bar.getByRole('button')).toHaveCount(14);
    await expect(page.locator('body > .combat-buttons')).toHaveCount(0);
    await expect(bar.locator('.pad-key')).toHaveText(['1','2','3','4','5','6','⇧1','⇧2','⇧3','⇧4','⇧5','⇧6']);
    await expect(heal).toHaveAttribute('title','1: Light Healing');
    await expect(shift).toHaveAccessibleName('Shift + 1: Intense Healing');
    await fits(bar);
    await shot('rest');
    await heal.hover();
    await cast('exura', () => page.mouse.down());
    await expect(heal).toHaveAttribute('data-pressed','true');
    await expect(heal).toHaveAttribute('data-cooling','true');
    await shot('pressed',true);
    await page.mouse.up();
    await shot('released');
    await expect(heal).toHaveAttribute('data-fresh','true');
    await shot('ready');
    await page.keyboard.press('r');
    await expect(heal).toHaveAttribute('data-words','exura gran');
    await expect(shift).toHaveAttribute('data-words','exura gran');
    await shot('second-set');
    await cast('exura gran', () => page.keyboard.press('1'));
    await shot('key',true);
    await page.keyboard.press('r');
    await expect(heal).toHaveAttribute('data-words','exura');
    await expect(shift).toHaveAttribute('data-words','exura gran');
    await page.mouse.move(1,1);
    await expect(page.locator('.gp-popup,.action-bar [data-cooling=true]')).toHaveCount(0,{timeout:10000});
    await page.waitForFunction(() => !window.jameraChat.manager.speechBubbles.length);
    await stillPicture(page);
    await shot('first-set');

    const editor = page.getByRole('dialog',{name:'Hotkeys',exact:true});
    for (const [place,button,label] of [['Digit5','left','5: Empty'],['Shift+Digit1','right','Shift + 1: Intense Healing']]) {
      const before = await shot('before-' + button);
      await key(place).hover();
      await page.mouse.down({button});
      await shot('down-' + button,true);
      await page.mouse.up({button});
      await expect(editor).toBeVisible();
      const chosen = editor.locator('.key-board [aria-pressed=true]');
      await expect(chosen).toHaveAccessibleName(label);
      await expect(chosen).toBeFocused();
      await shot('open-' + button);
      if (button === 'left') await page.keyboard.press('Escape');
      else await editor.getByRole('button',{name:'Close',exact:true}).click();
      await expect(editor).toHaveCount(0);
      await page.mouse.move(1,1);
      await waitForBounces(page);
      await expect.poll(async () => differentPixels(page,before,await page.screenshot()),{timeout:10000}).toBeLessThan(20);
      await shot('closed-' + button);
    }

    await cast('exura gran', () => page.keyboard.press('Shift+1'));
    await shot('shift-key',true);
    const field = page.locator('.quick-chat.strip input');
    await field.fill('draft');
    await cast('utevo lux', () => key('Digit3').click());
    await expect(field).toBeFocused();
    await expect(field).toHaveValue('draft');
    await shot('chat');
    await page.keyboard.press('Escape');
    await expect(shift).toHaveAttribute('data-cooling','false');
    const frame = await bar.boundingBox();
    await cast('exura gran', () => shift.tap());
    await expect(html).toHaveClass(/touch-input/);
    await expect(ring.locator('.touch-attack')).toBeVisible();
    await shot('finger');
    expect(await bar.boundingBox()).toEqual(frame);
    await fits(bar);
    await cast('exura', () => ring.locator('ul.on [data-key=cross]').tap());
    await shot('ring-cast');
    await page.mouse.move(10,10);
    await expect(ring).toBeHidden();
    await shot('mouse-again');
    await cast('exana pox', () => key('Digit2').tap());
    await expect(ring).toBeVisible();
    await shot('finger-again');
    await page.keyboard.press('Shift');
    await expect(ring).toBeHidden();
    await shot('keyboard-again');
    expect(await bar.boundingBox()).toEqual(frame);

    const chase = bar.locator('.chase'), secure = bar.locator('.secure');
    for (const [button,name] of [[chase,'chase'],[secure,'secure']]) {
      const before = await button.getAttribute('aria-pressed');
      await button.click();
      await expect(button).toHaveAttribute('aria-pressed',String(before !== 'true'));
      await shot(name);
      await button.click();
      await expect(button).toHaveAttribute('aria-pressed',before);
    }
    expect(await bar.boundingBox()).toEqual(frame);

    await page.locator('.game-menu-btn').click();
    await shot('menu');
    await page.locator('.game-menu-pane').getByRole('button',{name:'Settings',exact:true}).click();
    await page.getByRole('tab',{name:'Display'}).click();
    await choose(page.getByRole('group',{name:'World',exact:true}),'Fill the screen');
    await shot('fill-setting');
    await page.getByRole('button',{name:'Close settings'}).click();
    await expect(html).toHaveClass(/fill-world/);
    await expect(bar).toHaveCSS('border-top-width','0px');
    await shot('fill');
    await fits(bar);
  });
});

for (const [device,width,height] of [['computer-pad',1280,720],['phone',390,844],['phone',844,390],['phone-pad',844,390],['tv',1920,1080]]) {
  test.describe(device + ' at ' + width, () => {
    const phone = device.startsWith('phone');
    test.use({viewport:{width,height},hasTouch:phone,isMobile:phone});
    test('keeps its own hotkeys', async ({page}) => {
      const {shot} = await play(page,device);
      const ring = page.locator('.touch-hotkeys'), bar = page.locator('.action-bar');
      const pad = device !== 'phone';
      if (pad && device !== 'tv') {
        await press(page,4);
        await expect(page.locator('html')).toHaveClass(/pad-input/);
        await press(page,4,false);
      }
      const keys = pad ? page.locator('.controller-hud') : ring;
      await expect(keys).toBeVisible();
      await expect(ring).toBeVisible({visible:!pad});
      if (!pad) await expect(ring.locator('.touch-attack')).toBeVisible();
      await expect(bar).toBeHidden();
      await shot('rest');
      const touch = !pad && await page.context().newCDPSession(page);
      for (const round of [1,2]) {
        const slot = keys.locator('ul.on [data-key=cross]');
        if (pad) await press(page,0);
        else {
          const b = await slot.boundingBox();
          await touch.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:b.x+b.width/2,y:b.y+b.height/2}]});
        }
        await expect(slot).toHaveAttribute('data-pressed','true');
        await expect(bar).toBeHidden();
        await shot('pressed-' + round,true);
        if (pad) await press(page,0,false);
        else await touch.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
        await expect(slot).toHaveAttribute('data-pressed','false');
        await expect(bar).toBeHidden();
        await shot('released-' + round);
      }
    });
  });
}
