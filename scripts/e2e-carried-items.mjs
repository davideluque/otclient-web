import { expect, test } from '@playwright/test';
import { mockAssets } from './mock-assets.mjs';

for (const tv of [false, true]) {
  test('use food, open a nested bag and toggle the equipped backpack with a pointer (TV=' + tv + ')', async ({page}) => {
    await page.setViewportSize({width:1280,height:720});
    for (const [name, body] of Object.entries(mockAssets)) {
      await page.route('**/assets/760/' + name, route => route.fulfill({body}));
    }
    await page.goto('/jamera.html?autologin=0&telemetry=0&proxy=ws://127.0.0.1:18090&tv=' + Number(tv));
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
    await cells.first().click();
    const sheet = page.locator('.action-sheet');
    await sheet.getByRole('button', {name:'Use',exact:true}).click();
    await expect(cells).toHaveCount(1);
    await cells.first().click();
    await sheet.getByRole('button', {name:'Open',exact:true}).click();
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
    await backpackSlot.click();
    const backpack = page.locator('.container-pane .name').filter({hasText:'My backpack'});
    await expect(backpack).toBeVisible();
    await backpackSlot.click();
    await expect(backpack).toHaveCount(0);
    await expect(page.locator('.container-pane .name')).toHaveText('Nested bag');
  });
}
