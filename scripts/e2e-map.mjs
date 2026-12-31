import {expect, test} from '@playwright/test';
import {mockAssets} from './mock-assets.mjs';
import {fakeController, press, select, tap} from './controller-flow.mjs';

const X = 0, CIRCLE = 1, SQUARE = 2, TRIANGLE = 3, L1 = 4, R1 = 5, L2 = 6, R2 = 7, OPTIONS = 9, RIGHT = 15, TOUCHPAD = 17;

async function enter(page, controller, size = {width:1280,height:720}) {
  await page.setViewportSize(size);
  if (controller) await page.addInitScript(fakeController);
  for (const [name,body] of Object.entries(mockAssets)) await page.route('**/assets/760/' + name, r => r.fulfill({body}));
  await page.goto('/play.html?autologin=0&telemetry=0&debug=1&' + (controller ? 'tv=1' : 'tv=0&gamepad=0') + '&proxy=ws://127.0.0.1:18090');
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

  // A press in the very frame a panel closes still belongs to that panel, and a slow machine draws few frames.
  const closed = await page.evaluate(() => window.padPolls);
  await page.waitForFunction(closed => window.padPolls >= closed + 2, closed);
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
  const saved = () => page.evaluate(() => Object.keys(localStorage).filter(key => key.startsWith('otclient.map.markers:')).map(key => [key.split('/').pop(), JSON.parse(localStorage.getItem(key))]));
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

test('I opens and closes the inventory, and M opens the map', async ({page}, info) => {
  test.setTimeout(120_000);
  await page.addInitScript(() => localStorage.setItem('otclient.openWindows','[]')); // A computer starts with it open.
  await enter(page,false);
  const map = page.getByRole('dialog',{name:'Map'}), editor = page.locator('.marker-editor'), inventory = page.locator('.inventory-pane');
  const neither = async () => { await page.keyboard.press('i'); await page.keyboard.press('m'); await expect(inventory).toBeHidden(); await expect(map).toBeHidden(); };
  await page.keyboard.press('i');
  await expect(inventory).toBeVisible();
  await page.keyboard.press('i');
  await expect(inventory).toBeHidden();

  // Held, it is still the M that opened the map. The buttons wait as soon as a marker is asked for.
  await page.keyboard.down('m');
  await expect(map).toBeVisible();
  await page.keyboard.down('m');
  await page.keyboard.down('m');
  await page.keyboard.up('m');
  await expect(map.getByRole('button',{name:'Center'})).toBeEnabled();
  await page.keyboard.press('m');
  await expect(editor).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(editor).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(map).toBeHidden();

  await page.keyboard.press('Enter');
  const field = page.getByRole('region',{name:'Quick chat'}).getByRole('textbox',{name:'Chat message'});
  await expect(field).toBeFocused();
  await neither();
  await expect(field).toHaveValue('im');
  await page.keyboard.press('Escape');

  const menu = page.locator('.game-menu-pane');
  await page.locator('.game-menu-btn').click();
  await expect(menu).toBeVisible();
  await neither();
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();

  // The list of all keys fits on the page.
  await page.keyboard.press('F10');
  const help = page.getByRole('dialog',{name:'Keyboard controls'});
  await expect(help).toContainText('Open the large map');
  for (const [width,height] of [[1280,720],[1024,576]]) for (const size of ['medium','large']) {
    await page.setViewportSize({width,height});
    // After the page has answered the new size of the window.
    await page.evaluate(size => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => { document.documentElement.dataset.uiSize = size; done(); }))),size);
    await page.screenshot({path:info.outputPath('keys-' + size + '-' + width + '.png')});
    const box = await help.boundingBox();
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(width);
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.y + box.height).toBeLessThanOrEqual(height);
    expect(await help.evaluate(el => Math.max(el.scrollHeight - el.clientHeight, el.scrollWidth - el.clientWidth))).toBeLessThanOrEqual(0);
  }
});

test.describe('on a phone', () => {
  const phone = {width:390,height:844};
  test.use({viewport:phone,hasTouch:true,isMobile:true});
  test('a finger opens the map from the menu and closes it', async ({page}, info) => {
    test.setTimeout(90_000);
    await enter(page,false,phone);
    const map = page.getByRole('dialog',{name:'Map'}), menu = page.locator('.game-menu-pane'), joystick = page.locator('.joystick');
    await expect(joystick).toBeVisible();
    await page.locator('.game-menu-btn').tap();
    await menu.getByRole('button',{name:'Map',exact:true}).tap();
    await expect(map).toBeVisible();
    await expect(menu).toBeHidden();
    await expect.poll(() => colours(page),{timeout:15_000}).toBeGreaterThan(2);
    await page.screenshot({path:info.outputPath('map-phone.png')});
    await map.getByRole('button',{name:'Close map'}).tap();
    await expect(map).toHaveCount(0);
    // The game has the finger again.
    await expect(joystick).toBeVisible();
    await page.locator('.game-menu-btn').tap();
    await expect(menu).toBeVisible();
  });
});
