import { expect, test } from '@playwright/test';
import { carriedAssets } from './mock-assets.mjs';

// #976: with a finger or the mouse alone, wear an item from a bag and take it off. A potion has "Use on yourself" where the client knows its name.

const LOOSE = 113;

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
    // On a computer the equipment is open from the start; the backpack opens with the press below.
    if (!touch) await page.addInitScript(() => localStorage.setItem('otclient.openWindows','["battle","inventory"]'));
    await page.goto('/play.html?tv=0&autologin=0&telemetry=0&proxy=ws://127.0.0.1:18090');
    await page.getByLabel('Account number',{exact:true}).fill('1');
    await page.getByLabel('Password',{exact:true}).fill('1');
    await page.getByRole('button',{name:'Log in'}).click();
    await page.getByRole('button',{name:/Trinity/}).click();
    // The menu knows an item once the pictures are there.
    await page.waitForFunction(() => window.jameraWorld?.getCreature(window.jameraWorld.playerCreatureId) && window.jameraPixi?.stage.children.length > 0);
    const words = 'fixture inventory';
    server.send(Buffer.from([4 + words.length, 0, 0x96, 1, words.length, 0, ...Buffer.from(words)]));

    const press = locator => touch ? locator.tap() : locator.click();
    /** The menu of a thing: a click would use it at once. */
    const ask = async locator => {
      if (!touch) return locator.click({button:'right'});
      await locator.tap();
      await page.locator('.inventory-page .more').tap();
    };
    const sheet = page.locator('.action-sheet');
    const choose = name => press(sheet.getByRole('button',{name,exact:true}));
    let cells = page.locator(touch ? '.inventory-page .pack .cell.filled' : '.container-pane .cell.filled');
    const worn = page.locator(touch ? '.inventory-page .slot.filled' : '.inventory-pane .slot.filled');
    const offers = async (title, labels) => {
      await expect(sheet.locator('.title')).toHaveText(title);
      await expect(sheet.locator('button')).toHaveText([...labels.map(label => !touch && label === 'Look' ? 'Look (Shift)' : label),'Cancel']);
      const box = await sheet.boundingBox(), view = page.viewportSize();
      expect(box.y).toBeGreaterThanOrEqual(0);
      expect(box.y + box.height).toBeLessThanOrEqual(view.height + 1);
      const path = info.outputPath(title + '-' + labels[0] + '.png');
      await page.screenshot({path});
      await info.attach(title + ' ' + labels[0], {path, contentType:'image/png'});
    };

    if (touch) {
      await press(page.locator('.game-menu-btn'));
      await press(page.locator('.game-menu-pane').getByRole('button',{name:'Inventory',exact:true}));
    }
    await expect(worn).toHaveCount(1);
    await press(worn);
    await expect(cells).toHaveCount(3);

    // The 7.6 files have no names, so the menu never offers to use an unknown thing on you.
    await ask(cells.nth(1));
    await offers('Item',['Use with…','Put on a hotkey…','Drop','Trade with…','Look']); // It lies in the backpack already.
    if (!touch) {
      // A small menu beside the mouse, as on the ground.
      const box = await sheet.boundingBox(), cell = await cells.nth(1).boundingBox();
      expect(Math.abs(box.x - (cell.x + cell.width / 2))).toBeLessThan(2);
      expect(box.width).toBeLessThan(320);
    }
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
    if (touch) await choose('Cancel'); else await page.keyboard.press('Escape');

    if (!touch) {
      const looks = () => packets(0x8c).length, still = async () => { await expect(sheet).toHaveCount(0); await expect(page.locator('.use-with-hint')).toHaveCount(0); };
      const potion = cells.nth(1), box = await potion.boundingBox();
      await potion.click({modifiers:['Shift']});
      await expect.poll(looks).toBe(1);
      await potion.hover();
      for (const button of ['left','right']) await page.mouse.down({button});
      await page.waitForTimeout(700); // As long as a press that stays.
      for (const button of ['left','right']) await page.mouse.up({button});
      await expect.poll(looks).toBe(2);
      await still();
      await potion.click({modifiers:['Alt']});
      await potion.click({modifiers:['Alt'],button:'right'});
      await still();
      // A click aims it, and the right button calls that off, also on a thing.
      await potion.click();
      await expect(page.locator('.use-with-hint')).toBeVisible();
      await potion.click({button:'right'});
      await still();
      await potion.click({modifiers:['Control'],position:{x:box.width / 2,y:box.height / 2}});
      await offers('Item',['Use with…','Put on a hotkey…','Drop','Trade with…','Look']);
      await page.keyboard.press('Escape');
      expect(sent.filter(message => [0x78,0x83].includes(message[2]))).toEqual([]);
      expect(looks()).toBe(2);
    }

    // Into the bag, which the server refuses to use within 200 ms of the backpack.
    await page.waitForTimeout(250);
    if (touch) {
      await cells.nth(2).tap();
      await expect(cells).toHaveCount(3);
      cells = page.locator('.inventory-page .other .cell.filled');
    } else await ask(cells.nth(2));
    if (!touch) { // A tap opens it at once.
      await offers('Bag',['Open','Open in new window (Ctrl)','Drop','Trade with…','Look']);
      await choose('Open');
    }
    await expect(cells).toHaveCount(1);

    // Wear what lies in it, and take it off again.
    await ask(cells);
    await offers('Item',['Wear','Loot','Use with…','Drop','Trade with…','Look']);
    await choose('Wear');
    await expect(worn).toHaveCount(2);
    await expect(cells).toHaveCount(0);
    const move = packets(0x78).at(-1);
    expect([move.readUInt16LE(8), move.readUInt16LE(11), move.readUInt16LE(13)]).toEqual([LOOSE, 0xffff, 6]);
    // Slot 6 of the wire, the left hand.
    await ask(page.locator(touch ? '.inventory-page [data-place="6"]' : '.inventory-pane [data-place="6"]'));
    await offers('Item',['Unequip → backpack','Move to bag','Use with…','Trade with…','Look']);
    if (!touch) {
      // In the lower right corner the menu still fits: it opens to the other side.
      await page.keyboard.press('Escape');
      const pane = await page.locator('.inventory-pane').boundingBox(), handle = await page.locator('.inventory-pane .drag-handle').boundingBox();
      await page.mouse.move(handle.x + 30, handle.y + handle.height / 2);
      await page.mouse.down();
      await page.mouse.move(handle.x + 30 + 1280 - pane.x - pane.width, handle.y + handle.height / 2 + 720 - pane.y - pane.height, {steps:5});
      await page.mouse.up();
      await page.locator('.inventory-pane .slot').nth(5).click({modifiers:['Control']});
      const box = await sheet.boundingBox();
      expect(box.x + box.width).toBeLessThanOrEqual(1280);
      expect(box.y + box.height).toBeLessThanOrEqual((await page.locator('.quick-chat').boundingBox()).y);
      const path = info.outputPath('corner.png');
      await page.screenshot({path});
      await info.attach('corner', {path, contentType:'image/png'});
    }
    await choose('Unequip → backpack');
    await expect(worn).toHaveCount(1);
  });

  // The 8.60 mock behind its own proxy, as in e2e-login-860.mjs: its asset set has a file with names.
  test('a potion known by name, on yourself in one step', async ({page}) => {
    const errors = [];
    page.on('console', message => { if (/Unhandled opcode|dropped (corrupt frame|malformed packet)/i.test(message.text())) errors.push(message.text()); });
    await page.route('**/assets/860/*', route => {
      const body = carriedAssets[new URL(route.request().url()).pathname.split('/').pop()];
      return body ? route.fulfill({body}) : route.fulfill({status:404});
    });
    if (!touch) await page.addInitScript(() => localStorage.setItem('otclient.openWindows','["battle","inventory"]'));
    await page.goto('/play.html?version=860&tv=0&autologin=0&telemetry=0&proxy=ws://127.0.0.1:28090');
    await page.getByLabel('Account name',{exact:true}).fill('mockaccount');
    await page.getByLabel('Password',{exact:true}).fill('secret');
    await page.getByRole('button',{name:'Log in'}).click();
    await page.getByRole('button',{name:/Trinity/}).click();
    await page.waitForFunction(() => window.jameraWorld?.tileRevision > 0 && window.jameraPixi?.stage.children.length > 0);
    const chat = page.locator('.quick-chat');
    // Right after the login a key can come too early for the chat on a busy machine.
    await expect(async () => {
      if (!await chat.isVisible()) await page.keyboard.press('Enter');
      await expect(chat).toBeVisible({timeout:2000});
    }).toPass({timeout:30_000});
    await chat.getByRole('textbox',{name:'Chat message'}).fill('fixture inventory');
    await chat.getByRole('button',{name:'Send message'}).click();
    if (touch) await page.getByRole('button',{name:'Close chat',exact:true}).click();

    const press = locator => touch ? locator.tap() : locator.click();
    if (touch) {
      await press(page.locator('.game-menu-btn'));
      await press(page.locator('.game-menu-pane').getByRole('button',{name:'Inventory',exact:true}));
    }
    await press(page.locator(touch ? '.inventory-page .slot.filled' : '.inventory-pane .slot.filled'));
    const potion = page.locator(touch ? '.inventory-page .pack .cell.filled' : '.container-pane .cell.filled').nth(1);
    await (touch ? potion.tap() : potion.click({button:'right'}));
    if (touch) {
      const use = page.locator('.inventory-page .use');
      await expect(use.locator('small')).toHaveText('hold: on you');
      await page.locator('.inventory-page .more').tap();
    }
    const sheet = page.locator('.action-sheet');
    await expect(sheet.locator('.title')).toHaveText('Health potion');
    await expect(sheet.locator('button')).toHaveText(['Use on yourself','Use with…','Put on a hotkey…','Drop','Trade with…','Never loot this',touch ? 'Look' : 'Look (Shift)','Cancel']);
    await press(sheet.getByRole('button',{name:'Use on yourself',exact:true}));
    // The server heard of the potion, on the player's own tile, and no crosshair stays.
    await page.waitForFunction(() => window.jameraChat.manager.speechBubbles.some(bubble => bubble.text.includes('Used 107 at 100, 100, 7.')));
    expect(errors).toEqual([]);
    await expect(page.locator('.use-with-hint')).toHaveCount(0);
  });
});
