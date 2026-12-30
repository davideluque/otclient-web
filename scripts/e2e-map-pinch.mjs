/* global Buffer, window, visualViewport, Event */
import {expect, test} from '@playwright/test';
import {automapAssets} from './mock-assets.mjs';
import {waitForBounces} from './lib/pressBounce.mjs';

test.use({hasTouch:true, isMobile:true});

for (const [width,height] of [[390,844],[844,390]]) test('pinch the large map at ' + width + 'x' + height, async ({page,browserName}) => {
  test.skip(browserName !== 'chromium', 'Two real fingers use CDP');
  await page.setViewportSize({width,height});
  await page.addInitScript(() => { window.ongesturestart = null; }); // Also exercise Safari's double tap handler.
  const walks = [];
  page.on('websocket', socket => socket.on('framesent', ({payload}) => {
    if (Buffer.isBuffer(payload) && payload[2] >= 0x64 && payload[2] <= 0x6d && payload[2] !== 0x69) walks.push(payload[2]);
  }));
  for (const [file,body] of Object.entries(automapAssets)) await page.route('**/assets/760/' + file,r => r.fulfill({body}));
  await page.goto('/play.html?tv=0&gamepad=0&autologin=0&telemetry=0');
  await page.getByLabel('Account number',{exact:true}).fill('1');
  await page.getByLabel('Password',{exact:true}).fill('mock');
  await page.getByRole('button',{name:'Log in'}).tap();
  await page.locator('.characters button').first().tap();
  await page.waitForFunction(() => window.jameraWorld?.getTile(100,100,7));
  await page.locator('.game-menu-btn').tap();
  await page.locator('.game-menu-pane').getByRole('button',{name:'Map',exact:true}).tap();
  const view = page.locator('.map-view'), canvas = view.locator('canvas');
  await expect(view).toHaveCSS('touch-action','none');
  expect(await canvas.evaluate(el => {
    window.mapClicks = 0;
    el.addEventListener('click', () => window.mapClicks++);
    return ['gesturestart','gesturechange'].map(type => el.dispatchEvent(new Event(type,{bubbles:true,cancelable:true})));
  })).toEqual([false,false]);
  await waitForBounces(page);
  const box = await canvas.boundingBox();
  const cx = box.x + box.width/2, cy = box.y + box.height/2;
  const cdp = await page.context().newCDPSession(page);
  const touch = (type,touchPoints) => cdp.send('Input.dispatchTouchEvent',{type,touchPoints});
  const pair = (radius,x = 0,y = 0) => [-1,1].map((side,id) => ({x:cx+x+side*radius,y:cy+y,id}));
  const step = size => Math.round(size*height/720);
  const shows = (tile,x = 100.5,y = 100.5) => expect(view).toHaveAttribute('data-shows', Math.floor(x)+','+Math.floor(y)+' at '+tile);
  const picture = async when => {
    await waitForBounces(page);
    await page.screenshot({path:'test-results/final/map-'+width+'x'+height+'-'+when+'.png'});
  };
  const initial = step(6);
  await shows(initial);
  // Wait for the explored tiles around the white cross.
  await expect.poll(() => canvas.evaluate(c => c.getContext('2d').getImageData(c.width/2+12,c.height/2+8,1,1).data[3])).toBe(255);
  await picture('before');

  const anchorX = 100.5-18/initial, anchorY = 100.5+12/initial;
  await touch('touchStart',pair(35,-18,12));
  await touch('touchMove',pair(70,-18,12));
  await shows(initial*2,anchorX+18/(initial*2),anchorY-12/(initial*2));
  await touch('touchMove',pair(70,-6,3));
  await shows(initial*2,anchorX+6/(initial*2),anchorY-3/(initial*2));
  const fingers = pair(77,-6,3), live = initial*77/35;
  await touch('touchMove',fingers);
  await shows(live,anchorX+6/live,anchorY-3/live);
  await touch('touchEnd',[fingers[0]]);
  await touch('touchMove',[{...fingers[1],x:fingers[1].x+16,y:fingers[1].y-12}]);
  await shows(live,anchorX-10/live,anchorY+9/live);
  await touch('touchEnd',[]);
  const near = step(12);
  await shows(near,anchorX-10/near,anchorY+9/near);
  await picture('after');

  const center = async tile => {
    await view.getByRole('button',{name:'Center'}).tap();
    await waitForBounces(page);
    await shows(tile);
  };
  await center(near);
  await touch('touchStart',pair(100));
  await touch('touchMove',pair(47));
  await shows(near*47/100);
  await touch('touchEnd',[]);
  await shows(initial);
  for (const [from,to,limit] of [[20,90,step(18)],[110,8,step(2)]]) {
    await touch('touchStart',pair(from));
    await touch('touchMove',pair(to));
    await shows(limit);
    await touch('touchEnd',[]);
    await shows(limit);
  }
  await touch('touchStart',pair(15));
  await page.waitForTimeout(600); // Past the marker hold time.
  await touch('touchEnd',[pair(15)[1]]);
  await touch('touchEnd',[]);
  // Two close fingers released quickly must not become a double tap.
  await touch('touchStart',pair(15));
  await touch('touchEnd',[]);
  expect(await page.evaluate(() => window.mapClicks)).toBe(0);
  await expect(page.locator('.marker-editor')).toHaveCount(0);
  await expect(view.locator('.map-note')).toHaveText('');
  expect(await page.evaluate(() => visualViewport.scale)).toBe(1);
  expect(walks).toEqual([]);

  await view.getByRole('button',{name:'Zoom in'}).tap();
  await shows(step(3));
  await touch('touchStart',[{x:cx,y:cy}]);
  await touch('touchMove',[{x:cx-24,y:cy}]);
  await touch('touchEnd',[]);
  await shows(step(3),100.5+24/step(3));
  await center(step(3));
  await touch('touchStart',[{x:cx,y:cy}]);
  const editor = page.locator('.marker-editor');
  await expect(editor).toBeVisible();
  await touch('touchEnd',[]);
  await editor.getByRole('button',{name:'Cancel'}).tap();
  await expect(editor).toHaveCount(0);
  await center(step(3));

  // Lift the second finger first. The very next tap must walk exactly once.
  await touch('touchStart',pair(10*step(3)));
  await touch('touchMove',pair(10*near));
  await shows(near);
  await touch('touchEnd',[pair(10*near)[1]]);
  await touch('touchEnd',[]);
  await expect(view.locator('.map-note')).toHaveText('');
  expect(walks).toEqual([]);
  await page.touchscreen.tap(cx+2*near,cy);
  await expect(view).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => [window.jameraWorld.playerX,window.jameraWorld.playerY])).toEqual([102,100]);
  expect(walks).toEqual([0x64]);
});
