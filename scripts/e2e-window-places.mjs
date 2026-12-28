// #1092: on a computer a window opens beside the character and never over the bars.
import {expect, test} from '@playwright/test';
import {mockAssets} from './mock-assets.mjs';
import {openMenu} from './controller-flow.mjs';

for (const [width, height] of [[1920,1080],[1440,900]]) test('each window opens beside the character and below the bars at ' + width, async ({page}) => {
  test.setTimeout(90_000);
  await page.setViewportSize({width,height});
  for (const [file,body] of Object.entries(mockAssets)) await page.route('**/assets/760/' + file, r => r.fulfill({body}));
  await page.goto('/play.html?tv=0&autologin=0&telemetry=0&proxy=ws://127.0.0.1:18090');
  await page.getByLabel('Account number',{exact:true}).fill('1');
  await page.getByLabel('Password',{exact:true}).fill('mock');
  await page.getByRole('button',{name:'Log in'}).click();
  await page.getByRole('button',{name:/Trinity/}).click();
  await page.waitForFunction(() => window.jameraWorld?.tileRevision && window.jameraPixi?.stage.children.length);
  await expect(page.locator('.quick-chat.strip')).toBeVisible();

  const menu = async (...names) => {
    await openMenu(page);
    for (const name of names) await page.locator('.game-menu-pane').getByRole('button',{name,exact:true}).click();
  };
  const fixture = name => page.evaluate(name => {
    const input = document.querySelector('.quick-chat.strip input');
    input.value = 'fixture ' + name;
    input.dispatchEvent(new Event('input',{bubbles:true}));
    input.closest('.quick-chat-input-row').querySelector('button').click();
  }, name);
  /** The names of what a window covers. */
  const covers = (window, others) => page.evaluate(([window, others]) => {
    const root = document.documentElement.style, [x,y,tile] = ['--player-x','--player-y','--world-tile'].map(name => parseFloat(root.getPropertyValue(name)));
    const boxes = selector => [...document.querySelectorAll(selector)].filter(el => el.checkVisibility()).map(el => el.getBoundingClientRect()).filter(box => box.width);
    const parts = [['the character',{left:x - tile / 2,right:x + tile / 2,top:y - tile,bottom:y + tile / 2}], ...others.flatMap(name => boxes(name).map(box => [name,box]))];
    return boxes(window).flatMap(a => parts.filter(([,b]) => a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1).map(([name]) => name));
  }, [window, others]);
  const FIXED = ['.hud-bar','.hud-level','.quick-chat.strip'], BESIDE = [...FIXED,'.minimap','.battle-list','.touch-hotkeys','body > .combat-buttons'];

  await menu('Battle');
  for (const [name, selector, show] of [
    ['skills','.skill-pane',() => menu('Character','Skills')],
    ['friends','.vip-list .card',() => menu('VIP')],
    ['shop','.shop-pane',() => fixture('shop')],
    ['trade','.trade-pane',() => fixture('trade')],
    ['letter','.text-window .card',() => fixture('letter')],
  ]) {
    await show();
    const pane = page.locator(selector).first();
    await expect(pane, name).toBeVisible();
    expect(await covers(selector,FIXED), name).toEqual([]);
    await pane.getByRole('button',{name:/close|done|cancel/i}).first().click();
    await expect(pane, name).toBeHidden();
  }
  await menu('Inventory');
  await fixture('container');
  await expect(page.locator('.container-pane .window')).toHaveCount(1);
  // Four full backpacks, as the page would draw them.
  await page.evaluate(() => {
    const pane = document.querySelector('.container-pane'), bag = pane.querySelector('.window'), grid = bag.querySelector('.grid');
    while (grid.children.length < 20) grid.append(grid.lastElementChild.cloneNode(true));
    for (let i = 0; i < 3; i++) pane.append(bag.cloneNode(true));
  });
  expect(await covers('.inventory-pane',BESIDE), 'inventory').toEqual([]);
  expect(await covers('.container-pane .window',[...BESIDE,'.inventory-pane']), 'bags').toEqual([]);
});
