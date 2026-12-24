import { expect, test } from '@playwright/test';
import { fakeController, tap } from './controller-flow.mjs';
import { mockAssets } from './mock-assets.mjs';

// #749, #464: with only the controller, open the inventory, wear and take off,
// split a stack, move between bags, pick up from the floor, drop, and eat.

const A = 0, B = 1, X = 2, L1 = 4, R1 = 5, L2 = 6, DOWN = 13, LEFT = 14, RIGHT = 15, TOUCHPAD = 17;

test('carry everything with the controller', async ({page}) => {
  await page.setViewportSize({width:1280,height:720});
  await page.addInitScript(fakeController);
  await page.addInitScript(() => {
    const Native = window.WebSocket;
    window.WebSocket = class extends Native {
      constructor(url, protocols) { super(url, protocols); if (new URL(url).pathname === '/game') window.gameSocket = this; }
    };
  });
  for (const [name,body] of Object.entries(mockAssets)) await page.route('**/assets/760/' + name, r => r.fulfill({body}));
  await page.goto('/jamera.html?tv=1&autologin=0&telemetry=0&proxy=ws://127.0.0.1:18090');
  await expect.poll(() => page.evaluate(() => window.padPolls)).toBeGreaterThan(0);
  await tap(page,9);
  await page.getByLabel('Account number',{exact:true}).fill('1');
  await page.getByLabel('Password',{exact:true}).fill('1');
  await page.getByRole('button',{name:'Log in'}).click();
  await page.getByRole('button',{name:/Trinity/}).click();
  await page.waitForFunction(() => window.jameraWorld?.getCreature(window.jameraWorld.playerCreatureId));
  await page.evaluate(text => {
    const payload = [0x96, 1, text.length & 0xff, text.length >> 8, ...Array.from(text, c => c.charCodeAt(0))];
    window.gameSocket.send(new Uint8Array([payload.length & 0xff, payload.length >> 8, ...payload]));
  }, 'fixture inventory');
  await page.waitForFunction(() => window.jameraWorld.getTile(window.jameraWorld.playerX + 1, window.jameraWorld.playerY, window.jameraWorld.playerZ)?.items.some(i => i.id === 113));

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
  await expect(hints).toContainText('Pick up');
  if (process.env.SHOT) await page.screenshot({path:process.env.SHOT});
  const box = await screen.boundingBox();
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.y + box.height).toBeLessThanOrEqual(720);

  // Choose 35 of the forty with L2, pick them up and change your mind.
  for (let i = 0; i < 5; i++) await tap(page,L2);
  await expect(screen.locator('output')).toHaveText('Selected: 35 of 40');
  await tap(page,X);
  await expect(hints).toContainText('Cancel');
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
  await tap(page,X);
  await tap(page,RIGHT); await tap(page,RIGHT);
  await expect(hints).toContainText('Put inside');
  await tap(page,X);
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

  // Floor: the cursor starts on what lies there; two presses put it in the backpack.
  await tap(page,L1);
  await expect(tab).toHaveText('Floor');
  await expect(filled('floor')).toHaveCount(1);
  await tap(page,X); await tap(page,X);
  await expect(filled('floor')).toHaveCount(0);
  await expect(filled(pack)).toHaveCount(3);

  // Wear it in the left hand, then take it off again: two presses.
  await tap(page,R1);
  await tap(page,X);
  await tap(page,L1); await tap(page,L1);
  await expect(tab).toHaveText('Equipment');
  await tap(page,DOWN); await tap(page,LEFT);
  await expect(hints).toContainText('Wear');
  await tap(page,X);
  await expect(filled('worn')).toHaveCount(2);
  await expect(filled(pack)).toHaveCount(2);
  await tap(page,L1); await tap(page,L1);
  await tap(page,DOWN); await tap(page,LEFT);
  await tap(page,X); await tap(page,X);
  await expect(filled('worn')).toHaveCount(1);
  await expect(filled(pack)).toHaveCount(3);

  // "Use with…" aims without a pointer: a ring over the tiles, circle puts the item away.
  await tap(page,R1); await tap(page,R1);
  await tap(page,3);
  await page.locator('.action-sheet').waitFor();
  await tap(page,DOWN);
  await tap(page,A);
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
});
