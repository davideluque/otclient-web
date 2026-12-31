import { expect, test } from '@playwright/test';
import { fakeController, press, select, tap } from './controller-flow.mjs';
import { carriedAssets } from './mock-assets.mjs';
import { differentPixels, hideMetricValues } from './lib/pictures.mjs';
import { waitForBounces } from './lib/pressBounce.mjs';

test.describe.configure({ mode: 'serial' });
const devices = { computer: [1280,720], low: [1280,600], upright: [390,844], sideways: [844,390], tv: [1280,720] };
const button = (where, name) => where.getByRole('button', { name, exact: true });
const middle = async el => {
  const box = await el.boundingBox();
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
};

// Check the clip at both ends, including the frame that contains the scrolling grid.
function problems() {
  const visible = selector => [...document.querySelectorAll(selector)].filter(el => el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden');
  const found = [], windows = visible('.container-pane .window,.inv-section');
  const controls = visible('.hud,.joystick,.game-menu-btn,.menu-quick-btn,.touch-attack,.touch-hotkeys ul.on li,.action-bar,body > .combat-buttons button,.side-worn .combat-buttons button,.body-row,.inventory-pane.open');
  const px = key => parseFloat(document.documentElement.style.getPropertyValue(key));
  const x = px('--player-x'), y = px('--player-y'), half = px('--world-tile') / 2;
  for (const [i,win] of windows.entries()) {
    const a = win.getBoundingClientRect();
    const side = win.closest('.side-scroll');
    // In a dock the entire column scrolls. Its ends, including the first and last row, must be reachable.
    const edge = side?.getBoundingClientRect();
    if (edge) {
      if (edge.left < 0 || edge.right > innerWidth || edge.top < 0 || edge.bottom > innerHeight) found.push('column outside the screen');
      if (side.scrollHeight > side.clientHeight + 1 && getComputedStyle(side).webkitMaskImage === 'none') found.push('missing column fade');
      if (a.left < edge.left || a.right > edge.right || a.top < edge.top - side.scrollTop - 1
        || a.bottom > edge.top + side.scrollHeight - side.scrollTop + 1) found.push('frame outside the column');
    } else if (a.top < -1 || a.left < -1 || a.bottom > innerHeight + 1 || a.right > innerWidth + 1) found.push('frame outside the screen');
    const panel = win.closest('.inventory-screen');
    if (!panel && a.left < x + half && a.right > x - half && a.top < y + half && a.bottom > y - half) found.push('covers the character');
    const beside = panel ? visible('.inventory-screen .gp-hints,.inv-info,.inv-style') : controls;
    for (const other of [...windows.slice(i + 1), ...beside]) {
      const b = other.getBoundingClientRect();
      if (a.left < b.right - 1 && a.right > b.left + 1 && a.top < b.bottom - 1 && a.bottom > b.top + 1) found.push('covers ' + other.className);
    }
    const pane = win.closest('.container-pane:not(.small)')?.getBoundingClientRect();
    if (pane && (a.top < pane.top - 1 || a.bottom > pane.bottom + 1)) found.push('frame clipped by column');
  }
  for (const grid of visible('.container-pane .grid,.inv-grid,.inventory-page .gp-list')) {
    const box = grid.getBoundingClientRect(), frame = grid.parentElement.getBoundingClientRect();
    if (box.top < frame.top - 1 || box.bottom > frame.bottom + 1) found.push('grid outside frame');
    for (const cell of grid.querySelectorAll('.cell,.slot,.inv-cell')) {
      const c = cell.getBoundingClientRect();
      // The inventory page is one long page with a fade. Windows end between two rows.
      if (grid.matches('.gp-list') || c.bottom <= box.top + 1 || c.top >= box.bottom - 1) continue;
      if (c.top < box.top - 1 || c.bottom > box.bottom + 1) found.push('cut row at ' + c.top);
    }
    if (grid.scrollHeight <= grid.clientHeight + 1) continue;
    if (grid.matches('.gp-list')) {
      const edge = grid.scrollTop > 1 ? 'more-above' : 'more-below';
      if (!grid.classList.contains(edge) || getComputedStyle(grid).webkitMaskImage === 'none') found.push('missing fade');
    } else if (getComputedStyle(grid).overflowY !== 'auto' || grid.offsetWidth <= grid.clientWidth) found.push('missing scrollbar');
  }
  return found;
}

// Playwright hides every scroll bar otherwise.
test.use({ launchOptions: { ignoreDefaultArgs: ['--hide-scrollbars'] } });

for (const [device, [width,height]] of Object.entries(devices)) test.describe(device, () => {
  const phone = width < 900, pad = device === 'tv', docked = device === 'computer';
  test.use({ viewport: { width, height }, hasTouch: phone, isMobile: phone });

  test('a field, a full-sized depot and a body beside the backpack (#1088)', async ({page}) => {
    test.setTimeout(180_000);
    let step = 0;
    const picture = name => page.screenshot({
      path: 'test-results/final/field-' + device + '-' + String(++step).padStart(2,'0') + '-' + name + '.png', style: hideMetricValues,
    });
    async function check(name) {
      await waitForBounces(page);
      const shot = await picture(name);
      expect(await page.evaluate(problems), name).toEqual([]);
      return shot;
    }
    const sheet = page.locator('.action-sheet'), windows = page.locator('.container-pane .window');
    const screen = page.locator('.inventory-screen'), inventory = page.locator('.inventory-page');
    const touch = phone && await page.context().newCDPSession(page);
    const finger = (type, ...touchPoints) => touch.send('Input.dispatchTouchEvent', {type, touchPoints});
    async function click(el, name, right = false) {
      await expect(el).toBeVisible();
      await expect(() => el.scrollIntoViewIfNeeded({timeout:2000})).toPass(); // The server's answer can draw the place anew.
      const p = await middle(el), button = right ? 'right' : 'left';
      if (phone) await finger('touchStart', p);
      else { await page.mouse.move(p.x, p.y); await page.mouse.down({button}); }
      await picture(name + '-pressed');
      if (phone) await finger('touchEnd');
      else { await page.mouse.up({button}); await page.mouse.move(0,0); }
      await waitForBounces(page);
    }
    const roles = { ...JSON.parse(carriedAssets['roles.json']), moveable: [113], names: {106:'bag', 113:'stone', 118:'dead rat'} };
    for (const [file,body] of Object.entries({ ...carriedAssets, 'roles.json': JSON.stringify(roles) })) {
      await page.route('**/assets/860/' + file, r => r.fulfill({body}));
    }
    if (pad) await page.addInitScript(fakeController);
    // Start with the bags closed. Keep the low window for floating frames with independently scrolling grids.
    if (!phone && !pad) await page.addInitScript(fill => {
      localStorage.setItem('otclient.openWindows','[]');
      if (fill) localStorage.setItem('otclient.settings.device.fillWorld','true');
    }, !docked);
    await page.goto('/play.html?version=860&server=local&autologin=0&telemetry=0&tv=' + Number(pad));
    if (pad) { await page.waitForFunction(() => window.padPolls > 2); await tap(page,9); }
    await page.getByLabel('Account name',{exact:true}).fill('mock');
    await page.getByLabel('Password',{exact:true}).fill('mock');
    await button(page,'Log in').click();
    await page.locator('.characters button').first().click();
    await page.waitForFunction(() => window.jameraWorld?.playerCreatureId && window.jameraPixi?.stage.children.length && !document.querySelector('.login-backdrop'));
    if (phone && await page.locator('.quick-chat').isVisible()) await page.locator('.chat-open-btn').tap();
    await page.evaluate(() => window.jameraClient.send(window.jameraClient.getProtocol().chat.buildSay('fixture field')));
    await page.waitForFunction(() => window.jameraWorld.getTile(100,101,7)?.items.some(item => item.id === 113));
    await expect(page.locator('.game-message-overlay .message')).toHaveCount(0, {timeout:15000});
    await page.evaluate(() => document.fonts.ready);
    if (!phone && !pad) await page.mouse.move(0,0);
    await page.waitForTimeout(1000);
    // Keep the mock world still. The controller needs its polling loop.
    if (!pad) await page.evaluate(() => window.jameraPixi.ticker.stop());
    const before = await check('rest');
    async function closed(name) {
      await expect(page.locator('.container-pane .window,.inventory-screen,.inventory-page,.inventory-pane.open,.body-row:visible,.action-sheet,[data-pressed=true],button:active')).toHaveCount(0);
      await waitForBounces(page);
      await expect.poll(async () => differentPixels(page, before, await page.screenshot({ style: hideMetricValues })), { timeout: 10000 }).toBeLessThan(20);
      expect(await differentPixels(page, before, await check(name))).toBeLessThan(20);
    }
    async function browse() {
      if (pad) {
        const battle = page.locator('.battle-pick');
        await press(page,11);
        await picture('r3-pressed');
        await battle.or(sheet).waitFor();
        await press(page,11,false);
        if (await battle.isVisible()) { await picture('battle'); await tap(page,3); }
      } else {
        const at = await page.evaluate(() => {
          const px = key => parseFloat(document.documentElement.style.getPropertyValue(key));
          return { x: px('--player-x'), y: px('--player-y') + px('--world-tile') };
        });
        if (phone) await finger('touchStart',at);
        else { await page.mouse.move(at.x,at.y); await page.mouse.down({button:'right'}); }
        await picture('tile-pressed');
        if (phone) { await expect(sheet).toBeVisible(); await finger('touchEnd'); }
        else await page.mouse.up({button:'right'});
      }
      const entry = button(sheet,'What lies here');
      await expect(entry).toBeVisible();
      await picture('tile-menu');
      const labels = await sheet.locator('.gp-list button').allTextContents();
      const look = labels.findIndex(text => text.startsWith('Look'));
      expect(labels.indexOf('What lies here')).toBe(look === 0 ? labels.length - 1 : look - 1);
      if (pad) await select(page,'.action-sheet','What lies here');
      else await click(entry,'browse');
      await expect(sheet).toHaveCount(0);
    }
    const field = pad ? screen.locator('.inv-section').last() : windows;
    for (const round of [1,2]) {
      await browse();
      const title = field.locator(pad ? '.inv-name' : '.name');
      await expect(title).toHaveText('On the ground');
      await expect(title).toBeVisible();
      expect(await title.evaluate(el => el.scrollWidth <= el.clientWidth + 1 && el.scrollHeight < el.clientHeight + 8)).toBe(true);
      await expect(field.locator(pad ? '.inv-cell' : '.cell')).toHaveCount(1);
      await expect(field.locator(pad ? '.inv-item' : '.filled')).toHaveCount(1);
      await check('field');
      if (pad) await tap(page,1);
      else if (round === 1) await browse(); // Asking for the same tile closes its window.
      else if (phone) {
        await click(page.locator('.menu-quick-btn.inventory'),'inventory');
        await expect(inventory.locator('.other .name')).toHaveText('On the ground');
        await expect(inventory.locator('.other .cell')).toHaveCount(1);
        await check('field-in-inventory');
        await click(inventory.locator('.close'),'close-page');
      } else await click(button(windows,'Close'),'close');
      await closed('field-closed');
    }

    async function closeInventory() {
      if (docked) await page.keyboard.press('i');
      else if (!phone) await click(button(page.locator('.inventory-pane'),'Close inventory'),'close-inventory');
    }
    async function openPack() {
      if (pad) await tap(page,17);
      else if (phone) await click(page.locator('.menu-quick-btn.backpack'),'backpack');
      else {
        await page.keyboard.press('i');
        await picture('inventory');
        await click(page.locator('.inventory-pane [data-place="3"]'),'backpack');
      }
    }
    const pack = pad ? screen.locator('.inv-section').nth(1) : windows.first();
    for (const body of [false,true]) {
      const name = body ? 'Dead rat' : 'Depot';
      // Each move puts the thing at the front of the backpack.
      const index = body ? 4 : 2;
      await openPack();
      const cells = pad ? '.inv-cell:not(.inv-up)' : '.cell';
      await expect(pack.locator(pad ? '.inv-count' : '.name')).toHaveText(pad ? (body ? '5 / 20' : '4 / 20') : 'backpack');
      await check('backpack');
      await page.waitForTimeout(250); // The next use is outside the mock's cooldown.
      if (pad) {
        for (let i = 0; i < index; i++) await tap(page,15);
        await picture('selected');
        await tap(page,0);
      } else if (phone) {
        await click(pack.locator(cells).nth(index),'open');
        if (body) {
          const row = page.locator('.body-row');
          await expect(row.locator('.name')).toHaveText(name);
          await check('body-row');
          await expect(row.locator('.hint')).toContainText('›');
          const strip = row.locator('.bodies');
          const end = () => strip.evaluate(el => el.scrollLeft + el.clientWidth >= el.scrollWidth - 1);
          const p = await middle(strip);
          for (let n = 0; n < 12 && !await end(); n++) {
            await finger('touchStart',p);
            for (let i = 1; i <= 8; i++) await finger('touchMove',{x:p.x - i*16,y:p.y});
            await finger('touchEnd');
            await page.waitForTimeout(500);
          }
          await expect.poll(end).toBe(true);
          await check('body-end');
          await click(row.locator('.cell').last(),'take');
          await expect(row.locator('.cell')).toHaveCount(28);
          await check('body-taken');
          await click(row.locator('.close'),'close-body');
          await closed('body-closed');
          continue;
        }
        await expect(windows.locator('.name')).toHaveText(name);
        await check('depot-alone');
        await page.waitForTimeout(250);
        await click(windows.locator('.beside'),'beside');
      } else {
        await page.keyboard.down('Control');
        await click(pack.locator(cells).nth(index),'open');
        await page.keyboard.up('Control');
      }
      const box = pad ? screen.locator('.inv-section').nth(2) : windows.nth(1);
      await expect(box.locator(pad ? '.inv-name' : '.name')).toHaveText(name);
      await expect(pack.locator(cells)).toHaveCount(20);
      await expect(box.locator(cells)).toHaveCount(30);
      const grid = docked ? page.locator('.side-left > .side-scroll') : box.locator(pad ? '.inv-grid' : '.grid');
      if (docked) {
        // Opening the second bag brings it into view. Scroll back to the first one.
        await grid.hover();
        await page.mouse.wheel(0,-1200);
        await expect.poll(() => grid.evaluate(g => g.scrollTop)).toBe(0);
        await expect(pack.locator('.head')).toBeInViewport({ratio:1});
      }
      await expect(grid).toHaveClass(/more-below/);
      await check('beside');
      const end = () => grid.evaluate(g => g.scrollHeight - g.clientHeight - g.scrollTop <= 1);
      if (pad) {
        for (let i = 0; i < 5; i++) await tap(page,13);
      } else if (phone) {
        const p = await middle(grid);
        for (let n = 0; n < 8 && !await end(); n++) {
          await finger('touchStart',p);
          for (let i = 1; i <= 8; i++) await finger('touchMove',{x:p.x,y:p.y - i*16});
          await finger('touchEnd');
          await page.waitForTimeout(450);
        }
      } else {
        const p = await middle(grid);
        await page.mouse.move(p.x,p.y);
        await page.mouse.wheel(0,1200);
      }
      await expect.poll(end).toBe(true);
      await expect(grid).toHaveClass(/more-above/);
      if (docked) await expect(box.locator(cells).last()).toBeInViewport({ratio:1});
      await check('end');
      const top = await grid.evaluate(g => g.scrollTop);
      const filled = box.locator(pad ? '.inv-item' : '.cell.filled');
      if (pad) {
        await tap(page,3);
        await expect(sheet).toBeVisible();
        await picture('take-menu');
        await select(page,'.action-sheet','Move to Backpack');
      } else if (body) await click(filled.last(),'take');
      else {
        await click(filled.last(),'item',!phone);
        await expect(sheet).toBeVisible();
        await picture('take-menu');
        await click(button(sheet,'To backpack'),'take');
      }
      await expect(filled).toHaveCount(28);
      expect(await grid.evaluate(g => g.scrollTop)).toBe(top);
      await check('taken');
      if (pad) await tap(page,17);
      else {
        await click(button(box,'Close'),'close');
        await check('backpack-again');
        await click(button(pack,'Close'),'close-pack');
        await closeInventory();
      }
      await closed('closed');
    }

    if (pad) return;
    async function drag(from, to, name) {
      const a = await middle(from), b = await middle(to);
      if (phone) {
        await finger('touchStart',a);
        for (const dx of [8,16,24]) await finger('touchMove',{x:a.x + dx,y:a.y});
        for (let i = 1; i <= 8; i++) await finger('touchMove',{x:a.x + (b.x-a.x)*i/8,y:a.y + (b.y-a.y)*i/8});
      } else {
        await page.mouse.move(a.x,a.y);
        await page.mouse.down();
        await page.mouse.move(b.x,b.y,{steps:10});
      }
      await expect(page.locator('.world-item-drag')).toBeVisible();
      await picture(name);
      if (phone) await finger('touchEnd');
      else { await page.mouse.up(); await page.mouse.move(0,0); }
    }
    await browse();
    await expect(windows.locator('.name')).toHaveText('On the ground');
    await openPack();
    await expect(windows.locator('.name')).toHaveText(['backpack','On the ground']);
    await check('field-beside');
    const ground = windows.last().locator('.cell'), first = pack.locator('.cell').first();
    await drag(ground, first, 'taking-last');
    await expect(ground).toHaveCount(1);
    await expect(ground).not.toHaveClass(/filled/);
    await expect(pack.locator('.filled')).toHaveCount(7);
    await check('empty-field');
    await drag(first, ground, 'putting-back');
    await expect(ground).toHaveClass(/filled/);
    await check('field-again');
    await click(button(windows.last(),'Close'),'close');
    await click(button(pack,'Close'),'close-pack');
    await closeInventory();
    await closed('rest-again');
  });
});
