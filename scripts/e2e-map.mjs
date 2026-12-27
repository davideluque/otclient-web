import {expect, test} from '@playwright/test';
import {mockAssets} from './mock-assets.mjs';
import {fakeController, press, select, tap} from './controller-flow.mjs';
import {encodePalettePng} from './lib/webAssets.ts';
import {packFloor} from '../src/lib/wholeMap.ts';

const X = 0, CIRCLE = 1, SQUARE = 2, TRIANGLE = 3, L1 = 4, R1 = 5, L2 = 6, R2 = 7, OPTIONS = 9, RIGHT = 15, TOUCHPAD = 17;

async function enter(page, controller) {
  await page.setViewportSize({width:1280,height:720});
  if (controller) await page.addInitScript(fakeController);
  for (const [name,body] of Object.entries(mockAssets)) await page.route('**/assets/760/' + name, r => r.fulfill({body}));
  await page.goto('/jamera.html?autologin=0&telemetry=0&debug=1&' + (controller ? 'tv=1' : 'tv=0&gamepad=0') + '&proxy=ws://127.0.0.1:18090');
  if (controller) { await expect.poll(() => page.evaluate(() => window.padPolls)).toBeGreaterThan(0); await tap(page,OPTIONS); }
  await page.getByLabel('Account number',{exact:true}).fill('1');
  await page.getByLabel('Password',{exact:true}).fill('mock');
  await page.getByRole('button',{name:'Log in'}).click();
  await page.getByRole('button',{name:/Trinity/}).click();
  await expect(page.locator('.hud')).toBeVisible();
  await page.waitForFunction(() => window.jameraWorld?.getTile(100,100,7));
  // Explored on the next look of the map, every 0.4 s.
  await page.waitForTimeout(900);
}
const at = page => page.evaluate(() => [window.jameraWorld.playerX,window.jameraWorld.playerY]);
const stick = (page, x, y) => page.evaluate(([x,y]) => { window.testPad.axes[0] = x; window.testPad.axes[1] = y; },[x,y]);
/** Colours in the picture: one means that nothing is drawn. */
const colours = page => page.locator('.map-view canvas').evaluate(canvas => {
  const data = new Uint32Array(canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height).data.buffer);
  return new Set(data).size;
});

test('the controller opens the map, moves it, changes floor and walks to a place', async ({page}, info) => {
  test.setTimeout(120_000);
  await enter(page,true);
  const map = page.getByRole('dialog',{name:'Map'}), note = map.locator('.map-note');
  // Holding the touchpad opens the map; a short press still opens the inventory.
  await tap(page,TOUCHPAD);
  await expect(page.getByRole('dialog',{name:'Inventory'})).toBeVisible();
  await tap(page,CIRCLE);
  await expect(page.getByRole('dialog',{name:'Inventory'})).toBeHidden();
  await page.evaluate(() => { window.pollGoal = window.padPolls + 3; });
  await page.waitForFunction(() => window.padPolls >= window.pollGoal);
  await press(page,TOUCHPAD);
  await expect(map).toBeVisible();
  await press(page,TOUCHPAD,false);
  await expect(map).toBeVisible();
  await expect(map.locator('.gp-amount')).toHaveText('Ground floor');
  await expect.poll(() => colours(page)).toBeGreaterThan(2);
  await page.screenshot({path:info.outputPath('map.png')});

  await tap(page,L1);
  await expect(map.locator('.gp-amount')).toHaveText('Floor +1');
  await tap(page,L2);
  await tap(page,L2);
  await expect(map.locator('.gp-amount')).toHaveText('Floor −1');
  await tap(page,X);
  await expect(note).toHaveText('That is on another floor.');
  await tap(page,SQUARE);
  await expect(map.locator('.gp-amount')).toHaveText('Ground floor');

  // Far outside what was explored.
  await stick(page,-1,-1);
  // A slow machine draws, and so moves the map, only a few times a second. Some 10 tiles around the player are explored.
  const start = await at(page);
  await expect.poll(async () => start[0] - parseInt(await map.locator('.map-view').getAttribute('data-shows')),{timeout:30_000}).toBeGreaterThan(25);
  await stick(page,0,0);
  await tap(page,X);
  await expect(note).toHaveText('You have not been there yet.');
  await tap(page,SQUARE);
  await tap(page,X);
  await expect(note).toHaveText('You are already here.');

  // A little to the right, as near as R1 lets you look.
  for (let i=0; i<6; i++) await tap(page,R1);
  await tap(page,R2);
  const before = await at(page);
  // On a slow machine a short push may not reach the next tile yet.
  await expect(async () => {
    await stick(page,.6,0);
    await page.waitForTimeout(200);
    await stick(page,0,0);
    await tap(page,X);
    await expect(map).toBeHidden({timeout:1500});
  }).toPass({timeout:30_000});
  await expect.poll(async () => (await at(page))[0]).toBeGreaterThan(before[0]);

  await press(page,TOUCHPAD);
  await expect(map).toBeVisible();
  await press(page,TOUCHPAD,false);
  await tap(page,TOUCHPAD);
  await expect(map).toBeHidden();
  await tap(page,OPTIONS);
  await select(page,'.game-menu-pane','Map');
  await expect(map).toBeVisible();
  await tap(page,CIRCLE);
  await expect(map).toBeHidden();
});

test('the mouse drags, zooms and clicks a place on the map', async ({page}) => {
  test.setTimeout(90_000);
  await enter(page,false);
  await page.locator('.game-menu-btn').click();
  await page.locator('.game-menu-pane').getByText('Map',{exact:true}).click();
  const map = page.getByRole('dialog',{name:'Map'});
  await expect(map).toBeVisible();
  await expect(map.locator('.gp-hints')).toBeHidden();
  await expect.poll(() => colours(page),{timeout:15_000}).toBeGreaterThan(2);
  const box = await map.locator('.map-view').boundingBox();
  const middle = [box.x+box.width/2, box.y+box.height/2];
  await page.mouse.click(...middle,{button:'right'});
  const editor = page.locator('.marker-editor');
  await expect(editor).toBeVisible();
  const panel = await editor.boundingBox();
  expect(panel.x + panel.width / 2).toBeCloseTo(middle[0],0);
  await editor.getByLabel('Marker text').fill('Home');
  await editor.getByRole('button',{name:'Save'}).click();
  await expect(editor).toBeHidden();

  await page.mouse.move(...middle);
  await page.mouse.wheel(0,-600); // as a busy page gets six turns of the wheel
  await page.mouse.down();
  await page.mouse.move(middle[0]-200,middle[1],{steps:5});
  await page.mouse.up();
  await expect(map).toBeVisible(); // Dragging walks nowhere.
  await map.getByRole('button',{name:'Center'}).click();
  const before = await at(page);
  // Clicks go by the picture on screen, which follows the wheel and the button a frame later.
  await expect(map.locator('.map-view')).toHaveAttribute('data-shows',before[0]+','+before[1]+' at 18',{timeout:15_000});
  await page.mouse.click(middle[0]+18*2,middle[1]);
  await expect(map).toBeHidden();
  await expect.poll(async () => (await at(page))[0]).toBe(before[0]+2);
  await page.locator('.game-menu-btn').click();
  await page.locator('.game-menu-pane').getByText('Map',{exact:true}).click();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Escape');
  await expect(map).toBeHidden();
});

test('a held cross marks a place for this character, also after the map closed', async ({page}, info) => {
  test.setTimeout(120_000);
  await page.setViewportSize({width:1920,height:1080});
  await enter(page,true);
  await page.setViewportSize({width:1920,height:1080});
  const map = page.getByRole('dialog',{name:'Map'}), editor = page.locator('.marker-editor');
  const openMap = async () => { await tap(page,OPTIONS); await select(page,'.game-menu-pane','Map'); await expect(map).toBeVisible(); };
  const holdCross = async () => { await press(page,X); await expect(editor).toBeVisible(); await press(page,X,false); };
  const saved = () => page.evaluate(() => Object.keys(localStorage).filter(key => key.startsWith('jamera.map.markers:')).map(key => [key.split('/').pop(), JSON.parse(localStorage.getItem(key))]));
  await openMap();
  await holdCross();
  await expect(editor.getByRole('heading')).toHaveText('New marker');
  await tap(page,RIGHT); await tap(page,X); // The flag; Save is next.
  await expect(editor.getByRole('button',{name:'Flag'})).toHaveAttribute('aria-pressed','true');
  await editor.getByLabel('Marker text',{exact:true}).fill('Home');
  // The place itself stays in view above the panel.
  const view = await map.locator('.map-view').boundingBox();
  expect((await editor.boundingBox()).y).toBeGreaterThan(view.y + view.height / 2 + 20);
  await page.screenshot({path:info.outputPath('marker-editor.png')});
  await select(page,'.marker-editor','Save');
  await expect(editor).toHaveCount(0);
  await expect.poll(saved).toEqual([['Trinity',[{x:100,y:100,z:7,icon:'flag',text:'Home'}]]]);
  await tap(page,CIRCLE);
  await expect(map).toBeHidden();

  await openMap();
  await expect(map.locator('.gp-hints')).toContainText('Edit marker');
  await page.screenshot({path:info.outputPath('marker.png')});
  // Away from it the same button makes a new one.
  await stick(page,1,0);
  await expect(map.locator('.gp-hints')).not.toContainText('Edit marker',{timeout:15_000});
  await stick(page,0,0);
  await tap(page,SQUARE);
  await expect(map.locator('.gp-hints')).toContainText('Edit marker');
  await holdCross();
  await expect(editor.getByRole('heading')).toHaveText('Edit marker');
  await tap(page,TRIANGLE);
  await expect(editor).toHaveCount(0);
  await expect.poll(saved).toEqual([['Trinity',[]]]);
});

/** A made-up map: one colour a floor, on 256 by 256 tiles around the player. */
async function wholeMapFiles() {
  const floor = async (red,green,blue) => Buffer.from(packFloor([{column:0,row:0,png:await encodePalettePng(256,256,new Uint8Array(65536),Uint8Array.of(red,green,blue,0,0,0),1)}]));
  return {
    'whole-map.json': JSON.stringify({format:'otc-web-map-1',floors:[{z:6,file:'six.bin'},{z:7,file:'seven.bin'},{z:8,file:'eight.bin'}]}),
    'seven.bin': await floor(0,204,0), 'eight.bin': await floor(0,0,204),
  };
}
/** The 8.60 mock behind its own proxy, with these files beside the small asset set. Returns what was asked for of them. */
async function enterWithMap(page, controller, files) {
  const asked = [];
  await page.setViewportSize({width:1280,height:720});
  if (controller) await page.addInitScript(fakeController);
  await page.route('**/assets/860/*', async route => {
    const name = new URL(route.request().url()).pathname.split('/').pop();
    if (/map|\.bin$/.test(name)) asked.push(name);
    if (name === 'manifest.json') return route.fulfill({json:{files:{dat:'Tibia.dat',spr:'Tibia.spr',otb:'items.otb'}}});
    const body = await (files[name] ?? mockAssets[name]);
    return body ? route.fulfill({body}) : route.fulfill({status:404});
  });
  await page.goto('/jamera.html?version=860&autologin=0&telemetry=0&debug=1&' + (controller ? 'tv=1' : 'tv=0&gamepad=0') + '&proxy=ws://127.0.0.1:28090');
  if (controller) { await expect.poll(() => page.evaluate(() => window.padPolls)).toBeGreaterThan(0); await tap(page,OPTIONS); }
  await page.getByLabel('Account name',{exact:true}).fill('mockaccount');
  await page.getByLabel('Password',{exact:true}).fill('secret');
  await page.getByRole('button',{name:'Log in'}).click();
  await page.getByRole('button',{name:/Trinity/}).click();
  await expect(page.locator('.hud')).toBeVisible();
  await page.waitForFunction(() => window.jameraWorld?.getTile(100,100,7));
  await page.waitForTimeout(900);
  return asked;
}
/** What the picture shows some tiles to the right of its middle. */
const shownAt = (page, tiles) => page.locator('.map-view').evaluate((view,tiles) => {
  const canvas = view.querySelector('canvas'), tile = Number(view.dataset.shows.split(' at ')[1]);
  const [red,green,blue,strength] = canvas.getContext('2d').getImageData(canvas.width/2 + tiles*tile,canvas.height/2 + 3*tile,1,1).data;
  const colour = green > 150 && red + blue < 40 ? 'green' : blue > 150 && red + green < 40 ? 'blue' : red + green + blue === 0 ? 'black' : [red,green,blue].join();
  return strength === 0 ? 'nothing' : strength === 255 ? colour : strength > 60 && strength < 230 ? 'darker ' + colour : colour + ' at ' + strength;
},tiles);

test('the controller shows the whole map under what was explored, one floor at a time', async ({page}, info) => {
  test.setTimeout(150_000);
  const files = await wholeMapFiles(), eight = files['eight.bin'];
  let arrive;
  files['eight.bin'] = new Promise(done => { arrive = () => done(eight); });
  const asked = await enterWithMap(page,true,files);
  expect(asked).toEqual([]); // Nothing before the map opens.
  const map = page.getByRole('dialog',{name:'Map'}), hints = map.locator('.gp-hints'), note = map.locator('.map-note');
  const openMap = async () => { await tap(page,OPTIONS); await select(page,'.game-menu-pane','Map'); await expect(map).toBeVisible(); };
  await openMap();
  await expect(hints).toContainText('Show whole map');
  expect(asked).toEqual(['whole-map.json']);
  await expect.poll(() => shownAt(page,3)).toEqual('black');
  await expect.poll(() => shownAt(page,30)).toEqual('nothing');

  await tap(page,TRIANGLE);
  await expect(hints).toContainText('Hide whole map');
  await expect.poll(() => shownAt(page,30)).toEqual('darker green');
  expect(await shownAt(page,3)).toEqual('black'); // Explored: as before, and on top.
  await page.screenshot({path:info.outputPath('whole-map.png')});
  for (const size of ['large','medium']) {
    await page.evaluate(size => { document.documentElement.dataset.uiSize = size; },size);
    expect(await hints.evaluate(line => line.firstElementChild.getBoundingClientRect().left >= line.getBoundingClientRect().left - 1),'the hints fit at ' + size).toBe(true);
  }

  // The floor below is slow. Back on the first one its late answer changes nothing.
  await tap(page,L2);
  await expect.poll(() => asked).toContain('eight.bin');
  await expect.poll(() => shownAt(page,30)).toEqual('nothing');
  await tap(page,L1);
  await expect.poll(() => shownAt(page,30)).toEqual('darker green');
  arrive();
  await page.waitForTimeout(500);
  expect(await shownAt(page,30)).toEqual('darker green');
  await tap(page,L2);
  await expect.poll(() => shownAt(page,30)).toEqual('darker blue');
  // The file of the floor above is missing: the map says so and goes on.
  await tap(page,SQUARE);
  await expect(map.locator('.gp-amount')).toHaveText('Ground floor');
  await tap(page,L1);
  await expect(note).toHaveText('The whole map did not load.');
  await tap(page,SQUARE);
  await expect.poll(() => shownAt(page,30)).toEqual('darker green');

  // Seen on the whole map is not seen by the player: no way there.
  await stick(page,1,0);
  const start = await at(page);
  await expect.poll(async () => parseInt(await map.locator('.map-view').getAttribute('data-shows')) - start[0],{timeout:30_000}).toBeGreaterThan(25);
  await stick(page,0,0);
  await tap(page,X);
  await expect(note).toHaveText('You have not been there yet.');
  await tap(page,CIRCLE);
  await expect(map).toBeHidden();
  await openMap();
  await expect(hints).toContainText('Hide whole map');
  await tap(page,TRIANGLE);
  await expect(hints).toContainText('Show whole map');
  await expect.poll(() => shownAt(page,30)).toEqual('nothing');
});

test('the mouse has a button for the whole map, only where the host has the files', async ({page}) => {
  test.setTimeout(90_000);
  const files = await wholeMapFiles(), index = files['whole-map.json'];
  delete files['whole-map.json'];
  const asked = await enterWithMap(page,false,files);
  const map = page.getByRole('dialog',{name:'Map'}), button = map.getByRole('button',{name:'Show whole map'});
  const openMap = async () => { await page.locator('.game-menu-btn').click(); await page.locator('.game-menu-pane').getByText('Map',{exact:true}).click(); await expect(map).toBeVisible(); };
  await openMap();
  await expect.poll(() => asked).toEqual(['whole-map.json']);
  await expect(button).toBeHidden();
  await map.getByRole('button',{name:'Close map'}).click();
  files['whole-map.json'] = index;
  await openMap();
  await expect(button).toHaveAttribute('aria-pressed','false');
  await button.click();
  await expect(button).toHaveAttribute('aria-pressed','true');
  await expect.poll(() => shownAt(page,30)).toEqual('darker green');
  await button.click();
  await expect(button).toHaveAttribute('aria-pressed','false');
  await expect.poll(() => shownAt(page,30)).toEqual('nothing');
  await expect(map).toBeVisible();
});
