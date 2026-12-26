import { expect, test } from '@playwright/test';
import { mockAssets } from './mock-assets.mjs';

test.use({viewport:{width:390, height:844}, hasTouch:true, isMobile:true});

test('a tap attacks a creature where it is drawn while it walks late steps', async ({page}) => {
  const attacks = [];
  let game;
  await page.routeWebSocket(/\/game(\?|$)/, route => {
    const server = route.connectToServer();
    route.onMessage(message => {
      if (Buffer.isBuffer(message) && message.length === 7 && message[2] === 0xa1) attacks.push(message.readUInt32LE(3));
      server.send(message);
    });
    game = route;
  });
  for (const [file, body] of Object.entries(mockAssets))
    await page.route('**/assets/760/' + file, route => route.fulfill({body}));
  await page.goto('/jamera.html?tv=0&autologin=0&telemetry=0&proxy=ws://127.0.0.1:18090');
  await page.getByLabel('Account number',{exact:true}).fill('58501');
  await page.getByLabel('Password', {exact:true}).fill('mock');
  await page.getByRole('button', {name:'Log in'}).click();
  await page.getByRole('button', {name:/Trinity/}).click();
  await expect(page.locator('.hud')).toBeVisible();
  const rat = 0x40000001;
  // The middle of the rat's tile on screen, found through its body sprite.
  const start = await page.waitForFunction(id => {
    const c = window.jameraWorld?.getCreature(id);
    const app = window.jameraPixi;
    if (!c || !app) return null;
    const {x, y, z} = c;
    const stack = window.jameraWorld.getTile(x, y, z).things.findIndex(t => t.kind === 'creature');
    const box = app.canvas.getBoundingClientRect();
    const tile = 32 * app.stage.scale.x;
    let root = null;
    const find = node => { if (node.text === 'Rat') root = node; node.children?.forEach(find); };
    find(app.stage);
    if (!root) return null;
    const plate = root.getBounds();
    return {x, y, z, stack, tapX:box.x + plate.x + plate.width / 2, tapY:box.y + plate.y + plate.height + tile * .6};
  }, rat).then(handle => handle.jsonValue());
  const move = (from, to, stack) => {
    const frame = Buffer.alloc(14);
    frame.writeUInt16LE(12, 0);
    frame[2] = 0x6d;
    frame.writeUInt16LE(from.x, 3); frame.writeUInt16LE(from.y, 5); frame[7] = from.z;
    frame[8] = stack;
    frame.writeUInt16LE(to.x, 9); frame.writeUInt16LE(to.y, 11); frame[13] = to.z;
    game.send(frame);
  };
  // So slow that the rat is still near its old tile however late a busy machine taps.
  const slow = Buffer.alloc(9);
  slow.writeUInt16LE(7, 0);
  slow[2] = 0x8f;
  slow.writeUInt32LE(rat, 3); slow.writeUInt16LE(10, 7);
  game.send(slow);
  await page.waitForFunction(id => window.jameraWorld.getCreature(id).speed === 10, rat);
  // Two steps away from the player arrive at once.
  const away = Math.sign(start.x - await page.evaluate(() => window.jameraWorld.playerX)) || 1;
  const one = {...start, x:start.x + away};
  const stackAt = at => page.evaluate(p => window.jameraWorld.getTile(p.x, p.y, p.z).things.filter(t => t.kind === 'item').length, at);
  const second = await stackAt(one);
  move(start, one, start.stack);
  move(one, {...one, x:one.x + away}, second);
  await page.waitForFunction(([id, x]) => window.jameraWorld.getCreature(id).x === x, [rat, start.x + 2 * away]);
  await page.touchscreen.tap(start.tapX, start.tapY);
  await expect.poll(() => attacks).toContain(rat);
});

test('a tap on an NPC attacks nothing and keeps the target', async ({page}) => {
  const attacks = [], walks = [];
  await page.routeWebSocket(/\/game(\?|$)/, route => {
    const server = route.connectToServer();
    route.onMessage(message => {
      if (Buffer.isBuffer(message) && message.length === 7 && message[2] === 0xa1) attacks.push(message.readUInt32LE(3));
      if (Buffer.isBuffer(message) && message[2] === 0x64) walks.push(message);
      server.send(message);
    });
  });
  for (const [file, body] of Object.entries(mockAssets))
    await page.route('**/assets/760/' + file, route => route.fulfill({body}));
  await page.goto('/jamera.html?tv=0&autologin=0&telemetry=0&proxy=ws://127.0.0.1:18090');
  await page.getByLabel('Account number',{exact:true}).fill('1');
  await page.getByLabel('Password', {exact:true}).fill('mock');
  await page.getByRole('button', {name:'Log in'}).click();
  await page.getByRole('button', {name:/Trinity/}).click();
  await expect(page.locator('.hud')).toBeVisible();
  await page.locator('.chat-open-btn').tap();
  const chat = page.locator('.quick-chat');
  await chat.getByRole('textbox', {name:'Chat message'}).fill('fixture npc');
  await chat.getByRole('button', {name:'Send message'}).tap();
  await chat.getByRole('button', {name:'Close chat'}).tap();
  await expect(chat).toBeHidden();
  /** Taps the middle of the tile below this name. */
  const tapOn = async name => {
    const at = await page.waitForFunction(name => {
      const app = window.jameraPixi;
      let plate = null;
      const find = node => { if (node.text === name) plate = node; node.children?.forEach(find); };
      if (app) find(app.stage);
      if (!plate) return null;
      const box = app.canvas.getBoundingClientRect(), bounds = plate.getBounds();
      return {x:box.x + bounds.x + bounds.width / 2, y:box.y + bounds.y + bounds.height + 32 * app.stage.scale.x * .6};
    }, name).then(handle => handle.jsonValue());
    await page.touchscreen.tap(at.x, at.y);
  };
  await tapOn('Rat');
  await expect.poll(() => attacks).toEqual([0x40000001]);
  await tapOn('Sam');
  await expect.poll(() => walks.length).toBeGreaterThan(0); // The tap did arrive: it walks to Sam, as a mouse click does.
  await page.waitForTimeout(500);
  expect(attacks).toEqual([0x40000001]);
});
