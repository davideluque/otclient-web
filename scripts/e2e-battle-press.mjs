import { expect, test } from '@playwright/test';
import { mockAssets } from './mock-assets.mjs';

for (const touch of [false, true]) {
  test.describe(touch ? 'phone' : 'desktop', () => {
    test.use({viewport: touch ? {width:390, height:844} : {width:1280, height:720},
      hasTouch:touch, isMobile:touch});

    test('a Battle press survives a visible health update', async ({page, context}) => {
      const rat = 0x40000001;
      const attacks = [];
      let sendHealth;
      await page.routeWebSocket(/\/game(\?|$)/, route => {
        const server = route.connectToServer();
        route.onMessage(message => {
          if (Buffer.isBuffer(message) && message.length === 7 && message[2] === 0xa1)
            attacks.push(message.readUInt32LE(3));
          server.send(message);
        });
        // A normal creature-health message makes the next Battle refresh observable.
        sendHealth = () => route.send(Buffer.from([6, 0, 0x8c, 1, 0, 0, 0x40, 73]));
      });
      for (const [file, body] of Object.entries(mockAssets))
        await page.route('**/assets/760/' + file, route => route.fulfill({body}));
      await page.goto('/play.html?tv=0&autologin=0&telemetry=0&proxy=ws://127.0.0.1:18090');
      await page.getByLabel('Account number',{exact:true}).fill('58501');
      await page.getByLabel('Password', {exact:true}).fill('mock');
      await page.getByRole('button', {name:'Log in'}).click();
      await page.getByRole('button', {name:/Trinity/}).click();
      await expect(page.locator('.hud')).toBeVisible();
      if (!await page.locator('.battle-list').isVisible()) {
        await page.locator('.game-menu-btn').click();
        await page.getByRole('button', {name:'Battle', exact:true}).click();
      }
      const row = page.locator('.battle-list .entry').filter({hasText:'Rat'});
      await expect(row).toBeVisible();
      const point = await row.locator('.name').evaluate(name => {
        const box = name.getBoundingClientRect();
        // This part of the name is exposed even when the minimap overlaps its left side.
        return {x:box.right - 4, y:box.y + box.height / 2};
      });
      await expect.poll(() => page.evaluate(({x,y}) =>
        document.elementFromPoint(x,y)?.closest('.entry')?.getAttribute('data-id'), point)).toBe(String(rat));
      // A finger that stays for half a second opens the menu. On a busy machine the message below takes longer than that.
      if (touch) await page.evaluate(() => {
        const later = window.setTimeout;
        window.setTimeout = (run, ms, ...rest) => ms === 500 ? 0 : later(run, ms, ...rest);
      });
      const cdp = touch ? await context.newCDPSession(page) : null;
      if (cdp) await cdp.send('Input.dispatchTouchEvent', {type:'touchStart', touchPoints:[point]});
      else {
        await page.mouse.move(point.x, point.y);
        await page.mouse.down();
      }
      try {
        sendHealth();
        await expect(row.locator('.fill')).toHaveAttribute('style', /width: 73%/);
      } finally {
        if (cdp) await cdp.send('Input.dispatchTouchEvent', {type:'touchEnd', touchPoints:[]});
        else await page.mouse.up();
      }
      await expect.poll(() => attacks).toEqual([rat]);
      await expect(row).toHaveClass(/targeted/);
      if (touch) await page.touchscreen.tap(point.x, point.y);
      else await page.mouse.click(point.x, point.y);
      await expect.poll(() => attacks).toEqual([rat, 0]);
    });
  });
}

test('a changing skull marker keeps the press on the same Battle creature', async ({page}) => {
  await page.setViewportSize({width:920, height:700});
  await page.route('**/battle-press-fixture.html', route => route.fulfill({
    contentType:'text/html', body:'<!doctype html><body></body>',
  }));
  await page.goto('/battle-press-fixture.html');
  await page.evaluate(async () => {
    const {createBattleList} = await import('/src/lib/battleList.ts');
    window.battleSelections = [];
    const list = createBattleList({onSelect:id => window.battleSelections.push(id)});
    const rat = {id:7, name:'Rat', healthPercent:100, targeted:false};
    list.setEntries([{...rat, skull:'Red'}]);
    window.clearBattleSkull = () => list.setEntries([rat]);
  });
  const marker = page.locator('.battle-list .markers');
  await expect(marker).toContainText('Red');
  const height = () => page.locator('.battle-list .entry').evaluate(row => row.getBoundingClientRect().height);
  const box = await marker.boundingBox(), before = await height();
  const point = {x:Math.round(box.x + box.width / 2), y:Math.round(box.y + box.height / 2)};
  await page.mouse.move(point.x, point.y);
  await page.mouse.down();
  await page.evaluate(() => window.clearBattleSkull());
  await expect(marker).toHaveCount(0);
  expect(await height()).toBe(before);
  // Only test a release that still lands on the original creature.
  expect(await page.evaluate(({x,y}) =>
    document.elementFromPoint(x,y)?.closest('.entry')?.getAttribute('data-id'), point)).toBe('7');
  await page.mouse.up();
  expect(await page.evaluate(() => window.battleSelections)).toEqual([7]);
});

test.describe('moving rows under a held touch', () => {
  test.use({viewport:{width:667, height:375}, hasTouch:true, isMobile:true});

  for (const [name, after, expected] of [
    ['reorder', ['wolf', 'rat'], [7]],
    ['removal', ['wolf'], []],
  ]) {
    test(`a touch selects the pressed Battle creature after ${name}`, async ({page, context}) => {
      await page.route('**/battle-press-fixture.html', route => route.fulfill({
        contentType:'text/html', body:'<!doctype html><body></body>',
      }));
      await page.goto('/battle-press-fixture.html');
      await page.evaluate(async (after) => {
        const {createBattleList} = await import('/src/lib/battleList.ts');
        window.battleSelections = [];
        const list = createBattleList({onSelect:id => window.battleSelections.push(id)});
        const all = {
          rat:{id:7, name:'Rat', healthPercent:100, targeted:false},
          wolf:{id:9, name:'Wolf', healthPercent:100, targeted:false},
        };
        list.setEntries([all.rat, all.wolf]);
        window.refreshBattle = () => list.setEntries(after.map(key => all[key]));
      }, after);
      const box = await page.locator('.battle-list [data-id="7"]').boundingBox();
      const point = {x:Math.round(box.x + box.width / 2), y:Math.round(box.y + box.height / 2)};
      const cdp = await context.newCDPSession(page);
      await cdp.send('Input.dispatchTouchEvent', {type:'touchStart', touchPoints:[point]});
      await page.evaluate(() => window.refreshBattle());
      await cdp.send('Input.dispatchTouchEvent', {type:'touchEnd', touchPoints:[]});
      expect(await page.evaluate(() => window.battleSelections)).toEqual(expected);
    });
  }
});

for (const touch of [false, true]) {
  test.describe(touch ? 'a finger on the Battle list' : 'a mouse button on the Battle list', () => {
    test.use({viewport:{width:667, height:375}, hasTouch:touch, isMobile:touch});

    test('holds every row in its place until it is released', async ({page, context}) => {
      await page.route('**/battle-press-fixture.html', route => route.fulfill({
        contentType:'text/html', body:'<!doctype html><body></body>',
      }));
      await page.goto('/battle-press-fixture.html');
      await page.evaluate(async () => {
        const [{bindBattleList}, {GameWorld}, {GameProtocol}] = await Promise.all(
          ['/src/lib/jamera/battleBinding.ts','/src/lib/GameWorld.ts','/src/lib/net/7.6/GameProtocol.ts'].map(file => import(file)));
        const creature = (id, name, x) => ({id, name, x, y:100, z:7, health:100});
        const rat = creature(0x40000001, 'Rat', 101), wolf = creature(0x40000002, 'Wolf', 103);
        const world = Object.assign(new GameWorld(new GameProtocol()), {
          playerCreatureId:1, playerX:100, playerY:100, playerZ:7, getAllCreatures:() => [rat, wolf],
        });
        const combat = {targetId:0, followId:0, attackTarget:id => { combat.targetId = id; }};
        bindBattleList(world, () => combat);
        window.battle = {combat, wolfComesNearer: () => { rat.x = 104; wolf.x = 101; wolf.health = 73; }};
      });
      const rows = page.locator('.battle-list .entry .name'), rat = page.locator('.battle-list .entry').filter({hasText:'Rat'});
      await expect(rows).toHaveText(['Rat','Wolf']);
      await page.evaluate(() => document.fonts.ready);
      const box = await rat.boundingBox();
      const point = {x:Math.round(box.x + box.width / 2), y:Math.round(box.y + box.height / 2)};
      const cdp = touch ? await context.newCDPSession(page) : null;
      if (cdp) await cdp.send('Input.dispatchTouchEvent', {type:'touchStart', touchPoints:[point]});
      else {
        await page.mouse.move(point.x, point.y);
        await page.mouse.down();
      }
      await page.evaluate(() => window.battle.wolfComesNearer());
      // The list was drawn again with the new places, and nobody moved.
      await expect(page.locator('.battle-list .entry').filter({hasText:'Wolf'}).locator('.fill')).toHaveAttribute('style', /width: 73%/);
      await expect(rows).toHaveText(['Rat','Wolf']);
      expect(await rat.boundingBox()).toEqual(box);
      if (cdp) await cdp.send('Input.dispatchTouchEvent', {type:'touchEnd', touchPoints:[]});
      else await page.mouse.up();
      expect(await page.evaluate(() => window.battle.combat.targetId)).toBe(0x40000001);
      // Released: the nearer wolf goes first as soon as the rat is no longer the target.
      await page.evaluate(() => { window.battle.combat.targetId = 0; });
      await expect(rows).toHaveText(['Wolf','Rat']);
    });
  });
}
