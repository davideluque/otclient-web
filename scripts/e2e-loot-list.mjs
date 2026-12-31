import { expect, test } from '@playwright/test';
import { fakeController, press, select, tap } from './controller-flow.mjs';
import { lootAssets } from './mock-assets.mjs';
import { differentPixels, hideMetricValues } from './lib/pictures.mjs';
import { waitForBounces } from './lib/pressBounce.mjs';

test.describe.configure({ mode: 'serial' });
const button = (where, name) => where.getByRole('button', { name, exact: true });

for (const [width, height] of [[1280,720], [390,844], [844,390], [1920,1080]]) test.describe(width + 'x' + height, () => {
  const pad = width === 1920, touch = width < 900;
  test.use({ viewport: { width, height }, hasTouch: touch, isMobile: touch });

  test('choose what to loot, close and open again', async ({ page }, info) => {
    test.setTimeout(180_000);
    if (pad) await page.addInitScript(fakeController);
    for (const [name, body] of Object.entries(lootAssets())) await page.route('**/assets/860/' + name, r => r.fulfill({ body }));
    await page.goto('/play.html?version=860&server=local&autologin=0&telemetry=0&tv=' + Number(pad));
    if (pad) { await page.waitForFunction(() => window.padPolls > 2); await tap(page, 9); }
    const click = locator => touch ? locator.tap() : locator.click();
    await page.getByLabel('Account name', { exact: true }).fill('loot' + width + 'x' + info.retry + 'x' + info.repeatEachIndex);
    await page.getByLabel('Password', { exact: true }).fill('mock');
    await click(button(page, 'Log in'));
    await click(page.getByRole('button', { name: /Trinity/ }));
    await page.waitForFunction(() => window.jameraWorld?.tileRevision && window.jameraPixi?.stage.children.length);
    await page.evaluate(async () => {
      const client = window.jameraClient;
      for (const words of ['fixture inventory', 'fixture body']) client.send(client.getProtocol().chat.buildSay(words));
      const send = client.send.bind(client);
      window.takes = 0;
      client.send = (packet, player) => {
        if (packet.toUint8Array()[0] === 0x8f) window.takes++;
        return send(packet, player);
      };
      await document.fonts.ready;
    });
    const bag = page.locator('body > .combat-buttons .loot-nearby,.action-bar .loot-nearby'), menu = page.locator('.game-menu-pane.open');
    const settings = page.getByRole('dialog', { name: 'Settings', exact: true });
    const dialog = page.getByRole('dialog', { name: 'What to loot' }), rows = dialog.locator('.gp-row');
    const sheet = page.locator('.action-sheet'), active = dialog.locator('.gp-tabs [aria-pressed=true]');
    const finger = touch ? await page.context().newCDPSession(page) : null;
    let step = 0;
    async function shot(name, held = false) {
      if (!held) await waitForBounces(page);
      const image = await page.screenshot({ style: hideMetricValues, path: info.outputPath('loot-list', String(++step).padStart(2,'0') + '-' + name + '.png') });
      if (!held && await dialog.isVisible()) {
        await expect(active).toHaveCount(1);
        expect(await dialog.locator('.settings-panel').evaluate((panel, touch) => {
          const problems = [], boxes = [];
          if (panel.scrollHeight > panel.clientHeight || panel.scrollWidth > panel.clientWidth) problems.push('panel scrolls');
          for (const el of panel.querySelectorAll('button,.gp-title,.gp-label,.gp-hints')) {
            if (!el.getClientRects().length) continue;
            const r = el.getBoundingClientRect();
            if (el.scrollWidth > el.clientWidth + 1 || !el.matches('.gp-title') && el.scrollHeight > el.clientHeight + 1) problems.push('cut ' + el.textContent);
            if (!el.matches('button')) continue;
            if (touch && Math.min(r.width, r.height) < 44) problems.push('small ' + el.textContent);
            if (boxes.some(b => b.left < r.right && b.right > r.left && b.top < r.bottom && b.bottom > r.top)) problems.push('overlap');
            boxes.push(r);
          }
          return problems;
        }, touch), name).toEqual([]);
      }
      return image;
    }
    async function ask(locator, name) {
      await locator.scrollIntoViewIfNeeded();
      if (touch) {
        const b = await locator.boundingBox();
        await finger.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: b.x + b.width / 2, y: b.y + b.height / 2 }] });
        await shot(name + '-pressed', true);
        await expect(name === 'item' ? sheet : dialog).toBeVisible();
        await shot(name + '-held', true);
        await finger.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      } else {
        await locator.hover();
        await page.mouse.down({ button: 'right' });
        await shot(name + '-pressed', true);
        await page.mouse.up({ button: 'right' });
      }
    }
    async function throughSettings() {
      if (pad) await tap(page, 9); else await click(page.locator('.game-menu-btn'));
      await expect(menu).toBeVisible();
      await shot('menu');
      if (pad) await select(page, '.game-menu-pane.open', 'Settings'); else await click(button(menu, 'Settings'));
      await expect(settings.getByRole('tab', { name: 'Gameplay' })).toHaveAttribute('aria-selected', 'true');
      if (pad) {
        const selected = settings.locator('.settings-row.selected');
        for (let i = 0; i < 15 && !((await selected.textContent()).includes('What to loot')); i++) await tap(page, 13);
        await expect(selected).toContainText('What to loot');
      } else await button(settings, 'What to loot').scrollIntoViewIfNeeded();
      await shot('gameplay');
      if (pad) await tap(page, 0); else await click(button(settings, 'What to loot'));
    }
    async function close() {
      if (pad) await tap(page, 1); else await click(dialog.locator('.gp-close'));
      await expect(dialog).toHaveCount(0);
      if (await settings.isVisible()) {
        await shot('back-to-gameplay');
        if (pad) await tap(page, 1); else await click(settings.locator('.gp-close'));
      }
      await expect(page.locator('.settings-pane.open,.action-sheet,.game-menu-pane.open,button:active,[data-pressed=true]')).toHaveCount(0);
    }
    if (pad) await expect(page.locator('.controller-hud')).toBeVisible();
    else await expect(bag).toBeVisible();
    if (touch && await page.locator('.quick-chat').isVisible()) await page.locator('.chat-open-btn').tap();
    await shot('rest');
    if (pad) {
      await press(page, 4);
      await shot('l1', true);
      await tap(page, 0);
      await press(page, 4, false);
    } else await click(bag);
    await expect.poll(() => page.evaluate(() => window.takes)).toBe(1);
    await expect(dialog).toHaveCount(0);
    await shot('loot');

    if (pad) {
      await tap(page, 17);
      await expect(page.locator('.inv-amount output')).toHaveText('40 / 40');
      await tap(page, 15);
      await expect(page.locator('.inv-label')).toHaveText('Health potion');
      await shot('inventory');
      await tap(page, 3);
    } else {
      if (touch) await page.locator('.menu-quick-btn.inventory').tap();
      else {
        await page.locator('.game-menu-btn').click();
        await button(menu, 'Inventory').click();
        await page.locator('.inventory-pane .slot.filled').click();
      }
      const potion = page.locator(touch ? '.inventory-page .pack .cell.filled' : '.container-pane .cell.filled').nth(1);
      await expect(potion).toBeVisible();
      await shot('inventory');
      await ask(potion, 'item');
    }
    await expect(sheet.locator('.title')).toHaveText('Health potion');
    const labels = await sheet.locator('.gp-list button').allTextContents();
    expect(labels.slice(-2)).toEqual(['Never loot this', touch || pad ? 'Look' : 'Look (Shift)']);
    if (touch) await button(sheet, 'Never loot this').scrollIntoViewIfNeeded();
    await shot('item-menu');
    if (pad) await select(page, '.action-sheet-backdrop', 'Never loot this');
    else await click(button(sheet, 'Never loot this'));
    await expect(page.locator('.gp-popup')).toContainText('All but my list');
    await shot('added');
    if (pad) await tap(page, 1);
    else {
      if (!touch) await button(page.locator('.container-pane'), 'Close').click();
      await click(button(page, 'Close inventory'));
    }
    await expect(page.locator('.gp-popup,.game-message-overlay .message,.look-text .message')).toHaveCount(0, { timeout: 15000 });
    // The mouse can end up over the small map, which then shows its buttons.
    const aside = async () => { if (!touch && !pad) await page.mouse.move(width / 2, height / 3); };
    await aside();
    const before = await shot('before-page');
    // The numbers on the hotkeys and the controller's hints come back a moment after the page has gone.
    const asBefore = async name => {
      await aside();
      await expect.poll(async () => differentPixels(page, before, await page.screenshot({ style: hideMetricValues })), { timeout: 10_000 }).toBeLessThan(200);
      await shot(name);
    };
    if (pad) await throughSettings(); else await ask(bag, 'bag');
    await expect(active).toHaveText('All but my list');
    await expect(dialog.locator('.settings-group')).toHaveText('Never looted');
    await expect(rows.locator('.gp-label')).toHaveText('Health potion');
    await expect(rows.locator('canvas')).toHaveCount(1);
    await shot('never');
    if (pad) {
      await tap(page, 13);
      await expect(rows).toHaveClass(/selected/);
      await shot('selected');
      await tap(page, 0);
    } else await click(button(rows, 'Remove Health potion'));
    await expect(dialog.locator('.gp-empty')).toHaveText("Open an item's menu and choose Never loot this.");
    await shot('removed');
    if (pad) await tap(page, 14); else await click(button(dialog, 'Everything'));
    await expect(active).toHaveText('Everything');
    await expect(dialog.locator('.gp-empty')).toHaveText('The loot button takes everything from the bodies around you.');
    await shot('everything');
    if (pad) {
      await tap(page, 15);
      await expect(active).toHaveText('All but my list');
      await tap(page, 0);
    } else await click(button(dialog, 'Only my list'));
    await expect(active).toHaveText('Only my list');
    await expect(dialog.locator('.settings-group')).toHaveText('Always looted');
    await expect(rows.locator('.gp-label')).toHaveText(['Gold coin','Platinum coin','Crystal coin']);
    await expect(rows.locator('canvas')).toHaveCount(3);
    await shot('coins');
    if (pad) { await tap(page, 13); await tap(page, 0); }
    else await click(button(rows.first(), 'Remove Gold coin'));
    await expect(rows).toHaveCount(2);
    await shot('coin-removed');
    await close();
    await asBefore('closed');
    await throughSettings();
    await expect(active).toHaveText('Only my list');
    await expect(rows.locator('.gp-label')).toHaveText(['Platinum coin','Crystal coin']);
    await shot('opened-again');
    await close();
    await asBefore('closed-again');
    expect(await page.evaluate(() => window.takes)).toBe(1);
  });
});
