import { expect, test } from '@playwright/test';
import { carriedAssets } from './mock-assets.mjs';

// #976: with a finger or the mouse alone, wear an item from a bag, take it off, and use one on yourself.

const LOOSE = 113, POTION = 107;

for (const touch of [true, false]) test.describe(touch ? 'touch' : 'mouse', () => {
  test.use(touch ? {viewport:{width:390,height:844},hasTouch:true,isMobile:true} : {viewport:{width:1280,height:720}});

  test('the menu of a carried item', async ({page}, info) => {
    const sent = [];
    let server;
    await page.routeWebSocket(/\/game(\?|$)/, route => {
      server = route.connectToServer();
      // Byte 2 of a frame is its opcode: the mock's 7.6 stream is not encrypted.
      route.onMessage(message => {
        if (Buffer.isBuffer(message)) sent.push(message);
        server.send(message);
      });
    });
    const packets = opcode => sent.filter(message => message[2] === opcode);
    for (const [name, body] of Object.entries(carriedAssets)) await page.route('**/assets/760/' + name, route => route.fulfill({body}));
    await page.goto('/jamera.html?tv=0&autologin=0&telemetry=0&proxy=ws://127.0.0.1:18090');
    await page.getByLabel('Account number',{exact:true}).fill('1');
    await page.getByLabel('Password',{exact:true}).fill('1');
    await page.getByRole('button',{name:'Log in'}).click();
    await page.getByRole('button',{name:/Trinity/}).click();
    // The menu knows an item once the pictures are there.
    await page.waitForFunction(() => window.jameraWorld?.getCreature(window.jameraWorld.playerCreatureId) && window.jameraPixi?.stage.children.length > 0);
    const words = 'fixture inventory';
    server.send(Buffer.from([4 + words.length, 0, 0x96, 1, words.length, 0, ...Buffer.from(words)]));

    const press = locator => touch ? locator.tap() : locator.click();
    const sheet = page.locator('.action-sheet');
    const choose = name => press(sheet.getByRole('button',{name,exact:true}));
    const cells = page.locator('.container-pane .cell.filled');
    const worn = page.locator('.inventory-pane .slot.filled');
    const offers = async (title, labels) => {
      await expect(sheet.locator('.title')).toHaveText(title);
      await expect(sheet.locator('button')).toHaveText([...labels,'Cancel']);
      const box = await sheet.boundingBox(), view = page.viewportSize();
      expect(box.y).toBeGreaterThanOrEqual(0);
      expect(box.y + box.height).toBeLessThanOrEqual(view.height + 1);
      const path = info.outputPath(title + '-' + labels[0] + '.png');
      await page.screenshot({path});
      await info.attach(title + ' ' + labels[0], {path, contentType:'image/png'});
    };

    await press(page.locator('.game-menu-btn'));
    await press(page.locator('.game-menu-pane').getByRole('button',{name:'Inventory',exact:true}));
    await expect(worn).toHaveCount(1);
    await press(worn);
    await expect(cells).toHaveCount(3);

    // On yourself in one step: no crosshair stays, and the server hears of it once.
    await press(cells.nth(1));
    await offers('Item',['Use with…','Use on yourself','Loot','Drop','Trade with…','Look']);
    if (touch) {
      // At the bottom, where the thumb is. Turning the phone does nothing by itself, and the menu still fits.
      const bottom = async () => { const box = await sheet.boundingBox(); return box.y + box.height; };
      expect(await bottom()).toBeCloseTo(844,0);
      const before = sent.filter(message => [0x78,0x82,0x83,0x8c].includes(message[2])).length;
      await page.setViewportSize({width:844,height:390});
      await expect.poll(bottom).toBeCloseTo(390,0);
      expect((await sheet.boundingBox()).y).toBeGreaterThanOrEqual(0);
      await page.setViewportSize({width:390,height:844});
      await expect.poll(bottom).toBeCloseTo(844,0);
      expect(sent.filter(message => [0x78,0x82,0x83,0x8c].includes(message[2])).length).toBe(before);
    }
    await choose('Use on yourself');
    await expect.poll(() => packets(0x83).length).toBe(1);
    await expect(page.locator('.use-with-hint')).toHaveCount(0);
    const [use] = packets(0x83);
    const me = await page.evaluate(() => ({x:window.jameraWorld.playerX, y:window.jameraWorld.playerY, z:window.jameraWorld.playerZ, id:window.jameraWorld.playerCreatureId}));
    expect([use.readUInt16LE(3), use[7], use.readUInt16LE(8)]).toEqual([0xffff, 1, POTION]);
    expect([use.readUInt16LE(11), use.readUInt16LE(13), use[15], use.readUInt16LE(16)]).toEqual([me.x, me.y, me.z, me.id & 0xffff]);

    // Into the bag, which the server refuses to use within 200 ms of the backpack.
    await page.waitForTimeout(250);
    await press(cells.nth(2));
    await offers('Bag',['Open','Loot','Drop','Trade with…','Look']);
    await choose('Open');
    await expect(cells).toHaveCount(1);

    // Wear what lies in it, and take it off again.
    await press(cells);
    await offers('Item',['Wear','Loot','Use with…','Drop','Trade with…','Look']);
    await choose('Wear');
    await expect(worn).toHaveCount(2);
    await expect(cells).toHaveCount(0);
    const move = packets(0x78).at(-1);
    expect([move.readUInt16LE(8), move.readUInt16LE(11), move.readUInt16LE(13)]).toEqual([LOOSE, 0xffff, 6]);
    // Slot 6 of the wire, the left hand.
    await press(page.locator('.inventory-pane .slot').nth(5));
    await offers('Item',['Unequip → backpack','Use with…','Trade with…','Look']);
    await choose('Unequip → backpack');
    await expect(worn).toHaveCount(1);
  });
});
