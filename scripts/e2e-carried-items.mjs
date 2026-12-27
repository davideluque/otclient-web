import { expect, test } from '@playwright/test';
import { mockAssets } from './mock-assets.mjs';

for (const {way, tv, touch} of [{way:'the mouse'}, {way:'the pointer of a TV',tv:true}, {way:'a finger',touch:true}]) test.describe(way, () => {
  test.use({hasTouch: !!touch});
  test('use food, open a nested bag and toggle the equipped backpack', async ({page}) => {
    const mouse = !tv && !touch, press = locator => touch ? locator.tap() : locator.click();
    await page.setViewportSize({width:1280,height:720});
    for (const [name, body] of Object.entries(mockAssets)) {
      await page.route('**/assets/760/' + name, route => route.fulfill({body}));
    }
    await page.goto('/jamera.html?autologin=0&telemetry=0&proxy=ws://127.0.0.1:18090&tv=' + Number(!!tv));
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

    const cells = page.locator('.container-pane .cell.filled');
    await expect(cells).toHaveCount(2);
    const sheet = page.locator('.action-sheet');
    // As in Tibia the right button uses. These files do not say what the food is good for: then the menu opens.
    if (mouse) await cells.first().click({button:'right'}); else await press(cells.first());
    await press(sheet.getByRole('button', {name:'Use',exact:true}));
    await expect(cells).toHaveCount(1);
    if (mouse) await cells.first().click({button:'right'});
    else {
      await press(cells.first());
      await press(sheet.getByRole('button', {name:'Open',exact:true}));
    }
    await expect(page.locator('.container-pane .window')).toHaveCount(1);
    await expect(page.locator('.container-pane .name')).toHaveText('Nested bag');
    await menu.click();
    await page.locator('.game-menu-pane').getByRole('button', {name:'Inventory',exact:true}).click();
    if (tv) {
      // The controller screen, worked with the TV remote's pointer: its hint line can be clicked.
      const screen = page.locator('.inventory-screen');
      await expect(screen.locator('.gp-tabs').getByRole('button', {name:'My backpack'})).toBeVisible();
      await screen.locator('.gp-hints').getByText('Close', {exact:true}).click();
      await expect(screen).toHaveCount(0);
      // The list form waits while the backpack's window still closes.
      await expect(page.locator('.container-pane .name')).toHaveText(['Nested bag']);
      return;
    }
    const backpackSlot = page.locator('.inventory-pane .slot.filled');
    if (mouse) await backpackSlot.click({button:'right'}); else await press(backpackSlot);
    const backpack = page.locator('.container-pane .name').filter({hasText:'My backpack'});
    await expect(backpack).toBeVisible();
    await expect(sheet).toHaveCount(0);
    await press(backpackSlot);
    await expect(backpack).toHaveCount(0);
    await expect(page.locator('.container-pane .name')).toHaveText('Nested bag');
  });
});
