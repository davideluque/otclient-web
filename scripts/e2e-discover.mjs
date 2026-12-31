/* global window, document, queueMicrotask */
import { expect, test } from '@playwright/test';
import { fakeController, press as hold, tap } from './controller-flow.mjs';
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
      if (window.manualDiscover) return true;
      const es = request.endsWith(' es');
      const me = window.jameraWorld;
      const point = {town:'Mill Hill', weight:1, x:31, y:12, z:5, been:false, level:2};
      // The player stands in Mill Hill.
      const towns = [{name:'Thimble Wharf', x:me.playerX + 400, y:me.playerY, z:7}, {name:'Mill Hill', x:me.playerX + 20, y:me.playerY, z:3}, {name:'Nowhere', x:me.playerX, y:me.playerY, z:7}];
      const points = [
        {...point, id:'sail', kind:'book', level:3, been:true, title:'The copper sail',
          nudge:es ? 'Busca el molino que gira sin viento.' : 'Find the mill that turns without wind.'},
        {...point, id:'lamp', x:33, kind:'quest', mission:true, locked:true, place:'Old Mill', teaser:es ? 'Una luz en el fondo' : 'A light far down', alone:'no',
          nudge:es ? 'Alguien encendió una lámpara en el fondo del pozo seco, y desde entonces no se ha apagado.'
            : 'Somebody lit a lamp at the bottom of the dry well, and it has not gone out since.',
          warnings:es ? ['Lo que vive allí abajo mata a quien baja sin prepararse.', 'Necesitas una cuerda y una pala.',
            'Por debajo del nivel 40 no se abre la puerta.', 'Solo puedes hacerlo una vez.', 'Aquí nadie lo ha terminado todavía.']
            : ['What lives down there kills the unprepared.', 'You need a rope and a shovel.',
              'The door stays shut below level 40.', 'You can only do this once.', 'Nobody has finished it here yet.'],
          marks:['danger', 'tool', 'level', 'once', 'unplayed']},
        {...point, id:'echo', x:35, kind:'something', level:1, teaser:7,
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
        ? 'd1 page ' + JSON.stringify({rev:'a',next:null,total:points.length,langs:['en','es','zz'],points,towns})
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
      const press = async locator => { await waitForBounces(page); await (touch ? locator.tap() : locator.click()); };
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
      // It opens on the player's own city, with what is still to discover there.
      const city = dialog.locator('.city button'), half = name => dialog.locator('.gp-tabs button', {hasText:name});
      await expect(city).toHaveText('Mill Hill');
      await expect(half('To discover')).toHaveText('To discover 4');
      await expect(half('To discover')).toHaveAttribute('aria-pressed', 'true');
      await expect(half('Discovered')).toHaveText('Discovered 1');
      await expect(dialog.locator('.place')).toHaveCount(4);
      await expect(dialog.locator('h3')).toHaveCount(0);
      await expect(dialog).toContainText('Person');
      // At a glance: deadly and alone or not. The sentences open with the place.
      const lamp = dialog.locator('.place', {hasText:'Somebody lit a lamp'}), kite = dialog.locator('.place', {hasText:'Follow the red thread'});
      await expect(lamp.locator('.kind')).toHaveText('Mission · Old Mill');
      await expect(lamp.locator('strong')).toHaveText('A light far down');
      await expect(lamp.locator('.facts')).toHaveText('Deadly at low levelHard to get inNeeds company');
      await expect(lamp).toContainText('5 things to know');
      await expect(lamp).not.toContainText('You need a rope');
      // A server without marks: its first warning stays in sight.
      await expect(kite.locator('.facts')).toHaveText('Could be hard aloneThe stairs can be slippery.');
      await expect(kite).not.toContainText('for the cat');
      await expect(kite.locator('.kind')).toHaveText('Quest');
      await expect(dialog).not.toContainText('zz');
      await shot('list');

      // Somebody at level 8 is not sent to where it is deadly. The next press brings the other one, at the same place.
      const adventure = dialog.locator('.adventure button'), picked = dialog.locator('.place').first();
      await expect(adventure).toHaveText('I feel adventurous');
      const names = [];
      for (const name of ['adventure', 'something-else']) {
        await press(adventure);
        await expect(adventure).toHaveText('Something else');
        await expect(picked.locator('.hook')).toHaveAttribute('aria-expanded', 'true');
        await expect(picked.locator('strong')).toBeInViewport({ratio:1});
        await expect(picked).toContainText('Go there to read the story.');
        await expect(dialog.locator('.place')).toHaveCount(4);
        names.push(await picked.locator('strong').textContent());
        await shot(name);
      }
      expect(names.sort()).toEqual(['Follow the red thread up to the roof.', 'Listen for the bells.']);
      await press(picked.locator('.hook'));
      await press(half('To discover'));
      await expect(adventure).toHaveText('I feel adventurous');
      await expect(picked.locator('strong')).toHaveText('A light far down');

      // What waits in the other cities, before one travels.
      await press(city);
      await expect(dialog.locator('.town strong')).toHaveText(['Mill Hill', 'Thimble Wharf']);
      await expect(dialog.locator('h3')).toHaveCount(0);
      await expect(dialog.locator('.town').nth(0)).toContainText('You are here4 to discover1 discovered');
      await expect(dialog.locator('.town').nth(1)).toContainText('2 to discover1 discovered');
      await shot('cities');
      await press(dialog.getByText('Thimble Wharf'));
      await expect(city).toHaveText('Thimble Wharf');
      await expect(dialog.locator('.place')).toHaveCount(2);
      await press(half('Discovered'));
      await expect(dialog.locator('.place strong')).toHaveText('The seven oars');
      await press(city);
      await expect(dialog.locator('.town')).toHaveCount(2);
      if (touch) await press(city); else await page.keyboard.press('Escape');
      await expect(city).toHaveText('Thimble Wharf');
      await press(city);
      await press(dialog.locator('.town').nth(0).locator('button'));
      await expect(half('To discover')).toHaveAttribute('aria-pressed', 'true');
      await press(half('Discovered'));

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
      await press(half('To discover'));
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
      await expect(dialog).toContainText('Una luz en el fondo');
      await expect(dialog).toContainText('Misión');
      await expect(dialog).toContainText('Dame una pista');
      await shot('spanish');
      await dialog.getByText('Escucha las campanas.').scrollIntoViewIfNeeded();
      await expect(dialog.locator('.gp-title')).toBeInViewport({ratio:1});
      await expect(dialog.locator('.gp-close')).toBeInViewport({ratio:1});
      await page.keyboard.press('Escape');
      await expect(dialog).toBeHidden();
      await press(menu);
      await press(entry);
      await expect(dialog).toContainText('Misión');
      await press(dialog.locator('.gp-close'));
      await expect(dialog).toBeHidden();
      await press(menu);
      await press(entry);
      await expect(dialog).toContainText('Misión');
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
    test.setTimeout(300_000);
    await page.setViewportSize({width, height});
    await play(page, true, name !== 'phone-pad');
    const [cross, circle, square, triangle, l1, r1, options, up, down, left, right] = [0, 1, 2, 3, 4, 5, 9, 12, 13, 14, 15];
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
    await marked('Somebody lit a lamp');
    await hints('More');
    await hints('Cities');
    if (width > 499) await hints('Español');
    await hints('Close');
    await expect(dialog.locator('.gp-close')).toBeHidden();
    expect(await dialog.locator('.gp-hints').evaluate(el => el.scrollWidth <= el.clientWidth && [...el.children].every(part => part.getBoundingClientRect().left >= el.getBoundingClientRect().left))).toBe(true);
    await shot('list');
    const before = await page.evaluate(() => [window.jameraWorld.playerX, window.jameraWorld.playerY]);

    // The story is longer than the window: down reads it to its end before the mark goes on.
    await tap(page, r1);
    await marked('The copper sail');
    await hints('Read');
    await tap(page, cross);
    await expect(dialog.locator('.story')).toBeVisible();
    await hints('Hide');
    await shot('story');
    for (let i = 0; i < 25; i++) await tap(page, down);
    await expect(dialog.getByText('The very last line.')).toBeInViewport();
    await marked('The copper sail');
    await tap(page, cross);
    await expect(dialog.locator('.story')).toHaveCount(0);
    await tap(page, l1);
    await marked('Somebody lit a lamp');
    await tap(page, cross);
    await marked('You need a rope and a shovel.');
    await expect(dialog.locator('.marked strong')).toBeInViewport({ratio:1});
    await expect(dialog.locator('.marked li').last()).toBeInViewport({ratio:1});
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
    await expect(dialog).toContainText('Una luz en el fondo');
    await marked('Sigue el hilo rojo');
    await expect(dialog.locator('.marked')).toBeInViewport({ratio:1});
    if (width > 499) await hints('English');
    await shot('spanish');
    await tap(page, square);
    await marked('Follow the red thread');

    // The other cities: △ opens them, ○ goes back, ✕ takes one.
    await tap(page, triangle);
    await marked('Mill Hill');
    await hints('Back');
    await tap(page, circle);
    await marked('Somebody lit a lamp');
    await tap(page, triangle);
    await tap(page, down);
    await marked('Thimble Wharf');
    await shot('cities');
    await tap(page, cross);
    await marked('Who writes in green ink?');

    // A remote has only arrows and OK: the halves, the languages and the city stand above the first place.
    await tap(page, up);
    await marked('To discover');
    await tap(page, right);
    await expect(dialog.locator('.place strong')).toHaveText('The seven oars');
    await tap(page, left);
    await tap(page, up);
    await marked('I feel adventurous');
    await hints('Choose');
    await tap(page, cross);
    await marked('Something else');
    await expect(dialog.locator('.place').first().locator('.hook')).toHaveAttribute('aria-expanded', 'true');
    await shot('adventure');
    await tap(page, cross);
    await marked('Something else');
    await tap(page, up);
    await marked('English');
    await tap(page, up);
    await expect(dialog.locator('.marked button')).toHaveAttribute('aria-expanded', 'false'); // The city: the last one picked may be in another.
    expect(await list.evaluate(el => el.scrollTop)).toBe(0);
    await tap(page, cross);
    await expect(dialog.locator('.town')).toHaveCount(2);
    await tap(page, circle);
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
  await expect(dialog.locator('.marked')).toContainText('Listen for the bells.');
  await page.keyboard.press('ArrowUp');
  await expect(dialog.locator('.marked')).toContainText('Follow the red thread');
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

const bend = 'Opal Bend', quay = 'Feather Quay';
const trailPoint = {town:bend, trail:bend, steps:3, x:31, y:12, z:5, weight:1, been:false, level:1, kind:'npc'};
const trailPlaces = [
  {...trailPoint, id:'chime', step:3, teaser:'The last chime'},
  {...trailPoint, id:'leaf', trail:undefined, steps:undefined, level:2, teaser:'A paper leaf'},
  {...trailPoint, id:'reed', step:1, place:'Reed bank', teaser:'The missing reed', when:'At night', locked:true,
    warnings:['Keep off the mud.'], marks:['danger'], alone:'yes'},
  {...trailPoint, id:'pipe', step:2, town:quay, level:3, been:true, title:'The glass pipe', when:'At dawn'},
];
const trailPage = (points, next = null, total = points.length) =>
  'd1 page ' + JSON.stringify({rev:'b', next, total, points, langs:['en','es'], towns:[{name:bend,x:31,y:12}]});
const reply = (page, ...texts) => page.evaluate(texts => texts.forEach(window.reply), texts);
const reveal = (page, fields) => reply(page, 'd1 reveal ' + JSON.stringify(fields));

for (const [width, height] of [[390,844], [1440,900], [1920,1080]]) {
  const touch = width === 390, pad = width === 1920;
  test.describe('trails at ' + width, () => {
    test.use({viewport:{width,height}, hasTouch:touch, isMobile:touch});
    test('follow a trail, read a story and return to the town of the same name', async ({page}) => {
      test.setTimeout(300_000);
      const [cross, circle, square, triangle, l1, r1, options, up, down, left, right] = [0,1,2,3,4,5,9,12,13,14,15];
      const dialog = page.locator('.discover'), list = dialog.locator('.gp-list'), city = dialog.locator('.city button');
      const group = dialog.getByRole('group', {name:bend,exact:true});
      const routes = dialog.getByRole('group', {name:'Trails',exact:true});
      const press = async (target, key = cross) => {
        await waitForBounces(page);
        if (pad) await tap(page,key);
        else if (touch) await target.tap();
        else await target.click();
      };
      const picture = name => page.screenshot({path:'test-results/final/trails-' + width + '-' + name + '.png'});
      const shot = async name => {
        await waitForBounces(page);
        await page.evaluate(() => document.fonts.ready);
        await picture(name);
        if (!await dialog.count()) return;
        expect(await list.evaluate(el => {
          const boxes = [...el.querySelectorAll('button')].map(b => b.getBoundingClientRect());
          return el.scrollWidth <= el.clientWidth && boxes.every((a,i) => a.height >= 44 &&
            boxes.slice(i+1).every(b => a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top));
        }), name).toBe(true);
        await expect(dialog.locator('.gp-title')).toBeInViewport({ratio:1});
        if (pad) expect(await dialog.locator('.gp-hints').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
        else await expect(dialog.locator('.gp-close')).toBeInViewport({ratio:1});
      };
      const open = async (visit, places) => {
        await press(page.locator('.game-menu-btn'), options);
        const entry = page.locator('.game-menu-pane.open').getByRole('button', {name:'Discover',exact:true});
        await expect(entry).toBeVisible();
        if (pad) {
          for (let i=0; i<20 && !await entry.evaluate(el => el.matches(':focus,.pad-focus,.selected,[aria-selected=true]')); i++) await tap(page,down);
        }
        await shot(visit + '-menu');
        await press(entry);
        await expect(dialog).toContainText('Loading…');
        await reply(page, trailPage(places));
        await expect(city).toHaveText(bend);
        await shot(visit + '-town');
      };
      await play(page,pad);
      await shot('00-rest');
      await page.evaluate(() => { window.manualDiscover = true; window.reply('can discover-v1'); });
      await open('01',trailPlaces);
      await expect(group.locator('h3 span')).toHaveText('1 of 3 found');
      await expect(group.locator('.kind')).toHaveText(['Person · Reed bank · Step 1 of 3','Person · Step 3 of 3']);
      await expect(dialog.locator('.place strong')).toHaveText(['The missing reed','The last chime','A paper leaf']);
      await expect(group.locator('.facts span')).toHaveText(['Deadly at low level','Hard to get in','At night','No group needed']);
      await expect(group.getByText('At night').locator('canvas')).toHaveAttribute('width','16');
      await press(dialog.locator('.gp-tabs button').last(),r1);
      await expect(group).toHaveCount(0);
      await shot('02-filtered');
      await press(dialog.locator('.gp-tabs button').first(),l1);
      await expect(page.locator('.gp-popup')).toHaveCount(0,{timeout:15_000}); // "Controller connected"
      await shot('02-restored');
      const initial = await list.screenshot();
      await press(city,triangle);
      await expect(dialog.locator('.town strong')).toHaveText([bend,quay,bend]);
      await expect(routes.locator('button')).toContainText('2 to discover1 discovered');
      await expect(dialog.locator('[aria-current=true]')).toHaveCount(1);
      await expect(routes.locator('[aria-current]')).toHaveCount(0);
      await shot('03-choices');
      await press(city,circle);
      await shot('03-closed');
      expect((await list.screenshot()).equals(initial)).toBe(true);
      await press(city,triangle);
      await shot('03-open-again');
      const route = routes.locator('button');
      if (!touch) {
        for (let i=0; i<2; i++) await (pad ? tap(page,down) : page.keyboard.press('ArrowDown'));
        await expect(routes.locator('.marked')).toBeInViewport();
        await shot('04-selected');
      }
      if (pad) {
        await hold(page,cross);
        await picture('05-pressed');
        await hold(page,cross,false);
      } else {
        const box = await route.boundingBox(), x = box.x + box.width/2, y = box.y + box.height/2;
        const cdp = touch && await page.context().newCDPSession(page);
        if (touch) await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y}]});
        else { await page.mouse.move(x,y); await page.mouse.down(); }
        await page.waitForTimeout(150);
        await picture('05-pressed');
        if (touch) await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
        else await page.mouse.up();
      }
      const kinds = ['Person · Opal Bend · Step 1 of 3','Person · Feather Quay · Step 2 of 3','Person · Opal Bend · Step 3 of 3'];
      await expect(group.locator('.kind')).toHaveText(kinds);
      await expect(dialog.locator('.gp-tabs')).toHaveCount(0);
      await expect(dialog.locator('.city span')).toHaveText('1 of 3 found');
      await expect(dialog.locator('.city span')).toBeVisible();
      await expect(dialog.locator('.been .facts')).toHaveText('At dawn');
      await shot('06-trail');
      if (pad) for (const key of [r1,l1,left,right]) await tap(page,key);
      else if (!touch) for (const key of ['ArrowRight','ArrowLeft']) await page.keyboard.press(key);
      await expect(dialog.locator('.kind')).toHaveText(kinds);
      await expect(dialog.locator('.marked strong')).toHaveText('The missing reed');
      await press(dialog.getByText('Give me a hint').first());
      const hint = {id:'reed',level:2,been:false,nudge:'Follow the bubbles.',warnings:['Keep off the mud.'],marks:['danger']};
      await reveal(page, hint);
      await expect(dialog.locator('.nudge')).toHaveText('Follow the bubbles.');
      await shot('07-hint');
      const first = dialog.locator('.hook').first();
      await press(first);
      await expect(dialog.locator('li')).toHaveText('Keep off the mud.');
      await shot('08-warning');
      await press(first);
      await expect(dialog.locator('li')).toHaveCount(0);
      await shot('09-warning-closed');
      if (pad) await tap(page,down);
      const book = dialog.locator('.been .hook');
      await press(book);
      await reveal(page, {id:'pipe',level:3,been:true,title:'The glass pipe',part:1,parts:1,story:'It sang in the mist.'});
      await expect(dialog.locator('.story')).toBeInViewport();
      await shot('10-story');
      await press(book);
      await expect(dialog.locator('.story,.hook[aria-expanded=true]')).toHaveCount(0);
      await shot('11-story-closed');
      if (pad) await tap(page,down);
      await press(dialog.getByText('Give me a hint'));
      await reveal(page, {id:'chime',level:2,been:true,nudge:'Listen.'});
      await expect(dialog).toContainText('Loading…');
      const visited = {...trailPlaces[0],level:3,been:true,title:'The bronze chime'};
      const updated = trailPlaces.map(p => p.id === 'reed' ? {...p,...hint} : p.id === 'chime' ? visited : p);
      await reply(page, trailPage(updated));
      await expect(dialog.locator('.kind')).toHaveText(kinds);
      await expect(dialog.locator('.marked strong')).toHaveText(visited.title);
      await expect(dialog.getByText(visited.title)).toBeInViewport();
      await shot('12-found');
      await press(city,triangle);
      await expect(routes.locator('[aria-current=true]')).toContainText('1 to discover2 discovered');
      await shot('13-back');
      if (!touch && !pad) {
        await page.keyboard.press('ArrowUp');
        await page.keyboard.press('ArrowDown');
        await page.keyboard.press('Enter');
        await expect(dialog.locator('.kind')).toHaveText(kinds);
        await shot('14-enter');
        await press(city);
      }
      if (pad) { await tap(page,up); await tap(page,up); }
      await press(dialog.locator('.town button').first());
      await expect(group.locator('h3 span')).toHaveText('2 of 3 found');
      await shot('15-town');
      await press(dialog.locator('.gp-close'),circle);
      await expect(dialog).toHaveCount(0);
      await shot('16-closed');
      await open('17',updated);
      await expect(group.locator('h3 span')).toHaveText('2 of 3 found');
      await press(dialog.getByText('Español'),square);
      await reply(page, trailPage(updated.map(p => p.id === 'reed' ? {...p,when:'De noche'} : p)));
      await expect(group.locator('h3 span')).toHaveText('2 de 3 encontrados');
      await expect(group.locator('.kind').first()).toContainText('Paso 1 de 3');
      await expect(group.locator('.facts')).toContainText('De noche');
      await shot('18-spanish');
      await press(city,triangle);
      await expect(dialog.getByRole('group',{name:'Rutas'})).toContainText('1 por descubrir');
      await shot('19-rutas');
      await press(city,circle);
      await press(dialog.locator('.gp-close'),circle);
      await expect(dialog).toHaveCount(0);
      await shot('20-closed-again');
    });
  });
}

for (const [width, height] of [[390,844], [844,390], [1440,900], [1920,1080]]) {
  const touch = width < 1000, pad = width === 1920;
  test.describe('a trail that opens at ' + width, () => {
    test.use({viewport:{width,height}, hasTouch:touch, isMobile:touch});
    test('standing at a step says where the trail goes on, and its story brings the next one', async ({page}) => {
      const [cross, options, down, r1] = [0,9,13,5], call = 'Somebody at the well keeps asking who took the bucket. Go and ask back.';
      const dialog = page.locator('.discover'), popup = page.locator('.gp-popup'), list = dialog.locator('.gp-list');
      const press = async (target, key = cross) => { await waitForBounces(page); await (pad ? tap(page,key) : touch ? target.tap() : target.click()); };
      const shot = name => page.screenshot({path:'test-results/final/steps-' + width + '-' + name + '.png'});
      await play(page,pad);
      const me = await page.evaluate(() => { const w = window.jameraWorld; return {x:w.playerX, y:w.playerY, z:w.playerZ}; });
      const rope = {...trailPoint, ...me, id:'rope', step:1, teaser:'A wet rope'}, bucket = {...trailPoint, id:'bucket', step:2, teaser:'The empty hook'};
      const leaf = trailPlaces[1], seen = {...rope, been:true, level:3, title:'The cut rope'};
      const story = {id:'rope', level:3, been:true, title:'The cut rope', story:'It was cut with a kitchen knife, from below.', part:1, parts:1, opened:'bucket', call};
      const asked = () => page.evaluate(() => window.requests.splice(0));
      await page.evaluate(() => { window.manualDiscover = true; window.reply('can discover-v1'); });
      await expect.poll(asked,{timeout:15_000}).toEqual(['d1 list -']);
      await reply(page, trailPage([rope,leaf]));
      await expect.poll(asked).toEqual(['d1 hint rope 3']);
      await reveal(page, story);
      await expect(popup.locator('strong')).toHaveText('You found: The cut rope');
      await expect(popup.locator('p').last()).toHaveText(call);
      await page.waitForTimeout(400);
      await shot('1-found');
      await expect(popup).toBeInViewport({ratio:1});
      expect(await asked()).toEqual(['d1 list -']);
      await reply(page, trailPage([seen,bucket,leaf]));

      await press(page.locator('.game-menu-btn'), options);
      const entry = page.locator('.game-menu-pane.open').getByRole('button', {name:'Discover',exact:true});
      await expect(entry).toBeVisible();
      if (pad) for (let i=0; i<20 && !await entry.evaluate(el => el.matches(':focus,.pad-focus,.selected,[aria-selected=true]')); i++) await tap(page,down);
      await press(entry);
      await expect.poll(asked).toEqual(['d1 list -']);
      await expect(popup).toHaveCount(0);
      await reply(page, trailPage([seen,leaf])); // A list from before the step opened.
      await press(dialog.locator('.gp-tabs button').last(), r1);
      await press(dialog.locator('.been .hook'));
      await expect.poll(asked).toEqual(['d1 hint rope 3']);
      await reveal(page, story);
      await expect(dialog.locator('.call')).toHaveText(call);
      await expect(dialog.locator('.call')).toBeInViewport({ratio:1});
      expect(await asked()).toEqual(['d1 list -']);
      const top = () => dialog.locator('.story').evaluate(el => el.getBoundingClientRect().top), before = await top();
      await reply(page, trailPage([seen,bucket,leaf]));
      await expect(dialog.locator('.story')).toHaveCount(1);
      expect(await top()).toBeCloseTo(before,0);
      await expect(dialog.locator('.trail h3')).toContainText('1 of 3 found');
      expect(await list.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
      await shot('2-story');
      await expect(dialog.locator('.gp-tabs button').first()).toHaveText('To discover 2');
      expect(await asked()).toEqual([]);
    });
  });
}

test('with 150 places from four pages a town and a trail open at once', async ({page}) => {
  await play(page);
  await page.evaluate(() => { window.manualDiscover = true; window.reply('can discover-v1'); });
  await page.locator('.game-menu-btn').click();
  await page.locator('.game-menu-pane.open').getByRole('button',{name:'Discover',exact:true}).click();
  const points = Array.from({length:150}, (_,i) => ({
    ...trailPoint, id:'reed'+i, town:i%2 ? quay : 'Town ' + i%10, teaser:'Reed ' + i, when:'At night', ...i < 7 ? {step:7-i, steps:7} : {trail:undefined},
  }));
  await reply(page,...[0,1,2,3].map(i => trailPage(points.slice(i*38,(i+1)*38),i === 3 ? null : 'p'+(i+1),150)));
  expect(await page.evaluate(() => window.requests)).toEqual(['d1 list -','d1 list p1','d1 list p2','d1 list p3']);
  const dialog = page.locator('.discover');
  await dialog.locator('.city button').click();
  await expect(dialog.locator('.town')).toHaveCount(7); // Six towns and the trail.
  const route = dialog.getByRole('group',{name:'Trails'}).locator('button');
  const quayRow = dialog.locator('.town button').filter({hasText:quay});
  await waitForBounces(page);
  await page.screenshot({path:'test-results/final/trails-150-choice.png'});
  /** From the press until the new page is laid out. */
  const timed = async (row, places) => {
    await row.evaluate(button => {
      const list = button.closest('.gp-list');
      window.openMs = undefined;
      button.addEventListener('click', () => {
        const start = performance.now();
        requestAnimationFrame(() => { void list.scrollHeight; window.openMs = performance.now() - start; });
      }, {capture:true,once:true});
    });
    await row.click();
    await expect(dialog.locator('.place')).toHaveCount(places);
    const ms = await page.waitForFunction(() => window.openMs).then(value => value.jsonValue());
    console.log('Discover with 150 places:', places, 'on the page after', Math.round(ms), 'ms');
    return ms;
  };
  expect(await timed(route,7)).toBeLessThanOrEqual(200);
  await expect(dialog.locator('.place strong').first()).toHaveText('Reed 6');
  await page.screenshot({path:'test-results/final/trails-150-open.png'});
  await dialog.locator('.city button').click();
  await timed(quayRow,75); // More than any town has; only written down.
});
