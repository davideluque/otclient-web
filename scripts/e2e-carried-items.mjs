import { expect, test } from '@playwright/test';
import { mockAssets } from './mock-assets.mjs';

for (const {way, tv, touch} of [{way:'the mouse'}, {way:'the pointer of a TV',tv:true}, {way:'a finger',touch:true}]) test.describe(way, () => {
  test.use({hasTouch: !!touch});
  test('use food, open a nested bag and toggle the equipped backpack', async ({page},info) => {
    const press = locator => touch ? locator.tap() : locator.click();
    const shot = name => page.screenshot({path:info.outputPath(name + '.png')});
    await page.setViewportSize({width:1280,height:720});
    for (const [name, body] of Object.entries(mockAssets)) {
      await page.route('**/assets/760/' + name, route => route.fulfill({body}));
    }
    await page.goto('/play.html?autologin=0&telemetry=0&proxy=ws://127.0.0.1:18090&tv=' + Number(!!tv));
    await page.getByLabel('Account number',{exact:true}).fill('1');
    await page.getByLabel('Password', {exact:true}).fill('1');
    await page.getByRole('button', {name:'Log in'}).click();
    await page.getByRole('button', {name:/Trinity/}).click();
    const menu = page.locator('.game-menu-btn');
    await menu.click();
    await page.locator('.game-menu-pane').getByRole('button', {name:'Chat',exact:true}).click();
    if (await page.locator('.quick-chat-expand').isVisible()) await page.locator('.quick-chat-expand').click(); // Without a controller it opens small.
    await page.locator('.full-chat-input-row input').fill('fixture carried items');
    await page.locator('.full-chat-input-row button').click();
    await page.keyboard.press('Escape');

    if (touch) await page.locator('.menu-quick-btn.inventory').tap();
    const backpack = page.locator('.container-pane .name').filter({hasText:'My backpack'});
    if (!tv && !touch) await expect(backpack).toBeVisible();
    const cells = page.locator(touch ? '.inventory-page .other .cell.filled' : '.container-pane .cell.filled');
    await expect(cells).toHaveCount(2);
    const sheet = page.locator('.action-sheet');
    // These files do not say what the food is good for: then the menu opens.
    await press(cells.first());
    if (touch) await press(page.locator('.inventory-page .more'));
    await press(sheet.getByRole('button', {name:'Use',exact:true}));
    await expect(cells).toHaveCount(1);
    await press(cells.first());
    await expect(sheet).toHaveCount(0); // It opens at once.
    if (touch) {
      const inventory = page.locator('.inventory-page');
      await expect(inventory.locator('.other .name')).toHaveText('Nested bag');
      await expect(inventory.locator('.pack .name')).toHaveText('My backpack');
      await expect(page.locator('.container-pane .window')).toHaveCount(0);
      await inventory.locator('.slot.filled').tap();
      await expect(inventory.locator('.pack .name')).toHaveText('My backpack');
      await inventory.locator('.close').tap();
      await expect(inventory).toHaveCount(0);
      await page.locator('.menu-quick-btn.inventory').tap();
      await expect(inventory.locator('.pack .name')).toHaveText('My backpack');
      await expect(inventory.locator('.other')).toHaveCount(0);
      return;
    }
    const bags = page.locator('.container-pane .window');
    await expect(bags).toHaveCount(tv ? 1 : 2);
    await expect(bags.locator('.name')).toHaveText(tv ? ['Nested bag'] : ['My backpack','Nested bag']);
    if (tv) {
      await menu.click();
      await page.locator('.game-menu-pane').getByRole('button', {name:'Inventory',exact:true}).click();
      // The controller screen, worked with the TV remote's pointer: its hint line can be clicked.
      const screen = page.locator('.inventory-screen');
      await expect(screen.locator('.gp-tabs').getByRole('button', {name:'My backpack'})).toBeVisible();
      await screen.locator('.gp-hints').getByText('Close', {exact:true}).click();
      await expect(screen).toHaveCount(0);
      // The list form waits while the backpack's window still closes.
      await expect(page.locator('.container-pane .name')).toHaveText(['Nested bag']);
      return;
    }
    const backpackSlot = page.locator('.side-right .inventory-pane .slot.filled');
    // On a computer the first press closes the backpack beside the nested bag.
    await shot('01-bags');
    await backpackSlot.hover();
    await page.mouse.down();
    await shot('02-pressed');
    await page.mouse.up();
    await expect(backpack).toHaveCount(0);
    await shot('03-closed');
    await press(backpackSlot);
    await expect(backpack).toBeVisible();
    await expect(sheet).toHaveCount(0);
    await shot('04-open');
    await press(backpackSlot);
    await expect(backpack).toHaveCount(0);
    await expect(page.locator('.container-pane .name')).toHaveText('Nested bag');
    await shot('05-closed-again');
  });
});
