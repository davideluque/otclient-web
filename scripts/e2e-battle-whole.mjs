import {expect, test} from '@playwright/test';
import {waitForBounces} from './lib/pressBounce.mjs';
import {differentPixels, hideMetricValues} from './lib/pictures.mjs';
import {mockAssets} from './mock-assets.mjs';

test.use({hasTouch:true, isMobile:true, userAgent:'Mozilla/5.0 (Linux; Android) Mobile'});

const button = (where, name) => where.getByRole('button',{name,exact:true});
const overlaps = (a,b) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

async function box(el) {
  await expect(el).toBeInViewport({ratio:.999});
  const rect = await el.boundingBox(), view = el.page().viewportSize();
  expect(rect.x, String(el)).toBeGreaterThanOrEqual(0);
  expect(rect.y, String(el)).toBeGreaterThanOrEqual(0);
  expect(rect.x + rect.width, String(el)).toBeLessThanOrEqual(view.width);
  expect(rect.y + rect.height, String(el)).toBeLessThanOrEqual(view.height);
  return rect;
}

for (const [width,height,rows] of [[390,844,3],[390,664,2],[844,390,2],[667,375,1]]) test('whole battle list at ' + width + 'x' + height, async ({page,browserName},info) => {
  test.setTimeout(180_000);
  await page.setViewportSize({width,height});
  const attacks = [];
  // These monsters live only in the mock world below. Record the packets without adding the mock's "Target" replies to the chat picture.
  await page.routeWebSocket(/\/game(\?|$)/, route => {
    const server = route.connectToServer();
    route.onMessage(message => {
      if (Buffer.isBuffer(message) && message.length === 7 && message[2] === 0xa1) attacks.push(message.readUInt32LE(3));
      else server.send(message);
    });
  });
  for (const [file,body] of Object.entries(mockAssets)) await page.route('**/assets/760/' + file,r => r.fulfill({body}));
  await page.goto('/play.html?autologin=0&telemetry=0');
  await button(page,'Not working? Play in the browser.').tap();
  await page.getByLabel('Account number',{exact:true}).fill('1');
  await page.getByLabel('Password',{exact:true}).fill('mock');
  await button(page,'Log in').tap();
  await page.locator('.characters button').tap();
  await page.waitForFunction(() => window.jameraWorld?.playerCreatureId && window.jameraPixi?.canvas.isConnected && !document.querySelector('.login-backdrop'));
  await expect(page.locator('html')).not.toHaveClass(/tv-layout/);
  if (await page.locator('.quick-chat').isVisible()) await page.locator('.chat-open-btn').tap();
  await page.evaluate(() => {
    const w = window.jameraWorld, me = w.getCreature(w.playerCreatureId);
    for (const id of w.creatures.keys()) if (id !== me.id) w.creatures.delete(id);
    for (let i = 0; i < 12; i++) {
      const id = 0x40000100 + i;
      w.creatures.set(id,{...me,id,name:'Rat ' + (i + 1),x:w.playerX + 1 + i % 4,y:w.playerY - 1 + Math.floor(i/4),
        health:90 - i*5,skull:undefined,shield:undefined,fromX:undefined,fromY:undefined,lastMoveAt:undefined});
    }
    w.creatureRevision++;
    w.onChange?.();
  });
  await page.locator('.game-menu-btn').tap();
  await button(page.locator('.game-menu-pane'),'Battle').tap();
  const list = page.locator('.battle-list'), entries = list.locator('.entries'), creatures = entries.locator('.entry');
  const more = list.locator('button.rest'), cross = button(list,'Close battle list'), inventory = page.locator('.inventory-page');
  const cdp = browserName === 'chromium' && await page.context().newCDPSession(page);
  const touch = (type,point) => cdp.send('Input.dispatchTouchEvent',{type,touchPoints:point ? [point] : []});
  let step = 0;
  async function picture(name, style) {
    const shot = await page.screenshot({style, path:info.outputPath(String(++step).padStart(2,'0') + '-' + name + '.png')});
    if (await inventory.isVisible()) {
      await expect(list).toBeHidden();
      expect(overlaps(await box(inventory),await box(page.locator('.hud')))).toBe(false);
      return shot;
    }
    const panel = await box(list);
    const controls = ['.hud','.minimap','.joystick','.game-menu-btn','.menu-quick-btn.backpack','.chat-open-btn','.touch-attack'];
    const keys = page.locator('.touch-hotkeys ul.on li');
    await expect(keys).toHaveCount(6);
    for (const other of [...controls.map(selector => page.locator(selector)),...await keys.all(),
      ...await page.locator('.menu-quick-btn.inventory:visible,.touch-set:visible,body > .combat-buttons button:visible,.inventory-page:visible,.quick-chat:visible').all()]) {
      expect(overlaps(panel,await box(other)), name + ' covers ' + other).toBe(false);
    }
    return shot;
  }
  async function press(el,name) {
    const rect = await box(el), x = rect.x + rect.width/2, y = rect.y + rect.height/2;
    if (cdp) await touch('touchStart',{x,y});
    else { await page.mouse.move(x,y); await page.mouse.down(); }
    await picture(name + '-pressed');
    await box(el); // Even the enlarged button must fit while held.
    // Compare its exact layout under the finger without the bounce, before release can hide it.
    const held = await el.evaluate(button => {
      const effect = button.getAnimations().find(a => a.id === 'press-bounce')?.effect;
      if (effect) effect.target = null;
      const {x,y,width,height} = button.getBoundingClientRect();
      if (effect) effect.target = button;
      return {x,y,width,height};
    });
    expect(held).toEqual(rect);
    if (cdp) await touch('touchEnd');
    else await page.mouse.up();
    await waitForBounces(page);
  }
  async function opened(name) {
    await expect(list).toHaveClass(/whole/);
    await expect(list.locator('.battle-title')).toHaveText('Battle · 12',{useInnerText:true});
    await expect(more).toBeHidden();
    await expect(creatures).toHaveCount(12);
    await expect(page.locator('.action-sheet,.inventory-page:visible')).toHaveCount(0);
    expect(overlaps(await box(cross),await box(entries))).toBe(false);
    expect(await creatures.evaluateAll(rows => rows.every(el => el.offsetHeight >= 44))).toBe(true);
    await picture(name);
  }

  await expect(creatures).toHaveCount(12);
  await expect(more).toHaveText((12 - rows) + ' more ›');
  expect((await box(more)).height).toBe(44);
  expect((await box(entries)).height).toBe(rows * 44);
  await page.evaluate(() => document.fonts.ready);
  const order = await creatures.allTextContents();
  await page.waitForTimeout(1000); // Let the minimap paint and the health bars settle after login.
  // Hold the moving world still for the two full-screen pictures.
  await page.evaluate(() => window.jameraPixi.ticker.stop());
  const before = await picture('rest', hideMetricValues);
  await press(more,'more');
  await opened('open');
  expect(attacks).toEqual([]);
  const head = await box(cross), area = await box(entries), last = creatures.last();
  const id = Number(await last.getAttribute('data-id'));
  const point = t => ({x:area.x + area.width/2,y:area.y + area.height*t});
  for (let i = 0; i < 6 && await entries.evaluate(el => el.scrollTop + el.clientHeight < el.scrollHeight - 1); i++) {
    if (cdp) {
      await touch('touchStart',point(.9));
      for (let n = 1; n <= 8; n++) { await touch('touchMove',point(.9 - n*.1)); await page.waitForTimeout(16); }
      await touch('touchEnd');
    } else {
      await page.mouse.move(point(.5).x,point(.5).y);
      await page.mouse.wheel(0,area.height);
    }
    await page.waitForTimeout(250);
  }
  await box(last);
  expect(await box(cross)).toEqual(head);
  await picture('last');
  expect(attacks).toEqual([]);
  await last.tap();
  await expect.poll(() => attacks).toEqual([id]);
  const target = list.locator('.targeted');
  await expect(target).toHaveAttribute('data-id',String(id));
  await expect(creatures.first()).toHaveAttribute('data-id',String(id));
  await opened('attacking');
  // Stop the attack so that the comparison includes the same creatures and frames.
  await target.tap();
  await expect.poll(() => attacks).toEqual([id,0]);
  await expect(target).toHaveCount(0);
  await expect(creatures).toHaveText(order);
  await picture('stopped');
  await press(cross,'cross');
  await expect(cross).toBeHidden();
  await expect(more).toHaveText((12 - rows) + ' more ›');
  await expect(page.locator('.touch-hotkeys [data-pressed=true],.touch-attack[data-fighting=true],.battle-list :active')).toHaveCount(0);
  // The browser can draw the edge of a round button a shade differently: a few single pixels are no change.
  expect(await differentPixels(page,before,await picture('closed', hideMetricValues))).toBeLessThan(20);
  await page.evaluate(() => window.jameraPixi.ticker.start());

  await press(more,'again');
  await opened('second');
  await page.setViewportSize({width:height,height:width});
  await page.waitForFunction(upright => document.documentElement.classList.contains('phone-upright') === upright, width > height);
  // Only where the open chat leaves room for less than two rows the short list comes back.
  if (height === 375) {
    await expect(cross).toBeHidden();
    await expect(creatures.first()).toBeInViewport({ratio:.999});
    await picture('turned');
  } else await opened('turned');
  // Beside the whole list a narrow phone has no room for the button.
  const own = page.locator('.menu-quick-btn.inventory');
  if (await own.isVisible()) await press(own,'inventory'); else await page.keyboard.press('i');
  await expect(inventory).toBeVisible();
  await expect(cross).toBeHidden();
  await expect(list).not.toHaveClass(/whole/);
  await picture('inventory');
  await press(button(inventory,'Close inventory'),'inventory-cross');
  await expect(more).toBeVisible();
  await expect(creatures.first()).toBeInViewport({ratio:.999});
  // Where the open chat leaves room for one creature only, the button is there again when it closes.
  await page.waitForTimeout(700);
  if (await more.isDisabled()) {
    await expect(page.locator('.quick-chat')).toBeVisible();
    await press(page.locator('.chat-open-btn'),'chat');
  }
  await expect(more).toBeEnabled();
  await press(more,'from-inventory');
  await opened('battle-again');
  await page.evaluate(() => {
    const w = window.jameraWorld;
    for (const id of w.creatures.keys()) if (id !== w.playerCreatureId) w.creatures.delete(id);
    w.creatureRevision++;
    w.onChange?.();
  });
  await expect(list.locator('.empty')).toBeVisible();
  await expect(cross).toBeHidden();
  await picture('empty');
  expect(attacks).toEqual([id,0]);
});
