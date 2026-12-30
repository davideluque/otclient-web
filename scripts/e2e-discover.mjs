import { expect, test } from '@playwright/test';
import { fakeController, tap } from './controller-flow.mjs';
import { mockAssets } from './mock-assets.mjs';
import { waitForBounces } from './lib/pressBounce.mjs';

async function play(page, tv = false) {
  if (tv) await page.addInitScript(fakeController);
  const assets = { ...mockAssets, 'manifest.json': JSON.stringify({files:{dat:'Tibia.dat',spr:'Tibia.spr',otb:'items.otb'}}) };
  for (const [file, body] of Object.entries(assets)) await page.route('**/assets/860/' + file, route => route.fulfill({body}));
  await page.goto('/play.html?version=860&server=local&autologin=0&telemetry=0&tv=' + Number(tv));
  if (tv) { await page.waitForFunction(() => window.padPolls > 2); await tap(page, 9); }
  await page.getByLabel('Account name', {exact:true}).fill('mockaccount');
  await page.getByLabel('Password', {exact:true}).fill('mock');
  await page.getByRole('button', {name:'Log in'}).click();
  await page.locator('.characters .login-row').first().click();
  await page.waitForFunction(() => window.jameraWorld?.tileRevision && window.jameraPixi?.stage.children.length);
  await page.evaluate(async () => {
    const {InputPacket} = await import('/src/lib/net/common/InputPacket.ts');
    const {OutputPacket} = await import('/src/lib/net/common/OutputPacket.ts');
    const client = window.jameraClient, send = client.send.bind(client);
    window.reply = text => {
      const out = new OutputPacket();
      out.addU8(0x32); out.addU8(70); out.addString(text);
      client.getDispatcher().dispatch(new InputPacket(out.toArrayBuffer()));
    };
    window.requests = [];
    client.send = (packet, player) => {
      const input = new InputPacket(packet.toArrayBuffer());
      const op = input.getU8();
      if (op === 0x8f) window.requests.push([...packet.toUint8Array()]);
      if (op !== 0x32 || input.getU8() !== 70) return send(packet, player);
      const request = input.getString();
      window.requests.push(request);
      const es = request.endsWith(' es');
      const point = {town:'Mill Hill', weight:1, x:31, y:12, z:5, been:false, level:2};
      const points = [
        {...point, id:'sail', kind:'book', level:3, been:true, title:'The copper sail',
          nudge:es ? 'Busca el molino que gira sin viento.' : 'Find the mill that turns without wind.'},
        {...point, id:'echo', x:35, kind:'something', level:1},
        {...point, id:'kite', x:32, kind:'quest', alone:'maybe', played:true,
          nudge:es ? 'Sigue el hilo rojo hasta el tejado.' : 'Follow the red thread up to the roof.',
          warnings:['The stairs can be slippery.']},
        {...point, id:'ink', x:48, kind:'letter', town:'Thimble Wharf',
          nudge:es ? '¿Quién escribe con tinta verde?' : 'Who writes in green ink?'},
        {...point, id:'bells', x:34, kind:'npc', nudge:es ? 'Escucha las campanas.' : 'Listen for the bells.'},
        {...point, id:'shell', x:47, town:'Thimble Wharf', kind:'shell',
          nudge:es ? 'Mira debajo del bote.' : 'Look under the boat.'},
      ];
      const answer = request.startsWith('d1 list -')
        ? 'd1 page ' + JSON.stringify({rev:'a',next:null,total:points.length,langs:['en','es','zz'],points})
        : request === 'd1 hint echo 2'
          ? 'd1 reveal ' + JSON.stringify({id:'echo',level:2,been:false,nudge:'Read the <tiny> print.'})
          : request === 'd1 hint sail 3'
            ? 'd1 reveal ' + JSON.stringify({id:'sail',level:3,been:true,title:'The copper sail',part:1,parts:1,
              story:'The miller kept a breeze in a blue bottle. One still morning, a mouse tipped it over.\n\nThe sails have turned ever since.'})
            : null;
      if (window.requests.length === 1) window.firstPage = answer;
      else if (answer) queueMicrotask(() => window.reply(answer));
      return true;
    };
    await document.fonts.ready;
  });
}

for (const [width, height] of [[390,844], [320,568], [844,390], [1440,900]]) {
  const touch = width < 1000;
  test.describe(width + 'x' + height, () => {
    test.use({viewport:{width,height}, hasTouch:touch, isMobile:touch});
    test('Discover shares the offer channel with nearby loot', async ({page}) => {
      const press = locator => touch ? locator.tap() : locator.click();
      const menu = page.locator('.game-menu-btn'), pane = page.locator('.game-menu-pane.open');
      const entry = pane.getByRole('button', {name:'Discover', exact:true});
      const dialog = page.locator('.discover[role=dialog]');
      const shot = async name => {
        await waitForBounces(page);
        await page.evaluate(() => document.fonts.ready);
        expect(await dialog.locator('.gp-list').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
        if (touch) expect(await dialog.locator('button').evaluateAll(all => all.every(b => b.getBoundingClientRect().height >= 44))).toBe(true);
        await page.screenshot({path:'test-results/final/' + width + 'x' + height + '-' + name + '.png'});
      };
      await play(page);
      await page.evaluate(() => window.reply('can discover-v1 '));
      await press(menu);
      await expect(pane).toBeVisible();
      await expect(entry).toHaveCount(0);
      await page.keyboard.press('Escape');
      await expect(pane).toBeHidden();
      await page.evaluate(() => window.reply('can discover-v1'));
      await press(menu);
      await expect(entry).toBeVisible();
      await press(entry);
      await expect(dialog).toContainText('Loading…');
      await page.evaluate(() => window.reply(window.firstPage));
      await expect(dialog).toContainText('1 of 6 visited');
      await expect(dialog.getByText('Mill Hill')).toHaveCount(1);
      await expect(dialog).toContainText('played here');
      await expect(dialog).toContainText('The stairs can be slippery.');
      await expect(dialog).toContainText('Person');
      await expect(dialog).toContainText('You may be able to go alone.');
      await expect(dialog.locator('h3')).toHaveText(['Mill Hill', 'Thimble Wharf']);
      await expect(dialog).not.toContainText('zz');
      await shot('list');

      const before = await page.evaluate(() => window.jameraWorld.playerX);
      await page.keyboard.press('ArrowRight');
      const title = dialog.getByText('The copper sail');
      await press(title);
      const story = dialog.getByText(/The miller kept/);
      await expect(story).toBeInViewport();
      await shot('story');
      await press(title);
      await expect(story).toBeHidden();
      await press(dialog.getByText('Follow the red thread up to the roof.'));
      await expect(dialog.getByText('Go there to read the story.')).toBeVisible();
      await press(dialog.getByText('Give me a hint'));
      await expect(dialog.getByText('Read the <tiny> print.')).toBeVisible();
      await expect(dialog.locator('tiny')).toHaveCount(0);
      expect(await page.evaluate(() => window.jameraWorld.playerX)).toBe(before);
      await press(dialog.getByText('Español'));
      await expect(dialog).toContainText('Busca el molino que gira sin viento.');
      await expect(dialog).toContainText('Libro');
      await expect(dialog).toContainText('Dame una pista');
      await shot('spanish');
      await dialog.getByText('Mira debajo del bote.').scrollIntoViewIfNeeded();
      await expect(dialog.locator('.gp-title')).toBeInViewport({ratio:1});
      await expect(dialog.locator('.gp-close')).toBeInViewport({ratio:1});
      await page.keyboard.press('Escape');
      await expect(dialog).toBeHidden();
      await press(menu);
      await press(entry);
      await expect(dialog).toContainText('Libro');
      await press(dialog.locator('.gp-close'));
      await expect(dialog).toBeHidden();
      await press(menu);
      await press(entry);
      await expect(dialog).toContainText('Libro');
      await press(menu);
      await expect(dialog).toBeHidden();
      await expect(pane).toBeHidden();
      await page.keyboard.press('Alt+KeyQ');
      expect(await page.evaluate(() => window.requests)).toEqual([
        'd1 list -', 'd1 hint sail 3', 'd1 hint echo 2', 'd1 list - es', 'd1 list - es', 'd1 list - es', [0x8f, 2],
      ]);
      if (!touch) {
        await press(menu);
        await press(entry);
        await expect(dialog).toContainText('Libro');
        await page.evaluate(fakeController);
        await page.evaluate(() => window.dispatchEvent(Object.assign(new Event('gamepadconnected'), {gamepad:window.testPad})));
        await page.waitForFunction(() => window.padPolls > 2);
        await tap(page, 1); // The first press selects the newly connected controller.
        await expect(page.locator('html.pad-playing')).toHaveCount(1);
        await expect(dialog).toBeHidden();
        await tap(page, 9);
        await expect(pane).toBeVisible();
        await expect(entry).toHaveCount(0);
      }
    });
  });
}

test('Discover stays out of the TV menu even after an offer', async ({page}) => {
  await page.setViewportSize({width:1280, height:720});
  await play(page, true);
  await page.evaluate(() => window.reply('can discover-v1'));
  await tap(page, 9);
  const menu = page.locator('.game-menu-pane.open');
  await expect(menu).toBeVisible();
  await expect(menu.getByRole('button', {name:'Discover'})).toHaveCount(0);
  expect(await page.evaluate(() => window.requests)).toEqual([]);
});
