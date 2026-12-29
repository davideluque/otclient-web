// A finger opens a bag in a bag with one tap, goes back with the arrow, and gets the menu when it stays.
import {expect, test} from '@playwright/test';
import {mockAssets} from './mock-assets.mjs';

for (const [name,width,height] of [['upright',390,844],['sideways',844,390]]) test.describe(name, () => {
  test.use({hasTouch:true,isMobile:true,viewport:{width,height}});
  test('one tap opens a bag in a bag', async ({page}, info) => {
    for (const [file,body] of Object.entries(mockAssets)) await page.route('**/assets/760/' + file,r => r.fulfill({body}));
    await page.goto('/play.html?autologin=0&telemetry=0&proxy=ws://127.0.0.1:18090');
    await page.getByLabel('Account number',{exact:true}).fill('1');
    await page.getByLabel('Password',{exact:true}).fill('1');
    await page.getByRole('button',{name:'Log in'}).tap();
    await page.getByRole('button',{name:/Trinity/}).tap();
    await expect(page.locator('.hud')).toBeVisible();
    await page.evaluate(() => window.jameraClient.send(window.jameraClient.getProtocol().chat.buildSay('fixture carried items')));
    await page.locator('.menu-quick-btn.inventory').tap();
    const cells = page.locator('.inventory-page .other .cell.filled'), sheet = page.locator('.action-sheet'), title = page.locator('.inventory-page .other .name');
    const shot = step => page.screenshot({path:info.outputPath(step + '.png')});
    await expect(cells).toHaveCount(2);
    const before = await title.textContent();
    await shot('1-bag');
    // Food keeps its menu.
    await cells.first().tap();
    await page.locator('.inventory-page .more').tap();
    await expect(sheet).toBeVisible();
    await shot('2-food-menu');
    await sheet.locator('.cancel').tap();
    await expect(sheet).toHaveCount(0);

    await cells.nth(1).tap();
    await expect(title).toHaveText('Nested bag');
    await expect(sheet).toHaveCount(0);
    await shot('3-opened');
    await page.locator('.inventory-page').getByRole('button',{name:'Up',exact:true}).tap();
    await expect(title).toHaveText(before);
    await shot('4-back');

    await expect(cells).toHaveCount(2);
    const box = await cells.nth(1).boundingBox(), touches = await page.context().newCDPSession(page);
    await touches.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:box.x + box.width / 2,y:box.y + box.height / 2}]});
    await expect(sheet).toContainText('Open in new window');
    await touches.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
    await shot('5-held');
    await expect(title).toHaveText(before);
    await sheet.locator('.cancel').tap();
    await expect(sheet).toHaveCount(0);
    await cells.nth(1).tap();
    await expect(title).toHaveText('Nested bag');
    await shot('6-second-time');
  });
});
