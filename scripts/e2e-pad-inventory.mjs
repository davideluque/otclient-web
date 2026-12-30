import { waitForBounces } from './lib/pressBounce.mjs';
import { expect, test } from '@playwright/test';
import { fakeController, holdForTile, press, select, tap } from './controller-flow.mjs';
import { differentPixels, hideMetricValues } from './lib/pictures.mjs';
import { carriedAssets, mockAssets } from './mock-assets.mjs';

// #749, #464: with only the controller, open the inventory, wear and take off,
// split a stack, move between bags, pick up from the floor, drop, and eat.

const A = 0, B = 1, X = 2, L1 = 4, R1 = 5, L2 = 6, R2 = 7, DOWN = 13, LEFT = 14, RIGHT = 15, TOUCHPAD = 17;

async function pickUp(page) {
  await tap(page,3);
  await select(page,'.action-sheet-backdrop','Move');
  await expect(page.locator('.inventory-screen .gp-hints')).toContainText('Cancel');
}

/** Logs in with the pad and asks the mock for its bags. `delay` holds every message back by that many ms, each way. */
async function enter(page, delay = 0, width = 1280, height = 720, assets = mockAssets) {
  await page.setViewportSize({width,height});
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
  for (const [name,body] of Object.entries(assets)) await page.route('**/assets/760/' + name, r => r.fulfill({body}));
  await page.goto('/play.html?' + (width < 900 ? 'tv=0&gamepad=1' : 'tv=1') + '&autologin=0&telemetry=0&proxy=ws://127.0.0.1:18090');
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
  await expect(hints).toContainText('Drop 40, hold: choose the place');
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
  await expect(screen.locator('.inv-name')).toHaveText(['Equipment','Backpack','Bag']);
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

  // The R3 menu picks up the item one tile east.
  await tap(page,B);
  await page.evaluate(() => { window.testPad.axes[2] = 1; });
  await page.waitForFunction(() => window.jameraWorld.getCreature(window.jameraWorld.playerCreatureId).direction === 1);
  await page.evaluate(() => { window.testPad.axes[2] = 0; });
  await holdForTile(page);
  await select(page,'.action-sheet-backdrop','Pick up');
  await page.waitForFunction(() => !window.jameraWorld.getTile(101,100,7).items.some(i => i.id === 113));
  await tap(page,TOUCHPAD);
  await expect(filled(pack)).toHaveCount(3);

  // The plain game files give no equipment slot. Move still lets us pick the exact one.
  await pickUp(page);
  await tap(page,L1);
  await expect(tab).toHaveText('Equipment');
  await tap(page,DOWN); await tap(page,LEFT);
  await expect(hints).toContainText('Wear');
  await tap(page,A);
  await expect(filled('worn')).toHaveCount(2);
  await expect(filled(pack)).toHaveCount(2);
  await tap(page,L1);
  await tap(page,DOWN); await tap(page,LEFT);
  await tap(page,A);
  await expect(filled('worn')).toHaveCount(1);
  await expect(filled(pack)).toHaveCount(3);

  // "Use with…" aims without a pointer: a ring over the tiles, circle puts the item away.
  await tap(page,R1);
  await tap(page,3);
  await select(page,'.action-sheet-backdrop','Use with…');
  const aim = page.locator('.use-with-aim');
  await expect(aim).toContainText('yourself');
  await tap(page,RIGHT);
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
    await expect(screen.locator('.gp-tabs button')).toHaveText(['Equipment', 'Backpack', 'Bag']);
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
  await expect(screen.locator('.gp-tabs button')).toHaveText(['Equipment', 'Backpack']);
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

// #967, #968. The grids can scroll. The headers, details, fighting style and hints must all stay in view.
async function fits(screen) {
  const problems = await screen.evaluate(el => {
    const errors = [], box = el.getBoundingClientRect();
    if (box.left < 0 || box.top < 0 || box.right > innerWidth || box.bottom > innerHeight) errors.push('panel outside screen');
    const hud = document.querySelector('.hud');
    if (hud && hud.getBoundingClientRect().bottom > box.top + 1) errors.push('panel covers status bars');
    for (const part of el.querySelectorAll('.inv-grid,.gp-hints,.inv-info,.inv-words,.inv-name,.gp-head')) {
      if (part.scrollWidth > part.clientWidth + 1) errors.push('clipped ' + part.className);
    }
    const parts = [...el.querySelectorAll('.gp-head,.inv-section,.combat-buttons button,.inv-style small,.inv-info,.gp-hint')];
    parts.forEach((part, i) => {
      const a = part.getBoundingClientRect();
      if (!a.width || !a.height || a.left < box.left || a.right > box.right || a.top < box.top || a.bottom > box.bottom)
        errors.push('outside panel ' + part.className);
      for (const other of parts.slice(0, i)) {
        const b = other.getBoundingClientRect();
        if (a.left < b.right - 1 && a.right > b.left + 1 && a.top < b.bottom - 1 && a.bottom > b.top + 1)
          errors.push(part.className + ' overlaps ' + other.className);
      }
    });
    const worn = el.querySelector('.inv-grid');
    if (worn.scrollHeight > worn.clientHeight + 1) errors.push('equipment cut by ' + (worn.scrollHeight - worn.clientHeight));
    const selected = el.querySelector('.inv-cell.selected');
    if (selected) {
      const grid = selected.parentElement.getBoundingClientRect(), at = selected.getBoundingClientRect();
      if (at.top < grid.top - 1 || at.bottom > grid.bottom + 1) errors.push('cursor outside grid');
    }
    return errors;
  });
  expect(problems).toEqual([]);
  await expect(screen.locator('.fight[aria-pressed=true]')).toHaveCount(1);
  await expect(screen.locator('.selected')).toHaveCount(1);
}

// 1280x720 has the proportions of 1920x1080.
for (const [width, height] of [[1920,1080], [960,540], [844,390], [667,375]]) {
  test('inventory and fighting style twice at ' + width, async ({page}, info) => {
    test.setTimeout(300_000);
    await page.addInitScript(() => localStorage.setItem('otclient.pad.holdMs','1000'));
    await enter(page, 0, width, height, carriedAssets);
    await page.evaluate(() => document.fonts.ready);
    // Keep pixel art on its own layer for both pictures. At 844 the 38 px icon paints
    // across 57 pixels and changing layers can sample a different column every third pixel.
    await page.addStyleTag({content:'.controller-hud .pad-art img[src^="data:"] {will-change:transform}'});
    if (width < 900) await tap(page,B);
    const screen = page.locator('.inventory-screen'), aim = page.locator('.use-with-aim');
    const hints = screen.locator('.gp-hints'), amount = screen.locator('output');
    const onFloor = dx => page.evaluate(dx => {
      const w = window.jameraWorld;
      return w.getTile(w.playerX + dx,w.playerY,w.playerZ).items.filter(i => i.id === 114).reduce((n,i) => n + i.count,0);
    }, dx);
    let step = 0, round = 0;
    /** Pictures of the first time only: a big one takes seconds on CI. */
    const shot = async (name, always = false, style) => {
      if (await screen.isVisible()) await fits(screen);
      if (round < 2 || always) return page.screenshot({style, path:info.outputPath('inventory', String(++step).padStart(2,'0') + '-' + name + '.png')});
    };
    const rest = async (name, style) => {
      await expect(page.locator('.inventory-screen,.action-sheet,.use-with-aim,.hold-ring,.container-pane .window')).toHaveCount(0);
      await expect(page.locator('.controller-hud [data-pressed=true]')).toHaveCount(0);
      await expect(page.locator('.controller-r3')).toBeVisible();
      await waitForBounces(page);
      return shot(name, true, style);
    };
    const choosePlace = async name => {
      await press(page,X);
      try {
        await expect(screen.locator('.gp-hints .hold-ring')).toHaveCount(1);
        await shot(name + '-filling');
        await expect(aim).toBeVisible();
        await shot(name + '-held');
      } finally { await press(page,X,false); }
      await expect(screen).toHaveCount(0);
      await expect(aim).toContainText('Drop 2 items');
      await expect(aim).toContainText('Drop here');
      await shot(name + '-released');
      await tap(page,RIGHT);
      await shot(name + '-east');
    };
    await rest('start');
    for (round = 1; round <= 2; round++) {
      const left = 40 - 3 * (round - 1);
      await tap(page,TOUCHPAD);
      await expect(amount).toHaveText(left + ' / ' + left);
      await shot('open');
      await tap(page,RIGHT);
      await expect(hints).toContainText('hold: on yourself');
      await shot('potion');
      await tap(page,RIGHT);
      await expect(hints).toContainText('Open');
      await expect(hints).not.toContainText('on yourself');
      await shot('bag-selected');
      await page.waitForTimeout(250); // The touchpad opened the backpack: that was a use too.
      await tap(page,A);
      await expect(screen.locator('.inv-name')).toHaveText(['Equipment','Backpack','Bag']);
      await shot('two-bags');
      const bottom = () => hints.evaluate(el => el.getBoundingClientRect().bottom);
      const line = await bottom();
      for (let row = 1; row < 6; row++) {
        await tap(page,DOWN);
        await expect(screen.locator('.inv-cell.selected')).toHaveAttribute('data-index',String(row * 5));
        expect(await bottom()).toBeCloseTo(line, 0);
        await fits(screen);
      }
      await shot('bag-last-row');
      expect(await screen.locator('.inv-grid').last().evaluate(el => el.scrollTop)).toBeGreaterThan(0);
      await tap(page,L1);
      for (const size of width >= 900 ? ['small','large','medium'] : ['medium']) {
        await page.evaluate(size => { document.documentElement.dataset.uiSize = size; }, size);
        await shot('backpack-' + size);
      }
      await tap(page,R2);
      await expect(amount).toHaveText('1 / ' + left);
      await shot('amount-one');
      await tap(page,X);
      await expect.poll(() => onFloor(0)).toBe(round);
      await expect(amount).toHaveText((left - 1) + ' / ' + (left - 1));
      await shot('dropped-underfoot');
      await tap(page,R2); await tap(page,R2);
      await expect(hints).toContainText('Drop 2, hold: choose the place');
      await shot('amount-two');
      await tap(page,3);
      await expect(page.locator('.action-sheet')).toContainText('Move 2 to Bag');
      await shot('more-with-two-bags');
      await tap(page,B);
      await expect(hints).toContainText('Drop 2');
      await choosePlace('cancel');
      await tap(page,B);
      await expect(amount).toHaveText('2 / ' + (left - 1));
      await expect(screen.locator('.inv-cell.selected')).toHaveAttribute('data-index','0');
      await expect(screen.locator('.inv-name')).toHaveCount(3);
      await shot('back-at-pile');
      await choosePlace('drop');
      await tap(page,A);
      await expect.poll(() => onFloor(1)).toBe(round * 2);
      // The drop changed the map. Use that new map as the reference for closing the next panel.
      const before = await rest('dropped-east', hideMetricValues);
      await tap(page,TOUCHPAD);
      await expect(amount).toHaveText((left - 3) + ' / ' + (left - 3));
      await shot('reopened');
      await tap(page,3);
      await expect(page.locator('.action-sheet')).toContainText('Look');
      await shot('more');
      await tap(page,B);
      await shot('more-closed');
      await tap(page,R1);
      await expect(hints).toContainText('Choose');
      const chosen = screen.locator('.fight[aria-pressed=true]');
      await expect(chosen).toHaveAttribute('aria-label','Balanced');
      await expect(screen.locator('.inv-info')).toContainText('Full attack');
      await shot('cursor-on-attack');
      await tap(page,A);
      await expect(chosen).toHaveAttribute('aria-label','Full attack');
      await shot('attack');
      await tap(page,RIGHT);
      await shot('cursor-on-balanced');
      await tap(page,A);
      await expect(chosen).toHaveAttribute('aria-label','Balanced');
      await shot('balanced');
      await tap(page,RIGHT);
      await shot('cursor-on-defense');
      await tap(page,A);
      await expect(chosen).toHaveAttribute('aria-label','Full defense');
      await shot('defense');
      await tap(page,LEFT);
      await shot('back-to-balanced');
      await tap(page,A);
      await expect(chosen).toHaveAttribute('aria-label','Balanced');
      await shot('restored');
      await tap(page,B);
      const after = await rest('closed', hideMetricValues);
      expect(await differentPixels(page,before,after), 'same screen after closing').toBeLessThan(200);
    }
  });
}
