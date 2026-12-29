import {expect, test} from '@playwright/test';
import {carriedAssets} from './mock-assets.mjs';

// #1237. The bags of a phone in small windows, with the game in view.
test.use({hasTouch:true,isMobile:true});

const button = (where, name) => where.getByRole('button',{name,exact:true});

for (const [width,height] of [[320,568],[390,844],[568,320],[844,390]]) test('small bag windows at ' + width + 'x' + height, async ({page},info) => {
  test.setTimeout(120_000);
  await page.setViewportSize({width,height});
  const sent = [];
  let server;
  await page.routeWebSocket(/\/game(\?|$)/, route => {
    server = route.connectToServer();
    route.onMessage(message => {
      if (Buffer.isBuffer(message)) sent.push(message);
      server.send(message);
    });
  });
  const moves = () => sent.filter(message => message[2] === 0x78).length;
  const fixture = words => server.send(Buffer.from([4 + words.length,0,0x96,1,words.length,0,...Buffer.from(words)]));
  for (const [name,body] of Object.entries(carriedAssets)) await page.route('**/assets/760/' + name, r => r.fulfill({body}));
  await page.goto('/play.html?tv=0&autologin=0&telemetry=0&proxy=ws://127.0.0.1:18090');
  await page.getByLabel('Account number',{exact:true}).fill('1');
  await page.getByLabel('Password',{exact:true}).fill('1');
  await button(page,'Log in').tap();
  await page.getByRole('button',{name:/Trinity/}).tap();
  await page.waitForFunction(() => window.jameraWorld?.playerCreatureId && !document.querySelector('.login-backdrop'));
  if (await page.locator('.quick-chat').isVisible()) await page.locator('.chat-open-btn').tap();
  fixture('fixture inventory page');
  await page.waitForFunction(() => window.jameraWorld.getTile(101,100,7)?.items.some(item => item.id === 113));
  await page.waitForTimeout(500);

  const windows = page.locator('.container-pane.small .window'), names = windows.locator('.name');
  const backpack = page.locator('.menu-quick-btn.backpack'), sheet = page.locator('.action-sheet');
  const items = at => windows.nth(at).locator('.cell.filled');
  const cdp = await page.context().newCDPSession(page);
  const touch = (type, ...touchPoints) => cdp.send('Input.dispatchTouchEvent',{type,touchPoints});
  const middle = async locator => {
    const box = await locator.boundingBox();
    return {x:box.x + box.width/2,y:box.y + box.height/2};
  };
  let step = 0;
  /** Nothing the thumbs or the eyes need lies under a window. */
  async function look(name) {
    await page.waitForTimeout(100);
    await page.screenshot({path:info.outputPath(String(++step).padStart(2,'0') + '-' + name + '.png')});
    const problems = await page.evaluate(() => {
      const found = [], overlap = (a,b) => Math.min(a.right,b.right) - Math.max(a.left,b.left) > 1 && Math.min(a.bottom,b.bottom) - Math.max(a.top,b.top) > 1;
      const shown = selector => [...document.querySelectorAll(selector)].filter(el => el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden');
      const root = document.documentElement.style, px = key => parseFloat(root.getPropertyValue(key)), half = px('--world-tile') / 2;
      const others = shown('.joystick,.touch-hotkeys ul.on li,.touch-hotkeys > button:not([hidden]),.hud,.minimap,.game-menu-btn,.menu-quick-btn,.chat-open-btn,.body-row,body > .combat-buttons button')
        .map(el => [el.getAttribute('aria-label') || el.className,el.getBoundingClientRect()]);
      others.push(['the character',{left:px('--player-x') - half,right:px('--player-x') + half,top:px('--player-y') - half,bottom:px('--player-y') + half}]);
      const all = shown('.container-pane .window');
      for (const [i,el] of all.entries()) {
        const box = el.getBoundingClientRect();
        for (const [other,place] of [...others,...all.slice(i + 1).map(next => ['the other window',next.getBoundingClientRect()])]) if (overlap(box,place)) found.push('window ' + i + ' covers ' + other);
        if (box.left < 0 || box.top < 0 || box.right > innerWidth || box.bottom > innerHeight) found.push('window ' + i + ' sticks out');
        for (const part of el.querySelectorAll('.cell')) if (part.offsetWidth < 38) { found.push('small cells'); break; }
        for (const part of el.querySelectorAll('.head button')) {
          const at = part.getBoundingClientRect();
          if (at.height < 40 || at.width < 28) found.push('small button ' + part.getAttribute('aria-label'));
          if (at.left < box.left || at.right > box.right || !part.contains(document.elementFromPoint(at.x + at.width/2,at.y + at.height/2))) found.push('cannot reach ' + part.getAttribute('aria-label'));
        }
      }
      return found;
    });
    expect(problems,name).toEqual([]);
  }
  async function drag(from, to, name) {
    await touch('touchStart',from);
    // Sideways first: up and down a finger scrolls a bag that is longer than its window.
    for (const dx of [8,16,24]) await touch('touchMove',{x:from.x + dx,y:from.y});
    for (let i = 1; i <= 8; i++) await touch('touchMove',{x:from.x + (to.x - from.x)*i/8,y:from.y + (to.y - from.y)*i/8});
    await expect(page.locator('.world-item-drag')).toBeVisible();
    await page.screenshot({path:info.outputPath(String(++step).padStart(2,'0') + '-' + name + '.png')});
    await touch('touchEnd');
    await expect(page.locator('.world-item-drag')).toHaveCount(0);
  }
  const tile = dx => page.evaluate(dx => {
    const root = document.documentElement.style, px = name => parseFloat(root.getPropertyValue(name));
    return {x:px('--player-x') + dx*px('--world-tile'),y:px('--player-y')};
  },dx);

  await backpack.tap();
  await expect(items(0)).toHaveCount(3);
  await expect(page.locator('.inventory-page')).toHaveCount(0);
  await look('backpack');
  await items(0).nth(2).tap();
  await expect(names).toHaveText(['bag']);
  await look('bag');
  const inBag = await items(0).count();
  await items(0).last().tap();
  await expect(names).toHaveText(['inner bag']);
  await look('inner-bag');
  await button(windows,'Up').tap();
  await expect(names).toHaveText(['bag']);
  await button(windows,'Beside the backpack').tap();
  await expect(windows).toHaveCount(2);
  await expect(items(0)).toHaveCount(3);
  await expect(names.nth(1)).toHaveText('bag');
  await look('beside');

  const before = moves();
  await drag(await middle(items(0).nth(1)),await middle(windows.nth(1).locator('.cell').first()),'dragging');
  await expect(items(0)).toHaveCount(2);
  await expect(items(1)).toHaveCount(inBag + 1);
  expect(moves()).toBe(before + 1);
  await look('dropped');
  // The way up ends at the backpack that is open already.
  await button(windows.nth(1),'Up').tap();
  await expect(windows).toHaveCount(1);
  await look('one-backpack');
  // Held, a thing shows its menu, and no drag begins.
  await touch('touchStart',await middle(items(0).first()));
  await expect(sheet).toBeVisible();
  await touch('touchEnd');
  await sheet.locator('.cancel').tap();
  await expect(sheet).toHaveCount(0);

  // To the floor, and the bag that lies there opens beside the backpack.
  await drag(await middle(items(0).last()),await tile(1),'to-the-floor');
  await page.waitForFunction(() => window.jameraWorld.getTile(101,100,7).items.some(item => item.id === 106));
  await expect(items(0)).toHaveCount(1);
  const east = await tile(1);
  await page.touchscreen.tap(east.x,east.y);
  await expect(windows).toHaveCount(2);
  await expect(names.nth(1)).toHaveText('bag');
  await expect(page.locator('.inventory-page')).toHaveCount(0);
  await look('floor-bag');
  await backpack.tap();
  await expect(windows).toHaveCount(0);
  await expect(page.locator('body > .combat-buttons .chase')).toBeVisible();
  await look('closed');
});
