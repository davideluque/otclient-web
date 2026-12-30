/* global window, document, queueMicrotask */
import { expect, test } from '@playwright/test';
import { fakeController, tap } from './controller-flow.mjs';
import { mockAssets } from './mock-assets.mjs';
import { waitForBounces } from './lib/pressBounce.mjs';

async function play(page, pad = false, tv = pad) {
  if (pad) await page.addInitScript(fakeController);
  const assets = { ...mockAssets, 'manifest.json': JSON.stringify({files:{dat:'Tibia.dat',spr:'Tibia.spr',otb:'items.otb'}}) };
  for (const [file, body] of Object.entries(assets)) await page.route('**/assets/860/' + file, route => route.fulfill({body}));
  await page.goto('/play.html?version=860&server=local&autologin=0&telemetry=0&tv=' + Number(tv));
  if (pad) { await page.waitForFunction(() => window.padPolls > 2); await tap(page, 9); }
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
        {...point, id:'lamp', x:33, kind:'quest', alone:'no',
          nudge:es ? 'Alguien encendió una lámpara en el fondo del pozo seco, y desde entonces no se ha apagado.'
            : 'Somebody lit a lamp at the bottom of the dry well, and it has not gone out since.',
          warnings:es ? ['Lo que vive allí abajo mata a quien baja sin prepararse.', 'Necesitas una cuerda y una pala.',
            'Por debajo del nivel 40 no se abre la puerta.', 'Solo puedes hacerlo una vez.', 'Aquí nadie lo ha terminado todavía.']
            : ['What lives down there kills the unprepared.', 'You need a rope and a shovel.',
              'The door stays shut below level 40.', 'You can only do this once.', 'Nobody has finished it here yet.'],
          marks:['danger', 'tool', 'level', 'once', 'unplayed']},
        {...point, id:'echo', x:35, kind:'something', level:1,
          warnings:[es ? 'Aquí ha muerto gente.' : 'People have died here.'], marks:['danger']},
        {...point, id:'kite', x:32, kind:'quest', alone:'maybe', played:true,
          nudge:es ? 'Sigue el hilo rojo hasta el tejado.' : 'Follow the red thread up to the roof.',
          warnings:es ? ['Las escaleras pueden resbalar.', 'Lleva algo de comer para el gato.']
            : ['The stairs can be slippery.', 'Bring something for the cat to eat.']},
        {...point, id:'bells', x:34, kind:'npc', nudge:es ? 'Escucha las campanas.' : 'Listen for the bells.'},
        {...point, id:'ink', x:48, kind:'letter', town:'Thimble Wharf',
          nudge:es ? '¿Quién escribe con tinta verde?' : 'Who writes in green ink?'},
        {...point, id:'oars', x:46, kind:'quest', town:'Thimble Wharf', level:3, been:true, played:true, alone:'yes', title:'The seven oars',
          nudge:es ? 'Seis remos cuelgan en la pared. Hay siete ganchos.' : 'Six oars hang on the wall. There are seven hooks.',
          warnings:[es ? 'Necesitas la llave del cobertizo.' : 'You need the key to the boathouse.'], marks:['key']},
        {...point, id:'shell', x:47, town:'Thimble Wharf', kind:'shell',
          nudge:es ? 'Mira debajo del bote.' : 'Look under the boat.'},
      ];
      const answer = request.startsWith('d1 list -')
        ? 'd1 page ' + JSON.stringify({rev:'a',next:null,total:points.length,langs:['en','es','zz'],points})
        : request === 'd1 hint echo 2'
          ? 'd1 reveal ' + JSON.stringify({id:'echo',level:2,been:false,nudge:'Read the <tiny> print.',warnings:['People have died here.']})
          : request === 'd1 hint sail 3'
            ? 'd1 reveal ' + JSON.stringify({id:'sail',level:3,been:true,title:'The copper sail',part:1,parts:1,
              story:'The miller kept a breeze in a {blue bottle}. One still morning, a mouse tipped it over.\n\nThe sails have turned ever since.'
                + (window.longStory ? '\n\nRound and round they went, over the barley and the brook.'.repeat(40) + '\n\nThe very last line.' : '')})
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
      await expect(dialog).toContainText('2 of 8 visited');
      await expect(dialog.getByText('Mill Hill')).toHaveCount(1);
      await expect(dialog).toContainText('Person');
      // At a glance: deadly and alone or not. The sentences open with the place.
      const lamp = dialog.locator('.place', {hasText:'Somebody lit a lamp'}), kite = dialog.locator('.place', {hasText:'Follow the red thread'});
      await expect(lamp.locator('.facts')).toHaveText('QuestDeadly at low levelNeeds company');
      await expect(lamp).toContainText('5 things to know');
      await expect(lamp).not.toContainText('You need a rope');
      // A server without marks: its first warning stays in sight.
      await expect(kite.locator('.facts')).toHaveText('QuestCould be hard aloneThe stairs can be slippery.');
      await expect(kite).not.toContainText('for the cat');
      await expect(dialog.locator('h3')).toHaveText(['Mill Hill', 'Thimble Wharf']);
      await expect(dialog).not.toContainText('zz');
      await shot('list');

      const before = await page.evaluate(() => window.jameraWorld.playerX);
      await page.keyboard.press('ArrowRight');
      const title = dialog.getByText('The copper sail');
      await press(title);
      const story = dialog.getByText(/The miller kept/);
      await expect(story).toBeInViewport();
      await expect(story).toContainText('in a blue bottle. One');
      await expect(story.locator('.npc-word')).toHaveText('blue bottle');
      await shot('story');
      await press(title);
      await expect(story).toBeHidden();
      await press(dialog.getByText('Somebody lit a lamp'));
      await expect(lamp.locator('li')).toHaveText(['What lives down there kills the unprepared.', 'You need a rope and a shovel.',
        'The door stays shut below level 40.', 'You can only do this once.', 'Nobody has finished it here yet.']);
      await shot('warnings');
      await press(dialog.getByText('Follow the red thread up to the roof.'));
      // The place above closed, and the pressed one is still there from its first line.
      await expect(dialog.getByText('Follow the red thread up to the roof.')).toBeInViewport({ratio:1});
      await expect(kite.locator('li')).toHaveText(['The stairs can be slippery.', 'Bring something for the cat to eat.', 'Somebody has finished this here.']);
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
      await press(dialog.locator('.gp-close'));
      await expect(dialog).toBeHidden();
      await page.keyboard.press('Alt+KeyQ');
      expect(await page.evaluate(() => window.requests)).toEqual([
        'd1 list -', 'd1 hint sail 3', 'd1 hint echo 2', 'd1 list - es', 'd1 list - es', 'd1 list - es', [0x8f, 2],
      ]);
    });
  });
}

for (const [width, height, name] of [[1920,1080,'tv'], [1280,720,'tv-small'], [390,844,'phone-pad']]) {
  test('Discover with a controller at ' + width, async ({page}) => {
    await page.setViewportSize({width, height});
    await play(page, true, name !== 'phone-pad');
    const [cross, circle, square, options, up, down] = [0, 1, 2, 9, 12, 13];
    const dialog = page.locator('.discover[role=dialog]'), list = dialog.locator('.gp-list');
    const marked = text => expect(dialog.locator('.marked')).toContainText(text);
    const hints = text => expect(dialog.locator('.gp-hints')).toContainText(text);
    const shot = what => page.screenshot({path:'test-results/final/' + name + '-' + what + '.png'});
    const entry = page.locator('.game-menu-pane.open').getByRole('button', {name:'Discover', exact:true});
    await page.evaluate(() => { window.longStory = true; window.reply('can discover-v1'); });
    await tap(page, options);
    await expect(entry).toBeVisible();
    for (let i = 0; i < 20 && !await entry.evaluate(el => el.matches(':focus,.pad-focus,.selected,[aria-selected=true]')); i++) await tap(page, down);
    await tap(page, cross);
    await expect(dialog).toContainText('Loading…');
    await page.evaluate(() => window.reply(window.firstPage));
    await marked('The copper sail');
    await hints('Read');
    await hints('Español');
    await hints('Close');
    await expect(dialog.locator('.gp-close')).toBeHidden();
    expect(await dialog.locator('.gp-hints').evaluate(el => el.scrollWidth <= el.clientWidth && [...el.children].every(part => part.getBoundingClientRect().left >= el.getBoundingClientRect().left))).toBe(true);
    await shot('list');
    const before = await page.evaluate(() => [window.jameraWorld.playerX, window.jameraWorld.playerY]);

    // The story is longer than the window: down reads it to its end before the mark goes on.
    await tap(page, cross);
    await expect(dialog.locator('.story')).toBeVisible();
    await hints('Hide');
    await shot('story');
    const last = dialog.getByText('The very last line.');
    let steps = 0;
    while (await dialog.locator('.marked').getByText('The copper sail').count() && steps++ < 30) {
      await tap(page, down);
      if (await dialog.locator('.marked').getByText('The copper sail').count() === 0) break;
    }
    expect(steps).toBeGreaterThan(2);
    await marked('Somebody lit a lamp');
    await hints('More');
    await tap(page, up);
    await marked('The copper sail');
    await expect(last).toHaveCount(1);
    await tap(page, cross);
    await expect(dialog.locator('.story')).toHaveCount(0);
    await marked('The copper sail');
    await tap(page, down);
    await tap(page, cross);
    await marked('You need a rope and a shovel.');
    await expect(dialog.locator('.marked')).toBeInViewport({ratio:1});
    await hints('Hide');
    await shot('warnings');
    await tap(page, cross);
    await tap(page, down);
    await marked('Something is here');
    await hints('Hint');
    await tap(page, cross);
    await marked('Read the <tiny> print.');
    await shot('hint');
    await tap(page, down);
    await marked('Follow the red thread');
    await tap(page, cross);
    await marked('Go there to read the story.');

    await tap(page, square);
    await expect(dialog).toContainText('Busca el molino');
    await marked('Sigue el hilo rojo');
    await expect(dialog.locator('.marked')).toBeInViewport({ratio:1});
    await hints('English');
    await shot('spanish');
    for (let i = 0; i < 9; i++) await tap(page, down);
    await marked('Mira debajo del bote.');
    await expect(dialog.locator('.marked')).toBeInViewport({ratio:1});
    // The languages stand above the first place, for a remote without a square button.
    for (let i = 0; i < 9; i++) await tap(page, up);
    await marked('English');
    expect(await list.evaluate(el => el.scrollTop)).toBe(0);
    await tap(page, cross);
    await expect(dialog).toContainText('Find the mill');
    await tap(page, circle);
    await expect(dialog).toHaveCount(0);
    expect(await page.evaluate(() => [window.jameraWorld.playerX, window.jameraWorld.playerY])).toEqual(before);
    expect(await page.evaluate(() => window.requests)).toEqual([
      'd1 list -', 'd1 hint sail 3', 'd1 hint echo 2', 'd1 list - es', 'd1 list -',
    ]);
  });
}

test('Discover keeps the arrow keys after a place was pressed with the mouse', async ({page}) => {
  await page.setViewportSize({width:1440, height:900});
  await play(page);
  await page.evaluate(() => window.reply('can discover-v1'));
  await page.locator('.game-menu-btn').click();
  await page.locator('.game-menu-pane.open').getByRole('button', {name:'Discover', exact:true}).click();
  await page.evaluate(() => window.reply(window.firstPage));
  const dialog = page.locator('.discover[role=dialog]');
  await dialog.getByText('Listen for the bells.').click();
  await expect(dialog.getByText('Go there to read the story.')).toBeVisible();
  const before = await page.evaluate(() => [window.jameraWorld.playerX, window.jameraWorld.playerY]);
  await page.keyboard.press('ArrowDown');
  await expect(dialog.locator('.marked')).toContainText('Who writes in green ink?');
  await page.keyboard.press('ArrowRight');
  expect(await page.evaluate(() => [window.jameraWorld.playerX, window.jameraWorld.playerY])).toEqual(before);
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
});

for (const [width, height, pad] of [[390,844], [844,390], [1440,900], [1280,720,true]]) {
  test('arriving at a place is a small moment of its own at ' + width, async ({page}) => {
    await page.setViewportSize({width, height});
    await play(page, pad);
    const start = await page.evaluate(() => { const w = window.jameraWorld; return {x:w.playerX, y:w.playerY, z:w.playerZ}; });
    const well = {id:'well', kind:'place', town:'Mill Hill', weight:1, level:2, been:false, nudge:'Who waters the dry well?', x:start.x+3, y:start.y, z:start.z};
    const requests = () => page.evaluate(() => window.requests);
    await page.evaluate(() => window.reply('can discover-v1'));
    await expect.poll(requests, {timeout:15_000}).toEqual(['d1 list -']);
    await page.evaluate(point => window.reply('d1 page ' + JSON.stringify({rev:'a', next:null, total:1, langs:['en'], points:[point]})), well);
    await expect(page.locator('.discover')).toHaveCount(0);
    await page.keyboard.down('ArrowRight');
    await page.waitForFunction(x => window.jameraWorld.playerX >= x, start.x + 2);
    await page.keyboard.up('ArrowRight');
    await expect.poll(requests).toEqual(['d1 list -', 'd1 hint well 3']);
    const popup = page.locator('.gp-popup');
    await expect(popup).toHaveCount(0);
    await page.evaluate(() => window.reply('d1 reveal ' + JSON.stringify({id:'well', level:3, been:true, title:'The dry well', story:'It was the frogs.', part:1, parts:1})));
    await expect(popup).toContainText('You found: The dry well');
    await expect(popup).toContainText('Its story is waiting in Discover.');
    await page.waitForTimeout(1000);
    await page.screenshot({path:'test-results/final/' + width + '-found.png'});
    expect(await requests()).toHaveLength(2);
    await expect(popup).toHaveCount(0, {timeout:9000});
  });
}
