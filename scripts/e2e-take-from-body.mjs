import { expect, test } from '@playwright/test';
import { mockAssets } from './mock-assets.mjs';

// #976: one tap or click takes a thing from a dead body, a press that stays opens its menu. All of it over a slow connection.

const BAG = 106, FOOD = 107, STACK = 114, DELAY_MS = 150;
const ways = {
  finger: { tv: 0, use: {viewport:{width:390,height:844},hasTouch:true,isMobile:true} },
  mouse: { tv: 0, use: {viewport:{width:1280,height:720}} },
  // It has one button, so that has to be enough.
  'pointer of a TV': { tv: 1, use: {viewport:{width:1280,height:720}} },
};

for (const [way, {tv, use}] of Object.entries(ways)) test.describe(way, () => {
  test.use(use);

  test('take from a body, all, a part and quickly one after the other', async ({page}, info) => {
    const touch = way === 'finger', moves = [], uses = [];
    // Keep window 0 for the body and count every use, including a premature one of the nested bag.
    if (way === 'mouse') await page.addInitScript(() => localStorage.setItem('otclient.openWindows','["battle","inventory"]'));
    let server, delay = 0;
    await page.routeWebSocket(/\/game(\?|$)/, route => {
      server = route.connectToServer();
      const late = send => message => { if (delay) setTimeout(send, delay, message); else send(message); };
      const up = late(message => server.send(message)), down = late(message => route.send(message));
      route.onMessage(message => {
        // Byte 2 of a frame is its opcode: the mock's 7.6 stream is not encrypted.
        if (Buffer.isBuffer(message) && message[2] === 0x78) moves.push([message.readUInt16LE(8), message[16]]);
        if (Buffer.isBuffer(message) && message[2] === 0x82) uses.push([message.readUInt16LE(8), message[7]]);
        up(message);
      });
      server.onMessage(down);
    });
    for (const [name, body] of Object.entries(mockAssets)) await page.route('**/assets/760/' + name, route => route.fulfill({body}));
    await page.goto('/play.html?tv=' + tv + '&autologin=0&telemetry=0&proxy=ws://127.0.0.1:18090');
    await page.getByLabel('Account number',{exact:true}).fill('1');
    await page.getByLabel('Password',{exact:true}).fill('1');
    await page.getByRole('button',{name:'Log in'}).click();
    await page.getByRole('button',{name:/Trinity/}).click();
    await page.waitForFunction(() => window.jameraWorld?.getCreature(window.jameraWorld.playerCreatureId) && window.jameraPixi?.stage.children.length > 0);
    const say = words => server.send(Buffer.from([4 + words.length, 0, 0x96, 1, words.length, 0, ...Buffer.from(words)]));
    say('fixture loot');
    await page.waitForFunction(() => window.jameraWorld.getTile(100,100,7)?.items.some(item => item.id === 118));
    delay = DELAY_MS;
    // The use of the body that lies under the player: its tile, 118, stack position 2, window 0.
    server.send(Buffer.from([10, 0, 0x82, 100, 0, 100, 0, 7, 118, 0, 2, 0]));

    // On a phone a body is a low row.
    const pane = page.locator(touch ? '.body-row' : '.container-pane'), cells = pane.locator('.cell.filled'), sheet = page.locator('.action-sheet');
    await expect(cells).toHaveCount(3);
    await expect(pane.locator(touch ? '.hint' : '.note')).toHaveText(touch ? 'Tap to take, hold for more' : way === 'mouse' ? 'Click to take, right click for more' : 'Click to take, hold for more');
    const press = locator => touch ? locator.tap() : locator.click();
    const spots = (await cells.evaluateAll(all => all.map(cell => cell.getBoundingClientRect().toJSON()))).map(box => ({x: box.x + box.width / 2, y: box.y + box.height / 2}));
    const at = ({x, y}) => touch ? page.touchscreen.tap(x, y) : page.mouse.click(x, y);
    /** Opens the menu: with the right button of a mouse, and by holding where there is only one. */
    const hold = async ({x, y}) => {
      if (way === 'mouse') { await page.mouse.click(x, y, {button:'right'}); return; }
      if (!touch) {
        await page.mouse.move(x, y);
        await page.mouse.down();
        await expect(sheet).toBeVisible();
        await page.mouse.up();
        return;
      }
      const cdp = await page.context().newCDPSession(page);
      await cdp.send('Input.dispatchTouchEvent', {type:'touchStart',touchPoints:[{x,y}]});
      await expect(sheet).toBeVisible();
      await cdp.send('Input.dispatchTouchEvent', {type:'touchEnd',touchPoints:[]});
    };
    const shot = async name => {
      const path = info.outputPath(name + '.png');
      await page.screenshot({path});
      await info.attach(name, {path, contentType:'image/png'});
    };

    await shot('rest');
    await hold(spots[0]);
    await expect(sheet.locator('button')).toHaveText(['Use','Put on a hotkey…','Loot','Use with…','Drop','Only a part…','Trade with…',way === 'mouse' ? 'Look (Shift)' : 'Look','Cancel']);
    await shot('menu');
    expect(moves).toEqual([]); // Letting go neither took it nor chose anything.
    await press(sheet.getByRole('button',{name:'Only a part…',exact:true}));
    await expect(sheet.locator('output')).toHaveText('2');
    await press(sheet.getByRole('button',{name:'One more',exact:true}));
    await expect(sheet.locator('output')).toHaveText('3');
    await shot('part');
    await press(sheet.getByRole('button',{name:'Loot',exact:true}));

    if (way === 'mouse') {
      // The menu right after a quick take, before any answer: the bag is opened where it lies by then, one place further up.
      await at(spots[1]);
      await hold(spots[2]);
      await sheet.getByRole('button',{name:'Open',exact:true}).click();
      expect(uses).toEqual([]);
      await expect(page.locator('.container-pane .name')).toHaveText('Nested bag');
      expect(uses).toEqual([[BAG,1]]);
      await shot('nested');
      await page.getByRole('button',{name:'Up',exact:true}).click();
      await expect(cells).toHaveCount(2);
    }

    // Quick blind presses where they lay, most of them before any answer: nothing may go twice, or in the place of another.
    const [first, ...others] = spots;
    for (let round = 0; round < 2; round++) for (const spot of others) await at(spot);
    await expect.poll(async () => {
      if (await cells.count()) await at(first);
      return cells.count();
    }, {intervals:[50]}).toBe(0);
    await page.waitForTimeout(4 * DELAY_MS);
    expect(moves[0]).toEqual([STACK,3]);
    expect(moves.slice(1).sort()).toEqual([[BAG,1],[FOOD,1],[STACK,2]]);
    await expect(pane.locator('.window')).toHaveCount(touch ? 0 : 1); // The empty row closes by itself.
    await shot('empty');
  });
});
