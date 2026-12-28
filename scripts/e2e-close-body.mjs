import { expect, test } from '@playwright/test';
import { fakeController, tap } from './controller-flow.mjs';
import { mockAssets } from './mock-assets.mjs';

// An 8.60 server says that a body on the floor lies in something: in its tile. For the player there is no outer bag, so one press
// closes the body and the next one opens at once. A bag in the body still leads back to the body.

const A = 0, CIRCLE = 1, OPTIONS = 9, R3 = 11, RIGHT = 15, TOUCHPAD = 17, USE = 0x82, UP = 0x88;

/** Logs in; `opcodes` are those of everything sent to the game. */
async function enter(page, tv, pad = false) {
  const opcodes = [];
  let server;
  await page.routeWebSocket(/\/game(\?|$)/, route => {
    server = route.connectToServer();
    // Byte 2 of a frame is its opcode: the mock's 7.6 stream is not encrypted.
    route.onMessage(message => { if (Buffer.isBuffer(message)) opcodes.push(message[2]); server.send(message); });
    server.onMessage(message => route.send(message));
  });
  if (pad) await page.addInitScript(fakeController);
  for (const [name, body] of Object.entries(mockAssets)) await page.route('**/assets/760/' + name, route => route.fulfill({body}));
  await page.goto('/play.html?tv=' + tv + '&autologin=0&telemetry=0&proxy=ws://127.0.0.1:18090');
  if (pad) {
    await expect.poll(() => page.evaluate(() => window.padPolls)).toBeGreaterThan(0);
    await tap(page,OPTIONS);
  }
  await page.getByLabel('Account number',{exact:true}).fill('1');
  await page.getByLabel('Password',{exact:true}).fill('1');
  await page.getByRole('button',{name:'Log in',exact:true}).click();
  await page.getByRole('button',{name:/Trinity/}).click();
  await page.waitForFunction(() => window.jameraWorld?.getCreature(window.jameraWorld.playerCreatureId) && window.jameraPixi?.stage.children.length > 0);
  const say = words => server.send(Buffer.from([4 + words.length, 0, 0x96, 1, words.length, 0, ...Buffer.from(words)]));
  const body = (x, y) => page.waitForFunction(([x, y]) => window.jameraWorld.getTile(x,y,7)?.items.some(item => item.id === 118), [x, y]);
  say('fixture loot tile');
  await body(100,100);
  return { opcodes, say, body };
}

/** The middle of a tile this many steps from the player, found through the name above them. */
async function tileAt(page, dx, dy) {
  return page.waitForFunction(([dx, dy]) => {
    const app = window.jameraPixi;
    let plate = null;
    const find = node => { if (node.text === 'Trinity') plate = node; node.children?.forEach(find); };
    find(app.stage);
    if (!plate) return null;
    const box = app.canvas.getBoundingClientRect(), bounds = plate.getBounds(), size = 32 * app.stage.scale.x;
    return {x:box.x + bounds.x + bounds.width / 2 + dx * size, y:box.y + bounds.y + bounds.height + size * (.6 + dy)};
  }, [dx, dy]).then(handle => handle.jsonValue());
}

for (const [way, use] of Object.entries({ mouse: {viewport:{width:1280,height:720}}, finger: {viewport:{width:390,height:844},hasTouch:true,isMobile:true} })) test.describe(way, () => {
  test.use(use);
  test('close a body on the floor and open the next one', async ({page}) => {
    const touch = way === 'finger', { opcodes, say, body } = await enter(page, 0);
    const press = locator => touch ? locator.tap() : locator.click();
    const touches = touch ? await page.context().newCDPSession(page) : null;
    /** Through the menu: a finger holds, the mouse has its right button. */
    const open = async ({x, y}) => {
      const sheet = page.locator('.action-sheet');
      if (!touch) {
        await page.mouse.click(x, y, {button:'right'});
        return sheet.getByRole('button',{name:'Open',exact:true}).click();
      }
      await touches.send('Input.dispatchTouchEvent', {type:'touchStart',touchPoints:[{x,y}]});
      await expect(sheet).toBeVisible();
      await touches.send('Input.dispatchTouchEvent', {type:'touchEnd',touchPoints:[]});
      await page.waitForTimeout(400); // Lifting the finger chooses nothing.
      await sheet.getByRole('button',{name:'Open',exact:true}).tap();
    };
    const pane = page.locator(touch ? '.body-row' : '.container-pane'), name = pane.locator('.name'), up = pane.getByRole('button',{name:'Up',exact:true});
    const cells = pane.locator('.cell.filled');
    await open(await tileAt(page, 0, 0));
    await expect(cells).toHaveCount(3);
    await expect(up).toHaveCount(0);

    // A bag in it leads back to it, and there is nothing above.
    const bag = await cells.nth(2).boundingBox();
    await open({x:bag.x + bag.width / 2, y:bag.y + bag.height / 2});
    await expect(name).toHaveText('Nested bag');
    await press(up);
    await expect(name).toHaveText('Training corpse');
    await expect(up).toHaveCount(0);

    // One press closes it, and the next body opens.
    say('fixture kill');
    await body(101,101);
    await press(pane.getByRole('button',{name:'Close',exact:true}));
    await expect(pane.locator('.window')).toHaveCount(0);
    await open(await tileAt(page, 1, 1));
    await expect(cells).toHaveCount(2);
    await expect(up).toHaveCount(0);
    expect(opcodes.filter(opcode => opcode === UP)).toHaveLength(1);
  });
});

test('controller: one circle closes a body in the inventory, and the next one opens', async ({page}) => {
  await page.setViewportSize({width:1280,height:720});
  const { opcodes } = await enter(page, 1, true);
  const screen = page.locator('.inventory-screen'), tab = screen.locator('.gp-tabs [aria-pressed=true]'), hints = screen.locator('.gp-hints');
  const row = page.locator('.loot-row .loot-item');
  // To the north nothing else can be used.
  await page.evaluate(() => { window.testPad.axes[3] = -1; });
  await expect.poll(() => page.evaluate(() => window.jameraWorld.getCreature(window.jameraWorld.playerCreatureId).direction)).toBe(0);
  await page.evaluate(() => { window.testPad.axes[3] = 0; });
  for (let round = 0; round < 2; round++) {
    // A press in the first pictures after a window closes still belongs to that window.
    await expect(page.locator('.controller-r3')).toHaveText(/^R3 · Open/);
    await tap(page,R3);
    await expect(row).toHaveCount(3);
    await tap(page,TOUCHPAD);
    await expect(tab).toHaveText('Training corpse');
    await expect(hints).not.toContainText('Back to');
    if (!round) { // The bag in it first: back to the body, not further.
      await tap(page,RIGHT); await tap(page,RIGHT); await tap(page,A);
      await expect(tab).toHaveText('Nested bag');
      // The backpack kept its place. The outer window closed, so Up now asks the server for it.
      await expect(hints).toContainText('Back to the outer bag');
      await tap(page,CIRCLE);
      await expect(tab).toHaveText('Training corpse');
    }
    await tap(page,CIRCLE);
    await expect(screen).toHaveCount(0);
    await expect(page.locator('.loot-row .loot-item')).toHaveCount(0);
  }
  expect(opcodes.filter(opcode => opcode === UP)).toHaveLength(1);
  expect(opcodes).toContain(USE);
});
