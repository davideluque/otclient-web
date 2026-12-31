import { expect, test } from '@playwright/test';
import { fakeController, press, select, tap } from './controller-flow.mjs';
import { differentPixels, hideMetricValues, stillPicture } from './lib/pictures.mjs';
import { waitForBounces } from './lib/pressBounce.mjs';
import { mockAssets } from './mock-assets.mjs';

const rat = 0x40000001, body = 118;
test.setTimeout(180_000);

for (const device of ['mouse', 'phone', 'controller']) test.describe(device, () => {
  const phone = device === 'phone', pad = device === 'controller';
  test.use({ viewport: phone ? {width:390,height:844} : {width:1280,height:720}, hasTouch:phone, isMobile:phone });

  test('push from the map and the creature menu', async ({page}) => {
    if (pad) await page.addInitScript(fakeController);
    const sent = [];
    let server, client, held;
    await page.routeWebSocket(/\/game(\?|$)/, route => {
      client = route;
      server = route.connectToServer();
      route.onMessage(frame => {
        if (Buffer.isBuffer(frame)) {
          sent.push(frame);
          // Keep the reply until the picture of the waiting frame is taken, even on a slow renderer.
          if (frame[2] === 0x78 && frame.readUInt16LE(8) === 0x63) held = [];
        }
        server.send(frame);
      });
      server.onMessage(frame => { if (held) held.push(frame); else route.send(frame); });
    });
    for (const [file,body] of Object.entries(mockAssets)) await page.route('**/assets/*/' + file,r => r.fulfill({body}));
    await page.goto('/play.html?autologin=0&telemetry=0&' + (pad ? 'tv=1' : 'tv=0&gamepad=0'));
    if (pad) {
      await page.waitForFunction(() => window.padPolls > 2);
      await tap(page,9);
    }
    const choose = el => phone ? el.tap() : el.click();
    await page.getByLabel('Account number',{exact:true}).fill('1');
    await page.getByLabel('Password',{exact:true}).fill('1');
    await choose(page.getByRole('button',{name:'Log in'}));
    await choose(page.locator('.characters button').first());
    await page.waitForFunction(() => window.jameraWorld?.getTile(100,100,7) && window.jameraPixi?.stage.children.length);
    const words = 'fixture push';
    server.send(Buffer.from([4 + words.length,0,0x96,1,words.length,0,...Buffer.from(words)]));
    await page.waitForFunction(id => window.jameraWorld.getTile(99,100,7).items.some(i => i.id === id),body);
    await expect(page.locator('.game-message-overlay .message,.login-backdrop')).toHaveCount(0,{timeout:15_000});
    await page.addStyleTag({content:hideMetricValues});
    await page.evaluate(() => document.fonts.ready);
    await waitForBounces(page);
    sent.length = 0;
    let step = 0;
    const shot = name => page.screenshot({path:'test-results/final/push-' + device + '-' + String(++step).padStart(2,'0') + '-' + name + '.png'});
    const tile = (dx,dy) => page.evaluate(([dx,dy]) => {
      const px = key => parseFloat(document.documentElement.style.getPropertyValue(key));
      return {x:px('--player-x') + dx*px('--world-tile'), y:px('--player-y') + dy*px('--world-tile')};
    },[dx,dy]);
    const sheet = page.locator('.action-sheet'), targets = page.locator('.push-target');
    const pending = page.locator('.push-pending'), drop = page.locator('.world-item-drop');
    const moves = () => sent.filter(p => p[2] === 0x78).map(p => [...p.subarray(3)]);
    async function checkMenu() {
      await expect(sheet).toBeInViewport({ratio:.99});
      const buttons = sheet.locator('.gp-list button');
      const labels = await buttons.allTextContents();
      expect(labels.indexOf('Push')).toBeGreaterThan(0);
      expect(labels.indexOf('Push')).toBe(labels.indexOf('Follow') + 1);
      expect(await buttons.evaluateAll(list => list.every((el,i) =>
        !i || list[i-1].getBoundingClientRect().bottom <= el.getBoundingClientRect().top))).toBe(true);
      await shot('menu');
    }
    const closed = async () => {
      await expect(page.locator('.push-target,.push-pending,.push-dragging,.world-item-drop,.world-item-drag,.use-with-hint,.use-with-aim,.action-sheet,.battle-pick,.battle-list .marked,.battle-list .targeted,.battle-list .followed')).toHaveCount(0);
      expect(sent.filter(p => [0xa1,0xa2,0x82,0x83,0x8c,0x64,0x65,0x66,0x67,0x68,0x6a,0x6b,0x6c,0x6d].includes(p[2]))).toEqual([]);
      expect(await page.evaluate(() => !!window.jameraPixi.stage.children[0].getChildByLabel('Push target'))).toBe(false);
    };
    async function cancelled(before) {
      await closed();
      await waitForBounces(page);
      await expect.poll(async () => differentPixels(page,before,await page.screenshot())).toBeLessThan(100);
      await shot('cancelled');
      expect(moves()).toHaveLength(pushes);
    }
    const position = () => page.evaluate(id => {
      const c = window.jameraWorld.getCreature(id);
      return [c.x,c.y];
    },rat);
    let pushes = 0;
    async function answer(x,y,tx,ty,refused = false) {
      await expect(pending).toHaveAttribute('data-position',[x,y,7].join());
      await expect(targets).toHaveCount(0);
      await shot('waiting');
      const count = ++pushes;
      await expect.poll(() => moves().length).toBe(count);
      expect(moves().at(-1)).toEqual([x,0,y,0,7,0x63,0,1,tx,0,ty,0,7,1]);
      for (const frame of held) client.send(frame);
      held = null;
      if (refused) {
        await expect(page.locator('.game-message-overlay .answer')).toHaveText('You cannot move this object.');
        expect(await position()).toEqual([99,101]);
      } else {
        await expect.poll(position).toEqual([tx,ty]);
        await page.waitForTimeout(1100); // The step finishes drawing after the server changes the tile.
      }
      await closed();
      await shot(refused ? 'refused' : 'moved');
    }
    await closed();
    await shot('rest');

    if (pad) {
      const ring = () => page.evaluate(() => {
        const r = window.jameraPixi.stage.children[0].getChildByLabel('Push target');
        return r && [r.x / 32,r.y / 32];
      });
      async function aim() {
        await press(page,11);
        await shot('r3-down');
        await expect(page.locator('.battle-pick')).toBeVisible();
        await press(page,11,false);
        await expect(page.locator('.battle-list .marked')).toContainText('Rat');
        await shot('battle');
        await tap(page,2);
        await checkMenu();
        await select(page,'.action-sheet','Push');
        await expect(page.locator('.use-with-aim')).toContainText('Push Rat where?');
        await expect(targets.first()).toBeVisible();
        await shot('aim');
      }
      await aim();
      expect(await ring()).toEqual([100,103]);
      await tap(page,14);
      expect(await ring()).toEqual([99,103]);
      await shot('left');
      await tap(page,0);
      await answer(100,102,99,103);
      await waitForBounces(page);
      await stillPicture(page);
      const before = await shot('before-cancel');
      await aim();
      await tap(page,1);
      await cancelled(before);
      return;
    }

    const cdp = phone && await page.context().newCDPSession(page);
    const touch = (type,point) => cdp.send('Input.dispatchTouchEvent',{type,touchPoints:point ? [point] : []});
    async function drag(from,to,creature = true) {
      if (phone) await touch('touchStart',from);
      else { await page.mouse.move(from.x,from.y); await page.mouse.down(); }
      await shot('pressed');
      if (phone) await touch('touchMove',to);
      else await page.mouse.move(to.x,to.y,{steps:5});
      await expect(drop).toBeVisible();
      await expect(page.locator('.world-item-drag')).toHaveCount(creature ? 0 : 1);
      if (phone) {
        await expect(targets).toHaveCount(8);
        await expect(drop).toHaveAttribute('data-position','99,102,7');
      } else if (creature) {
        await expect(targets).toHaveCount(0);
        await expect(page.locator('body > canvas')).toHaveCSS('cursor','crosshair');
      }
      await shot(creature ? 'drag' : 'body-drag');
      if (phone) await touch('touchEnd'); else await page.mouse.up();
    }
    async function menu(point) {
      if (phone) {
        await touch('touchStart',point);
        await shot('holding');
        await expect(sheet).toBeVisible();
        await touch('touchEnd');
      } else await page.mouse.click(point.x,point.y,{button:'right'});
      await expect(sheet).toBeVisible();
    }
    async function aim(point) {
      await menu(point);
      await checkMenu();
      await choose(sheet.getByRole('button',{name:'Push',exact:true}));
      await expect(sheet).toHaveCount(0);
      await expect(targets.first()).toBeVisible();
      await expect(page.getByRole('button',{name:'Cancel push'})).toBeInViewport();
      await shot('aim');
    }
    await drag(await tile(0,2),await tile(-1,2));
    await answer(100,102,99,102);
    await aim(await tile(-1,2));
    const next = await tile(-1,1);
    if (phone) await page.touchscreen.tap(next.x,next.y); else await page.mouse.click(next.x,next.y);
    await answer(99,102,99,101);
    await waitForBounces(page);
    await stillPicture(page);
    const before = await shot('before-cancel');
    await aim(next);
    if (phone) await page.getByRole('button',{name:'Cancel push'}).tap();
    else await page.keyboard.press('Escape');
    await cancelled(before);
    if (phone) return;

    await drag(await tile(0,-1),await tile(1,-1));
    await answer(100,99,101,99,true);
    const corpse = await tile(-1,0);
    await menu(corpse);
    await expect(sheet.getByRole('button',{name:'Move',exact:true})).toBeVisible();
    await expect(sheet.getByRole('button',{name:'Pick up'})).toHaveCount(0);
    await shot('body-menu');
    await page.keyboard.press('Escape');
    await expect(sheet).toHaveCount(0);
    await shot('body-closed');
    await drag(corpse,await tile(-3,0),false);
    await page.waitForFunction(id => window.jameraWorld.getTile(97,100,7).items.some(i => i.id === id),body);
    await closed();
    await shot('body-moved');
    await page.mouse.click(next.x,next.y);
    await expect.poll(() => sent.filter(p => p[2] === 0xa1).map(p => p.readUInt32LE(3))).toEqual([rat]);
    await shot('short-click');
  });
});
