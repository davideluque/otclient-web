// A text that is longer than its window says so until its end; bags and the inventory let nothing shine through.
import {expect, test} from '@playwright/test';
import {mockAssets} from './mock-assets.mjs';

for (const [name,width,height] of [['upright',390,844],['sideways',844,390],['computer',1280,720]]) test.describe(name, () => {
  const touch = name !== 'computer';
  test.use({hasTouch:touch,isMobile:touch,viewport:{width,height}});
  test('a long text and the bags', async ({page}, info) => {
    test.setTimeout(120_000);
    for (const [file,body] of Object.entries(mockAssets)) await page.route('**/assets/760/' + file,r => r.fulfill({body}));
    const press = locator => touch ? locator.tap() : locator.click();
    const say = text => page.evaluate(text => window.jameraClient.send(window.jameraClient.getProtocol().chat.buildSay(text)), text);
    const shot = step => page.screenshot({path:info.outputPath(step + '.png')});
    await page.goto('/play.html?autologin=0&telemetry=0&proxy=ws://127.0.0.1:18090&tv=0');
    await page.getByLabel('Account number',{exact:true}).fill('1');
    await page.getByLabel('Password',{exact:true}).fill('1');
    await press(page.getByRole('button',{name:'Log in'}));
    await press(page.getByRole('button',{name:/Trinity/}));
    await expect(page.locator('.hud')).toBeVisible();

    const text = page.locator('.text-window'), more = text.locator('.more'), content = text.locator('.content'), close = text.getByRole('button',{name:'Close',exact:true});
    await say('fixture text');
    await expect(text).toBeVisible();
    await expect(more).toBeHidden();
    await shot('1-short');
    await press(close);
    await expect(text).toBeHidden();
    await say('fixture long text');
    await expect(more).toBeVisible();
    const size = () => text.locator('.card').evaluate(el => { const box = el.getBoundingClientRect(); return [box.top, box.height]; });
    const before = await size();
    await shot('2-long');
    for (let i = 0; i < 12 && await more.isVisible(); i++) { await press(more); await page.waitForTimeout(100); }
    await expect(more).toBeHidden();
    expect(await size()).toEqual(before);
    expect(await content.evaluate(el => el.scrollHeight - el.clientHeight - el.scrollTop)).toBeLessThanOrEqual(1);
    await shot('3-end');
    await press(close);
    await expect(text).toBeHidden();
    // The second time it starts at its beginning again.
    await say('fixture long text');
    await expect(more).toBeVisible();
    expect(await content.evaluate(el => el.scrollTop)).toBe(0);
    await press(close);
    await expect(text).toBeHidden();

    await say('fixture inventory');
    if (touch) await press(page.getByRole('button',{name:'Inventory',exact:true}).first()); else { await page.locator('.game-menu-btn').click(); await page.locator('.game-menu-pane').getByRole('button',{name:'Inventory',exact:true}).click(); }
    const inventory = page.locator(touch ? '.inventory-page' : '.inventory-pane'), worn = inventory.locator('.slot.filled');
    await expect(worn.first()).toBeVisible();
    await shot('4-inventory');
    await press(inventory.locator('[data-place="3"]'));
    await expect(page.locator(touch ? '.inventory-page .pack[data-container-id]' : '.container-pane .window').first()).toBeVisible();
    await shot('5-bags');
    const seen = await page.evaluate(() => [...document.querySelectorAll('.container-pane .window, .inventory-pane, .inventory-page')].map(el => getComputedStyle(el).backgroundColor));
    for (const colour of seen) expect(colour).toMatch(/^rgb\(/);
    // Every word fits its place.
    expect(await page.evaluate(() => [...document.querySelectorAll('.inventory-pane .slot, .inventory-page .slot')].filter(el => el.scrollWidth > el.clientWidth).map(el => el.textContent))).toEqual([]);
  });
});
