import { expect, test } from '@playwright/test';
import { mockAssets } from './mock-assets.mjs';

// #976: everything a tile offers, for a finger that is held on it and for Ctrl + click.

const LOOSE = 113, OPCODES = {move:0x78, use:0x82, look:0x8c, walk:0x64};

for (const touch of [true, false]) test.describe(touch ? 'touch' : 'mouse', () => {
  test.use(touch ? {viewport:{width:390,height:844},hasTouch:true,isMobile:true} : {viewport:{width:1280,height:720}});

  test('the menu of a tile', async ({page}, info) => {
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
    const packets = kind => sent.filter(message => message[2] === OPCODES[kind]);
    const acted = () => sent.filter(message => Object.values(OPCODES).includes(message[2])).length;
    for (const [name, body] of Object.entries(mockAssets)) await page.route('**/assets/760/' + name, route => route.fulfill({body}));
    await page.goto('/jamera.html?tv=0&autologin=0&telemetry=0&proxy=ws://127.0.0.1:18090');
    await page.getByLabel('Account number',{exact:true}).fill('1');
    await page.getByLabel('Password',{exact:true}).fill('1');
    await page.getByRole('button',{name:'Log in'}).click();
    await page.getByRole('button',{name:/Trinity/}).click();
    await page.waitForFunction(() => window.jameraWorld?.getCreature(window.jameraWorld.playerCreatureId) && window.jameraPixi?.stage.children.length > 0);
    const words = 'fixture world pickup';
    server.send(Buffer.from([4 + words.length, 0, 0x96, 1, words.length, 0, ...Buffer.from(words)]));
    await page.waitForFunction(id => window.jameraWorld.getTile(100,100,7)?.items.some(item => item.id === id), LOOSE);

    const sheet = page.locator('.action-sheet'), backdrop = page.locator('.action-sheet-backdrop');
    const press = locator => touch ? locator.tap() : locator.click();
    const choose = name => press(sheet.getByRole('button',{name,exact:true}));
    const cdp = touch ? await page.context().newCDPSession(page) : null;
    /** The middle of a tile, seen from the player's: found through the name above the player. */
    const spot = (dx, dy) => page.waitForFunction(([dx,dy]) => {
      const app = window.jameraPixi;
      let plate = null;
      const find = node => { if (node.text === 'Trinity') plate = node; node.children?.forEach(find); };
      find(app.stage);
      if (!plate) return null;
      const box = app.canvas.getBoundingClientRect(), bounds = plate.getBounds(), size = 32 * app.stage.scale.x;
      return {x:box.x + bounds.x + bounds.width / 2 + dx * size, y:box.y + bounds.y + bounds.height + size * (.6 + dy)};
    }, [dx,dy]).then(handle => handle.jsonValue());
    /** After the phone turned, the map needs a moment to find its new place. */
    const tile = async (dx, dy) => {
      for (let last = await spot(dx, dy);;) {
        await page.waitForTimeout(300);
        const now = await spot(dx, dy);
        if (now.x === last.x && now.y === last.y) return now;
        last = now;
      }
    };
    const finger = (type, at) => cdp.send('Input.dispatchTouchEvent',{type, touchPoints:at ? [{x:at.x, y:at.y}] : []});
    /** Opens the menu there. With a finger it checks that the sheet is in reach and that lifting the finger chooses nothing. */
    const open = async (dx, dy) => {
      const at = await tile(dx, dy);
      if (!touch) {
        await page.mouse.click(at.x, at.y, {button:'right'});
        // Small, with its corner at the mouse.
        const box = await sheet.boundingBox();
        expect([Math.abs(box.x - at.x), Math.abs(box.y - at.y)].every(far => far < 2)).toBe(true);
        return;
      }
      const before = acted();
      await finger('touchStart', at);
      await expect(sheet).toBeVisible();
      const box = await sheet.boundingBox(), view = page.viewportSize();
      expect(box.y).toBeGreaterThanOrEqual(0);
      expect(box.y + box.height).toBeLessThanOrEqual(view.height + 1);
      expect(at.x < box.x || at.x > box.x + box.width || at.y < box.y || at.y > box.y + box.height, 'the sheet is not under the finger').toBe(true);
      for (const button of await sheet.locator('button').all()) expect((await button.boundingBox()).height).toBeGreaterThanOrEqual(44);
      await finger('touchEnd');
      await page.waitForTimeout(400);
      await expect(sheet).toBeVisible();
      expect(acted()).toBe(before);
    };
    const picture = async name => {
      const path = info.outputPath(name + '.png');
      await page.screenshot({path});
      await info.attach(name, {path, contentType:'image/png'});
    };

    const own = touch ? ['Pick up','Move','Look','Cancel'] : ['Look (Shift)','Pick up','Move','Cancel'];
    await open(0,0);
    await expect(sheet.locator('button')).toHaveText(own);
    await picture('own tile');

    if (touch) {
      await choose('Cancel');
      // A page that stands still hears of the finger late. What it did meanwhile still counts: a drag, and no menu.
      const from = await tile(0,0), beside = await tile(0,-1), ghost = page.locator('.world-item-drag');
      await finger('touchStart', from);
      const still = page.evaluate(() => { const end = performance.now() + 900; while (performance.now() < end); });
      await page.waitForTimeout(100);
      await Promise.all([still, finger('touchMove', beside)]);
      await expect(ghost).toBeVisible();
      await page.waitForTimeout(700);
      await expect(sheet).toHaveCount(0);
      await finger('touchMove', from); // Where it was, so nothing is sent.
      await finger('touchEnd');
      await expect(ghost).toHaveCount(0);
      await open(0,0);
    }

    // Move asks for the place, and the next tap or click answers.
    await choose('Move');
    await expect(page.locator('.use-with-hint')).toContainText('Tap where to put it');
    const to = await tile(0,-1);
    if (touch) await page.touchscreen.tap(to.x, to.y); else await page.mouse.click(to.x, to.y);
    await expect.poll(() => packets('move').length).toBe(1);
    const [move] = packets('move');
    expect([move.readUInt16LE(3), move.readUInt16LE(5), move.readUInt16LE(8), move.readUInt16LE(11), move.readUInt16LE(13)]).toEqual([100, 100, LOOSE, 100, 99]);
    expect(packets('walk')).toHaveLength(0);

    // Something else to do than to walk there: a door.
    await open(1,0);
    await expect(sheet.locator('button').nth(touch ? 0 : 1)).toHaveText('Open');
    if (touch) {
      // Beside the menu closes it, and does nothing else.
      const before = acted();
      await backdrop.tap({position:{x:20,y:20}});
      await expect(sheet).toBeHidden();
      expect(acted()).toBe(before);

      // On its side, with the chat open and hidden, and at another place each time.
      await page.setViewportSize({width:844,height:390});
      await open(1,0);
      await picture('sideways');
      await choose('Cancel');
      await page.setViewportSize({width:390,height:844});
      await expect(page.locator('.quick-chat')).toBeVisible(); // Upright it is open again.
      await open(0,0);
      await picture('chat open');
      await choose('Cancel');
      await page.getByRole('button',{name:'Close chat',exact:true}).tap();
      await open(0,3);
      await picture('three tiles below');
      await choose('Look');
    } else {
      await page.keyboard.press('Escape');
      await expect(sheet).toBeHidden();
      // One click does it at once, without the menu and without a step.
      const door = await tile(1,0);
      await page.mouse.click(door.x, door.y);
      await expect.poll(() => packets('use').length).toBe(1);
      await expect(sheet).toBeHidden();
      expect(packets('walk')).toHaveLength(0);
      const at = await tile(0,0);
      await page.keyboard.down('Shift');
      await page.mouse.click(at.x, at.y);
      await page.keyboard.up('Shift');
    }
    await expect.poll(() => packets('look').length).toBe(1);

    await open(0,0);
    await choose('Pick up');
    await expect.poll(() => packets('move').length).toBe(2);
    await page.waitForFunction(id => !window.jameraWorld.getTile(100,100,7).items.some(item => item.id === id), LOOSE);
    expect(packets('walk')).toHaveLength(0);
  });
});
