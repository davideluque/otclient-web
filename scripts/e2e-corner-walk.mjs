// #1266. A thumb pushes a real stick or joystick into a corner, a little at a time as a thumb does.
import {expect, test} from '@playwright/test';
import {mockAssets} from './mock-assets.mjs';
import {fakeController, tap} from './controller-flow.mjs';

const WALKS = {0x65:'north',0x66:'east',0x67:'south',0x68:'west',0x6a:'north-east',0x6b:'south-east',0x6c:'south-west',0x6d:'north-west'};

for (const input of ['controller','touch']) test.describe(input, () => {
  const touch = input === 'touch';
  test.use({viewport:touch ? {width:390,height:844} : {width:1280,height:720}, hasTouch:touch, isMobile:touch});
  test('a push into a corner walks diagonally at once, a turn does not', async ({page},info) => {
    const steps = [];
    page.on('websocket', socket => {
      if (new URL(socket.url()).pathname.endsWith('/game')) socket.on('framesent', ({payload}) => {
        if (Buffer.isBuffer(payload) && WALKS[payload[2]]) steps.push(WALKS[payload[2]]);
      });
    });
    if (!touch) await page.addInitScript(fakeController);
    for (const [name,body] of Object.entries(mockAssets)) await page.route('**/assets/*/' + name, r => r.fulfill({body}));
    await page.goto('/play.html?autologin=0&telemetry=0&tv=0');
    if (!touch) { await expect.poll(() => page.evaluate(() => window.padPolls)).toBeGreaterThan(0); await tap(page,9); }
    await page.getByLabel('Account number',{exact:true}).fill('1');
    await page.getByLabel('Password',{exact:true}).fill('mock');
    await page.getByRole('button',{name:'Log in'}).click();
    await page.locator('.characters button').first().click();
    await page.waitForFunction(() => window.jameraWorld?.getCreature(0x40000001)?.health > 0);
    if (!touch) await tap(page,10); // The first press only wakes the controller.

    const base = touch && await page.locator('.joystick').boundingBox(), cdp = touch && await page.context().newCDPSession(page);
    /** Puts the thumb at each place [degrees from north, how far out] for one picture, and leaves it at the last one for `rest` ms. */
    async function thumb(places, rest) {
      const at = places.map(([degrees,out]) => [Math.sin(degrees * Math.PI / 180) * out, -Math.cos(degrees * Math.PI / 180) * out]);
      if (touch) {
        const point = ([x,y]) => ({x:base.x + base.width / 2 * (1 + x), y:base.y + base.height / 2 * (1 + y)});
        const send = (type,...touchPoints) => cdp.send('Input.dispatchTouchEvent',{type,touchPoints});
        await send('touchStart',point([0,0]));
        for (const one of at) await send('touchMove',point(one));
        await page.waitForTimeout(rest);
        await send('touchEnd');
      } else await page.evaluate(async ([at,rest]) => {
        const {axes} = window.testPad, frame = () => new Promise(requestAnimationFrame);
        for (const [x,y] of at) { axes[0] = x; axes[1] = y; await frame(); }
        await new Promise(done => setTimeout(done,rest));
        axes[0] = axes[1] = 0;
        await frame(); await frame();
      },[at,rest]);
      await page.waitForTimeout(500); // What it still owed.
    }
    const push = degrees => [.2,.4,.6,.8,1].map(out => [degrees,out]);
    // On a slow machine the first push can come before the game listens. From the first step on every push counts.
    await expect(async () => { await thumb(push(0),350); expect(steps.length).toBeGreaterThan(0); }).toPass({timeout:30_000});
    const four = ['north','east','south','west'], corners = ['north-east','south-east','south-west','north-west'];
    for (const side of [0,1,2,3]) for (const off of [0,12]) {
      steps.length = 0;
      await thumb(push(side * 90 + 45 + off),350);
      expect(steps.length).toBeGreaterThan(0);
      expect([...new Set(steps)],`${off} degrees off`).toEqual([corners[side]]);
      steps.length = 0;
      await thumb(push(side * 90 + off),350);
      expect(steps.length).toBeGreaterThan(0);
      expect([...new Set(steps)],`${off} degrees off`).toEqual([four[side]]);
    }
    await page.screenshot({path:info.outputPath(input + '.png')});
    // A quick roll from up to right: one picture in the corner, however slowly this machine draws.
    steps.length = 0;
    await thumb([...push(0),[45,1],[90,1]],350);
    expect(steps.filter(step => corners.includes(step))).toEqual([]);
    expect(steps.at(-1)).toBe('east');
    // A flick is one step. The ones before it are walked first.
    await page.waitForTimeout(1500);
    steps.length = 0;
    await thumb([[45,.6],[45,1],[45,.5],[45,0]],0);
    await expect.poll(() => steps).toEqual(['north-east']);
    await page.waitForTimeout(1000);
    expect(steps).toEqual(['north-east']);
  });
});
