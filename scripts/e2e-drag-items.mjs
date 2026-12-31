import { expect, test } from '@playwright/test';
import { dragAssets } from './mock-assets.mjs';

// #976: the mouse drags things between bags, the player and the floor, and a pile asks how many. All of it over a slow connection.

const BAG = 106, FOOD = 107, LOOSE = 113, STACK = 114, DELAY_MS = 150, HAND = 6, ANY = 255;
test.use({viewport:{width:1280,height:720}});

test('drag things with the mouse', async ({page}, info) => {
  // Open the equipment and backpack by hand below, so that exactly one use goes out.
  await page.addInitScript(() => localStorage.setItem('otclient.openWindows','["battle"]'));
  const sent = [];
  let server, held;
  await page.routeWebSocket(/\/game(\?|$)/, route => {
    server = route.connectToServer();
    route.onMessage(message => {
      if (Buffer.isBuffer(message)) sent.push(message);
      setTimeout(() => { if (held) held.push(message); else server.send(message); }, DELAY_MS);
    });
    server.onMessage(message => { setTimeout(() => route.send(message), DELAY_MS); });
  });
  // Byte 2 of a frame is its opcode: the mock's 7.6 stream is not encrypted.
  const packets = opcode => sent.filter(message => message[2] === opcode);
  /** What was moved, where to, and how many. */
  const moves = () => packets(0x78).map(message => [message.readUInt16LE(8), message.readUInt16LE(11), message.readUInt16LE(13), message[15], message[16]]);
  for (const [name, body] of Object.entries(dragAssets)) await page.route('**/assets/760/' + name, route => route.fulfill({body}));
  await page.goto('/play.html?tv=0&autologin=0&telemetry=0&proxy=ws://127.0.0.1:18090');
  await page.getByLabel('Account number',{exact:true}).fill('1');
  await page.getByLabel('Password',{exact:true}).fill('1');
  await page.getByRole('button',{name:'Log in'}).click();
  await page.getByRole('button',{name:/Trinity/}).click();
  await page.waitForFunction(() => window.jameraWorld?.getCreature(window.jameraWorld.playerCreatureId) && window.jameraPixi?.stage.children.length > 0);
  const words = 'fixture inventory';
  server.send(Buffer.from([4 + words.length, 0, 0x96, 1, words.length, 0, ...Buffer.from(words)]));
  /** What lies on the tile right of the player, the newest first. */
  const floor = () => page.evaluate(() => window.jameraWorld.getTile(101,100,7)?.items.slice(1).map(({id, count}) => count ? [id,count] : [id]) ?? []);
  const shot = async name => {
    const path = info.outputPath(name + '.png');
    await page.screenshot({path});
    await info.attach(name, {path, contentType:'image/png'});
  };
  await expect.poll(floor).toEqual([[LOOSE]]);
  await shot('before-equipment');
  await page.locator('.game-menu-btn').click();
  await page.locator('.game-menu-pane').getByRole('button',{name:'Inventory',exact:true}).hover();
  await page.mouse.down();
  await shot('inventory-pressed');
  await page.mouse.up();
  const worn = page.locator('.inventory-pane .slot'), cells = page.locator('.container-pane .cell'), filled = page.locator('.container-pane .cell.filled');
  const equipment = await page.locator('.side-worn .inventory-pane').boundingBox();
  const buttons = await page.locator('.side-worn .combat-buttons').boundingBox();
  expect(equipment.x + equipment.width).toBeLessThanOrEqual(buttons.x);
  await expect(page.locator('.side-worn .combat-buttons')).toBeInViewport({ratio:1});
  await shot('equipment');
  await worn.nth(2).click();
  await expect(filled).toHaveCount(3);

  const middle = async locator => { const box = await locator.boundingBox(); return {x:box.x + box.width / 2, y:box.y + box.height / 2}; };
  const tile = await page.evaluate(() => {
    const px = key => parseFloat(document.documentElement.style.getPropertyValue(key));
    return {x:px('--player-x') + px('--world-tile'), y:px('--player-y')};
  });
  const grab = async from => { await page.mouse.move(from.x, from.y); await page.mouse.down(); };
  const over = to => page.mouse.move(to.x, to.y, {steps:6});
  const drag = async (from, to, key) => {
    await grab(from);
    await over(to);
    if (key) await page.keyboard.down(key);
    await page.mouse.up();
    if (key) await page.keyboard.up(key);
  };
  const sheet = page.locator('.action-sheet'), ghost = page.locator('.world-item-drag'), line = text => page.getByText(text,{exact:true});
  const [first, second, third, free] = await Promise.all([0,1,2,5].map(i => middle(cells.nth(i)))), hand = await middle(worn.nth(HAND - 1));

  // From the floor to the hand, and one of a pile into the bag that lies in this one.
  await shot('rest');
  await drag(tile, hand);
  await expect(worn.nth(HAND - 1)).toHaveClass(/filled/);
  await drag(first, third, 'Shift');
  await expect(filled.first()).toHaveText('39');
  expect(moves()).toEqual([[LOOSE,0xffff,HAND,0,1],[STACK,0xffff,0x40,2,1]]);

  // A pile asks how many when Ctrl is down at the end.
  await grab(first);
  await over(tile);
  await expect(ghost).toBeVisible();
  await expect(page.locator('.world-item-drop')).toBeVisible();
  await shot('drag');
  await page.keyboard.down('Control');
  await page.mouse.up();
  await page.keyboard.up('Control');
  await expect(sheet.locator('.title')).toHaveText('How many?');
  await expect(sheet.locator('output')).toHaveText('39');
  await expect(ghost).toHaveCount(0);
  await shot('how-many');
  await sheet.getByRole('button',{name:'One less',exact:true}).click();
  await page.keyboard.press('Enter');
  await expect(sheet).toHaveCount(0);
  await expect.poll(floor).toEqual([[STACK,38]]);
  await shot('closed');
  await expect(filled.first()).toHaveClass(/filled/);
  expect(moves().slice(2)).toEqual([[STACK,101,100,7,38]]);

  // All of it back, and right behind it, before any answer, the food: each one waits for its turn.
  held = []; // Nothing reaches the server until both drags are done, however slow this machine is.
  await drag(tile, free);
  await drag(second, tile);
  expect(moves()).toHaveLength(4);
  held.forEach(message => server.send(message));
  held = undefined;
  await expect.poll(floor).toEqual([[FOOD]]);
  expect(moves().slice(3)).toEqual([[STACK,0xffff,0x40,ANY,38],[FOOD,101,100,7,1]]);
  await expect(filled).toHaveCount(3);

  // Held for a while on a page that stands still: it is still a drag, and no menu opens.
  await grab(first);
  await page.evaluate(() => { const end = performance.now() + 700; while (performance.now() < end); });
  await over(tile);
  await expect(ghost).toBeVisible();
  await expect(sheet).toHaveCount(0);
  await page.keyboard.press('Escape');
  await page.mouse.up();

  // Called off, or let go where nothing can lie: nothing is sent, and nothing else happens either.
  const before = sent.filter(message => message[2] !== 0x1e).length;
  await grab(first);
  await over(tile);
  await page.keyboard.press('Escape');
  await expect(ghost).toHaveCount(0);
  await page.mouse.up();
  await expect(filled).toHaveCount(3); // Its bag stays open too.
  await grab(tile);
  await over(first);
  await page.mouse.down({button:'right'});
  await expect(ghost).toHaveCount(0);
  await page.mouse.up({button:'right'});
  await page.mouse.up();
  await grab(first);
  await over(free);
  await over(first);
  await page.mouse.down({button:'right'});
  await page.mouse.up();
  await page.mouse.up({button:'right'});
  await expect(line('It cannot go there.')).toHaveCount(0);
  await drag(hand, await middle(page.locator('.container-pane .name')));
  await expect(line('It cannot go there.')).toBeVisible();
  await page.waitForTimeout(3 * DELAY_MS);
  await expect(sheet).toHaveCount(0);
  expect(sent.filter(message => message[2] !== 0x1e).length).toBe(before);

  // Never a step, a look or a use, but for the click that opened the backpack.
  await drag(hand, tile);
  await expect.poll(floor).toEqual([[LOOSE],[FOOD]]);
  expect([0x64,0x8c,0x83].flatMap(packets)).toEqual([]);
  expect(packets(0x82)).toHaveLength(1);
  // A click is still a click.
  await page.mouse.click(first.x, first.y);
  await expect(sheet).toBeVisible();
  await shot('click');
});
