import { expect, test } from '@playwright/test';
import { fakeController, press, select, tap } from './controller-flow.mjs';
import { mockAssets } from './mock-assets.mjs';

// #749, #464: with only the controller, open the inventory, wear and take off,
// split a stack, move between bags, pick up from the floor, drop, and eat.

const A = 0, B = 1, X = 2, L1 = 4, R1 = 5, L2 = 6, DOWN = 13, LEFT = 14, RIGHT = 15, TOUCHPAD = 17;

/** Holds cross on the selected item until it is in the hand. Letting go does nothing more. */
async function pickUp(page) {
  const hints = page.locator('.inventory-screen .gp-hints');
  await press(page,A);
  try { await expect(hints).toContainText('Cancel'); }
  finally { await press(page,A,false); }
  await expect(hints).toContainText('Cancel');
}

/** Logs in with the pad and asks the mock for its bags. `delay` holds every message back by that many ms, each way. */
async function enter(page, delay = 0) {
  await page.setViewportSize({width:1280,height:720});
  await page.addInitScript(fakeController);
  await page.addInitScript(() => {
    const Native = window.WebSocket;
    window.sentToGame = [];
    window.WebSocket = class extends Native {
      constructor(url, protocols) { super(url, protocols); if (new URL(url).pathname === '/game') window.gameSocket = this; }
      // Byte 2 of a frame is its opcode: the mock's 7.6 stream is not encrypted.
      send(data) { if (this === window.gameSocket) window.sentToGame.push(new Uint8Array(data)[2]); return super.send(data); }
    };
  });
  if (delay) await page.routeWebSocket(/18090/, ws => {
    const server = ws.connectToServer(), later = run => setTimeout(run, delay);
    server.onMessage(message => later(() => ws.send(message)));
    ws.onMessage(message => later(() => server.send(message)));
    server.onClose((code, reason) => later(() => ws.close({code, reason})));
    ws.onClose((code, reason) => later(() => server.close({code, reason})));
  });
  for (const [name,body] of Object.entries(mockAssets)) await page.route('**/assets/760/' + name, r => r.fulfill({body}));
  await page.goto('/play.html?tv=1&autologin=0&telemetry=0&proxy=ws://127.0.0.1:18090');
  await expect.poll(() => page.evaluate(() => window.padPolls)).toBeGreaterThan(0);
  await tap(page,9);
  await page.getByLabel('Account number',{exact:true}).fill('1');
  await page.getByLabel('Password',{exact:true}).fill('1');
  await page.getByRole('button',{name:'Log in'}).click();
  await page.getByRole('button',{name:/Trinity/}).click();
  await page.waitForFunction(() => window.jameraWorld?.getCreature(window.jameraWorld.playerCreatureId));
  await toServer(page, [0x96, 1, 17, 0, ...Array.from('fixture inventory', c => c.charCodeAt(0))]);
  await page.waitForFunction(() => window.jameraWorld.getTile(window.jameraWorld.playerX + 1, window.jameraWorld.playerY, window.jameraWorld.playerZ)?.items.some(i => i.id === 113));
}
const toServer = (page, payload) => page.evaluate(payload => window.gameSocket.send(new Uint8Array([payload.length & 0xff, payload.length >> 8, ...payload])), payload);

test('carry everything with the controller', async ({page}) => {
  await enter(page);

  const screen = page.locator('.inventory-screen');
  const cell = (place, index) => screen.locator('.inv-cell[data-place="' + place + '"][data-index="' + index + '"]');
  const filled = place => screen.locator('.inv-cell[data-place="' + place + '"] .inv-item:not(.carried)');
  const tab = screen.locator('.gp-tabs [aria-pressed=true]');
  const hints = screen.locator('.gp-hints');

  // Opens on the backpack, which the screen opened itself.
  await tap(page,TOUCHPAD);
  await expect(tab).toHaveText('Backpack');
  const pack = await screen.locator('.inv-cell.selected').getAttribute('data-place');
  await expect(filled(pack)).toHaveCount(3);
  await expect(hints).toContainText('hold: Move');
  if (process.env.SHOT) await page.screenshot({path:process.env.SHOT});
  const box = await screen.boundingBox();
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.y + box.height).toBeLessThanOrEqual(720);

  // Choose 35 of the forty with L2, pick them up and change your mind.
  for (let i = 0; i < 5; i++) await tap(page,L2);
  await expect(screen.locator('output')).toHaveText('35 / 40');
  await pickUp(page);
  if (process.env.SHOT) await page.screenshot({path:process.env.SHOT.replace('.png','-carry.png')});
  await tap(page,B); // Cancel keeps everything where it was.
  await expect(screen).toBeVisible();
  await expect(cell(pack,0).locator('b')).toHaveText('40');

  // Take 35 into the nested bag: opening it puts the cursor inside it.
  await tap(page,RIGHT); await tap(page,RIGHT);
  await expect(hints).toContainText('Open');
  await tap(page,A);
  await expect(tab).toHaveText('Bag');
  await expect(screen.locator('.inv-name').last()).toHaveText('Backpack › Bag');
  const bag = await screen.locator('.inv-cell.selected').getAttribute('data-place');
  await expect(filled(bag)).toHaveCount(1);
  if (process.env.SHOT) await page.screenshot({path:process.env.SHOT.replace('.png','-bag.png')});
  await tap(page,B); // One level up, not away, and back on the bag.
  await expect(tab).toHaveText('Backpack');
  await tap(page,LEFT); await tap(page,LEFT);
  for (let i = 0; i < 5; i++) await tap(page,L2);
  await pickUp(page);
  await tap(page,RIGHT); await tap(page,RIGHT);
  await expect(hints).toContainText('Put inside');
  await tap(page,A); // One press puts it down.
  await expect(cell(pack,0).locator('b')).toHaveText('5');
  await tap(page,RIGHT); await tap(page,RIGHT);
  await tap(page,A);
  await expect(tab).toHaveText('Bag');
  await expect(screen.locator('.inv-section').last().locator('.inv-item b').first()).toHaveText('35');
  await tap(page,B);
  await tap(page,LEFT); await tap(page,LEFT);

  // Eat with the cross button.
  await tap(page,RIGHT);
  await tap(page,A);
  await expect(filled(pack)).toHaveCount(2);

  // Floor: the cursor starts on what lies there; a hold and a press put it in the backpack.
  await tap(page,L1);
  await expect(tab).toHaveText('Floor');
  await expect(filled('floor')).toHaveCount(1);
  await pickUp(page); await tap(page,A);
  await expect(filled('floor')).toHaveCount(0);
  await expect(filled(pack)).toHaveCount(3);

  // Wear it in the left hand, then take it off again: a hold and a press.
  await tap(page,R1);
  await pickUp(page);
  await tap(page,L1); await tap(page,L1);
  await expect(tab).toHaveText('Equipment');
  await tap(page,DOWN); await tap(page,LEFT);
  await expect(hints).toContainText('Wear');
  await tap(page,A);
  await expect(filled('worn')).toHaveCount(2);
  await expect(filled(pack)).toHaveCount(2);
  await tap(page,L1); await tap(page,L1);
  await tap(page,DOWN); await tap(page,LEFT);
  await pickUp(page);
  await tap(page,A);
  await expect(filled('worn')).toHaveCount(1);
  await expect(filled(pack)).toHaveCount(3);

  // "Use with…" aims without a pointer: a ring over the tiles, circle puts the item away.
  await tap(page,R1); await tap(page,R1);
  await tap(page,3);
  await select(page,'.action-sheet-backdrop','Use with…');
  const aim = page.locator('.use-with-aim');
  await expect(aim).toContainText('this spot');
  await expect(page.locator('.use-with-hint')).toBeHidden();
  await tap(page,R1);
  await expect(aim).toContainText('yourself');
  if (process.env.SHOT) await page.screenshot({path:process.env.SHOT.replace('.png','-aim.png')});
  await tap(page,B);
  await expect(aim).toHaveCount(0);
  await expect(page.locator('.use-with-hint')).toHaveCount(0);

  // The touchpad opens and closes it; the bags it opened close with it.
  await tap(page,TOUCHPAD);
  await expect(screen).toBeVisible();
  await tap(page,TOUCHPAD);
  await expect(screen).toHaveCount(0);
  await expect(page.locator('.container-pane .window')).toHaveCount(0);
  await page.waitForTimeout(250); // The server ignores a second use within 200 ms.

  // Inside the bag a tap on circle goes one step back; a hold closes the bag, the backpack and the screen.
  await tap(page,TOUCHPAD);
  await expect(filled(pack)).toHaveCount(3);
  for (let i = 0; i < 4 && !(await hints.textContent()).includes('Open'); i++) await tap(page,RIGHT);
  await page.waitForTimeout(250); // The touchpad opened the backpack: that was a use too.
  await tap(page,A);
  await expect(tab).toHaveText('Bag');
  await expect(hints).toContainText('Back to Backpack, hold: Close');
  await press(page,B);
  try { await expect(screen).toHaveCount(0); }
  finally { await press(page,B,false); }
  await expect(page.locator('.container-pane .window')).toHaveCount(0);
  await expect(page.locator('.game-menu-pane.open')).toHaveCount(0); // Letting go reaches nothing behind it.
});

// #800: using a backpack that is open closes it, and the server ignores a second use within 200 ms.
// So opening the inventory may send nothing when the backpack is open, however slow the answers are.
const USE = 0x82, CLOSE = 0x87, BAG = 106;
for (const delay of [0, 130]) test('opening the inventory leaves open bags alone' + (delay ? ', with answers ' + delay + ' ms late' : ''), async ({page}) => {
  await enter(page, delay);
  const windows = page.locator('.container-pane .window');
  const screen = page.locator('.inventory-screen');
  // The backpack, then the bag inside it in a window of its own: two bags of one kind.
  await toServer(page, [USE, 0xff, 0xff, 3, 0, 0, BAG, 0, 3, 0]);
  await expect(windows).toHaveCount(1);
  await page.waitForTimeout(250);
  await toServer(page, [USE, 0xff, 0xff, 0x40, 0, 2, BAG, 0, 2, 1]);
  await expect(windows).toHaveCount(2);
  await page.waitForTimeout(250 + 2 * delay);
  await page.evaluate(() => { window.sentToGame.length = 0; });

  for (let press = 0; press < 3; press++) {
    await tap(page,TOUCHPAD);
    await expect(screen.locator('.gp-tabs [aria-pressed=true]')).toHaveText('Backpack');
    await expect(screen.locator('.inv-cell[data-place="0"] .inv-item')).toHaveCount(3);
    await expect(screen.locator('.gp-tabs button')).toHaveText(['Equipment', 'Floor', 'Backpack', 'Bag']);
    // Long enough for a use, the server's close and a second use to cross the slow line.
    await page.waitForTimeout(300 + 4 * delay);
    await expect(screen.locator('.inv-cell[data-place="0"] .inv-item')).toHaveCount(3);
    if (process.env.SHOT && !press) await page.screenshot({path:process.env.SHOT.replace('.png','-open-' + delay + '.png')});
    await tap(page,TOUCHPAD);
    await expect(screen).toHaveCount(0);
    await expect(windows).toHaveCount(2);
  }
  await page.waitForTimeout(300 + 4 * delay);
  const sent = await page.evaluate(() => window.sentToGame);
  expect(sent.filter(opcode => opcode === USE || opcode === CLOSE)).toEqual([]);
  await expect(windows).toHaveCount(2);

  // With the bags closed the screen opens the backpack itself and closes it again. Opened once more
  // before the server has answered that close, it asks again instead of keeping a window that is going.
  await toServer(page, [CLOSE, 0]);
  await toServer(page, [CLOSE, 1]);
  await expect(windows).toHaveCount(0);
  await tap(page,TOUCHPAD);
  await expect(screen.locator('.inv-cell[data-place="0"] .inv-item')).toHaveCount(3);
  await page.waitForTimeout(250); // Past those 200 ms: only the close is still on its way.
  await tap(page,TOUCHPAD);
  await tap(page,TOUCHPAD);
  await expect(screen.locator('.gp-tabs [aria-pressed=true]')).toHaveText('Backpack');
  await page.waitForTimeout(400 + 4 * delay);
  await expect(screen.locator('.gp-tabs button')).toHaveText(['Equipment', 'Floor', 'Backpack']);
  await expect(screen.locator('.inv-section').last().locator('.inv-item')).toHaveCount(3);
  await tap(page,TOUCHPAD);
  await expect(screen).toHaveCount(0);
  await expect(windows).toHaveCount(0);
});

// #891: the server needs a moment to answer. No frame may show the bag at the left meanwhile.
test('closing the inventory never shows its bags in the game', async ({page}) => {
  await enter(page, 130);
  const screen = page.locator('.inventory-screen');
  await page.evaluate(() => {
    window.framesWithBags = 0;
    const look = () => {
      if ([...document.querySelectorAll('.container-pane .window')].some(el => el.getClientRects().length)) window.framesWithBags++;
      requestAnimationFrame(look);
    };
    look();
  });
  const seen = () => page.evaluate(() => window.framesWithBags);
  await page.waitForTimeout(1500); // A new session first closes what the last one left open.
  await page.evaluate(() => { window.sentToGame.length = 0; });
  const closes = () => page.evaluate(() => window.sentToGame.filter(opcode => opcode === 0x87).length);
  // The bag is open.
  await tap(page,TOUCHPAD);
  await expect(screen.locator('.inv-section').last().locator('.inv-item')).toHaveCount(3);
  await tap(page,TOUCHPAD);
  await expect(screen).toHaveCount(0);
  await page.waitForTimeout(700);
  expect(await seen()).toBe(0);
  expect(await closes()).toBe(1);
  // The bag is still on its way.
  await tap(page,TOUCHPAD);
  await tap(page,TOUCHPAD);
  await expect(screen).toHaveCount(0);
  await page.waitForTimeout(1000);
  expect(await seen()).toBe(0);
  expect(await closes()).toBe(2);
});

test('a controller without L2 and R2 chooses how much of a pile from More (#781)', async ({page}, info) => {
  await enter(page);
  await page.evaluate(async () => {
    const {saveProfile, standardProfile} = await import('/src/lib/gamepad/device.ts');
    saveProfile(window.testPad.id, {...standardProfile(), l2:null, r2:null});
  });
  await enter(page);
  const screen = page.locator('.inventory-screen');
  await tap(page,TOUCHPAD);
  const amount = screen.locator('output');
  await expect(amount).toHaveText('40 / 40');
  await expect(screen.locator('.gp-stepper .gp-key')).toHaveCount(0); // No names of buttons this pad does not have.
  await tap(page,3); // △ More
  await select(page,'.action-sheet-backdrop','Select half (20)');
  await expect(amount).toHaveText('20 / 40');
  await page.screenshot({path:info.outputPath('amount-without-triggers.png')});
  await tap(page,3);
  await expect(page.locator('.action-sheet')).toContainText('Select all (40)');
  await select(page,'.action-sheet-backdrop','Select 1');
  await expect(amount).toHaveText('1 / 40');
  await pickUp(page);
  await expect(screen.locator('.inv-cell.selected .inv-item:not(.carried) b')).toHaveText('39'); // One is in the hand.
});
