// #1092: on a computer a window opens beside the character and never over the bars.
import {expect, test} from '@playwright/test';
import {mockAssets} from './mock-assets.mjs';
import {openMenu, saveHotkeys} from './controller-flow.mjs';

async function enter(page) {
  await page.getByLabel('Account number',{exact:true}).fill('1');
  await page.getByLabel('Password',{exact:true}).fill('mock');
  await page.getByRole('button',{name:'Log in'}).click();
  await page.getByRole('button',{name:/Trinity/}).click();
  await page.waitForFunction(() => window.jameraWorld?.tileRevision && window.jameraPixi?.stage.children.length);
  await expect(page.locator('.quick-chat.strip')).toBeVisible();
}
async function open(page, width, height) {
  await page.setViewportSize({width,height});
  for (const [file,body] of Object.entries(mockAssets)) await page.route('**/assets/760/' + file, r => r.fulfill({body}));
  await page.goto('/play.html?tv=0&autologin=0&telemetry=0&proxy=ws://127.0.0.1:18090');
  await enter(page);
}
const menu = async (page, ...names) => {
  await openMenu(page);
  for (const name of names) await page.locator('.game-menu-pane').getByRole('button',{name,exact:true}).click();
};
const fixture = (page, name) => page.evaluate(name => {
  const input = document.querySelector('.quick-chat.strip input');
  input.value = 'fixture ' + name;
  input.dispatchEvent(new Event('input',{bubbles:true}));
  input.closest('.quick-chat-input-row').querySelector('button').click();
}, name);

for (const [width, height] of [[1920,1080],[1440,900]]) test('each window opens beside the character and below the bars at ' + width, async ({page}) => {
  test.setTimeout(90_000);
  await open(page,width,height);
  /** The names of what a window covers. */
  const covers = (window, others) => page.evaluate(([window, others]) => {
    const root = document.documentElement.style, [x,y,tile] = ['--player-x','--player-y','--world-tile'].map(name => parseFloat(root.getPropertyValue(name)));
    const boxes = selector => [...document.querySelectorAll(selector)].filter(el => el.checkVisibility()).map(el => el.getBoundingClientRect()).filter(box => box.width);
    const parts = [['the character',{left:x - tile / 2,right:x + tile / 2,top:y - tile,bottom:y + tile / 2}], ...others.flatMap(name => boxes(name).map(box => [name,box]))];
    return boxes(window).flatMap(a => parts.filter(([,b]) => a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1).map(([name]) => name));
  }, [window, others]);
  const FIXED = ['.hud-bar','.hud-level','.quick-chat.strip'], BESIDE = [...FIXED,'.minimap','.battle-list','.touch-hotkeys','body > .combat-buttons'];

  await menu(page,'Battle');
  for (const [name, selector, show] of [
    ['skills','.skill-pane',() => menu(page,'Character','Skills')],
    ['friends','.vip-list .card',() => menu(page,'VIP')],
    ['shop','.shop-pane',() => fixture(page,'shop')],
    ['trade','.trade-pane',() => fixture(page,'trade')],
    ['letter','.text-window .card',() => fixture(page,'letter')],
  ]) {
    await show();
    const pane = page.locator(selector).first();
    await expect(pane, name).toBeVisible();
    expect(await covers(selector,FIXED), name).toEqual([]);
    await pane.getByRole('button',{name:/close|done|cancel/i}).first().click();
    await expect(pane, name).toBeHidden();
  }
  await menu(page,'Inventory');
  await fixture(page,'container');
  await expect(page.locator('.container-pane .window')).toHaveCount(1);
  // Four full backpacks, as the page would draw them.
  await page.evaluate(() => {
    const pane = document.querySelector('.container-pane'), bag = pane.querySelector('.window'), grid = bag.querySelector('.grid');
    while (grid.children.length < 20) grid.append(grid.lastElementChild.cloneNode(true));
    for (let i = 0; i < 2; i++) pane.append(bag.cloneNode(true));
  });
  const free = await page.locator('.container-pane').evaluate(pane => {
    const [, second, third] = [...pane.children].map(el => el.getBoundingClientRect());
    return document.elementFromPoint(third.left + third.width / 2,second.top + second.height / 2)?.tagName;
  });
  expect(free, 'the floor where a fourth bag would stand').toBe('CANVAS');
  await page.evaluate(() => { const pane = document.querySelector('.container-pane'); pane.append(pane.firstElementChild.cloneNode(true)); });
  expect(await covers('.inventory-pane',BESIDE), 'inventory').toEqual([]);
  expect(await covers('.container-pane .window',[...BESIDE,'.inventory-pane']), 'bags').toEqual([]);
});

test('a moved window keeps its place, stays in view, and goes back with one button', async ({page}) => {
  test.setTimeout(90_000);
  await open(page,1920,1080);
  const inventory = page.locator('.inventory-pane'), bags = page.locator('.container-pane');
  const show = async () => {
    await menu(page,'Inventory');
    await fixture(page,'container');
    await expect(inventory).toBeVisible();
    await expect(bags).toBeVisible();
  };
  const at = async pane => { const box = await pane.boundingBox(); return [Math.round(box.x),Math.round(box.y)]; };
  const move = async (pane, title, x, y) => {
    const box = await pane.locator(title).first().boundingBox();
    await page.mouse.move(box.x + 30,box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + 30 + x,box.y + box.height / 2 + y,{steps:5});
    await page.mouse.up();
  };
  await show();
  const first = [await at(inventory),await at(bags)];
  await move(inventory,'.drag-handle',-100,300);
  await move(bags,'.head',900,60);
  const moved = [await at(inventory),await at(bags)];
  expect(moved[0]).toEqual([first[0][0] - 100,first[0][1] + 300]);
  expect(moved[1]).toEqual([first[1][0] + 900,first[1][1] + 60]);

  await menu(page,'Character','Skills');
  const skills = page.locator('.skill-pane'), atFirst = await at(skills);
  await move(skills,'.head',200,100);
  expect(await at(skills)).toEqual([atFirst[0] + 200,atFirst[1] + 100]);
  await skills.getByRole('button',{name:/close/i}).click();

  await page.reload();
  await enter(page);
  await show();
  expect([await at(inventory),await at(bags)], 'after a reload').toEqual(moved);

  await page.setViewportSize({width:1100,height:620});
  for (const [name, pane] of [['inventory',inventory],['bags',bags]]) {
    await expect.poll(async () => { const box = await pane.boundingBox(); return box.x >= 0 && box.y >= 0 && box.x + box.width <= 1100 && box.y + 40 <= 620; }, name + ' in a small window').toBe(true);
  }
  await page.setViewportSize({width:1920,height:1080});
  await expect.poll(async () => [await at(inventory),await at(bags)], 'in the big window again').toEqual(moved);

  await menu(page,'Settings');
  await page.getByRole('tab',{name:'Display',exact:true}).click();
  const back = page.getByRole('button',{name:/Put all windows back/});
  await expect(back).toContainText('3 moved');
  await back.click();
  await expect(back).toContainText('None moved');
  await page.locator('.settings-panel').getByRole('button',{name:/close|done/i}).first().click();
  expect([await at(inventory),await at(bags)], 'back').toEqual(first);
});

test('a high chat leaves room for bags and letters', async ({page}) => {
  test.setTimeout(90_000);
  await page.addInitScript(() => {
    localStorage.setItem('otclient.display.size','large');
    localStorage.setItem('otclient.chat.strip',JSON.stringify({height:900,folded:false}));
  });
  await open(page,1280,720);
  await fixture(page,'container');
  await expect(page.locator('.container-pane .window')).toHaveCount(1);
  const bags = await page.evaluate(() => {
    const pane = document.querySelector('.container-pane'), bag = pane.querySelector('.window'), grid = bag.querySelector('.grid');
    while (grid.children.length < 20) grid.append(grid.lastElementChild.cloneNode(true));
    for (let i = 0; i < 2; i++) pane.append(bag.cloneNode(true));
    return grid.clientHeight >= grid.firstElementChild.offsetHeight;
  });
  expect(bags, 'a whole row of each bag shows').toBe(true);
  await fixture(page,'letter');
  const card = page.locator('.text-window .card');
  await expect(card).toBeVisible();
  // As a letter one can write in.
  const room = await card.evaluate(el => {
    el.closest('.text-window').classList.add('editable');
    const field = document.createElement('textarea');
    field.className = 'content';
    el.querySelector('.content').replaceWith(field);
    return {bottom:el.getBoundingClientRect().bottom,actions:el.querySelector('.actions').getBoundingClientRect().bottom,world:parseFloat(document.documentElement.style.getPropertyValue('--world-bottom'))};
  });
  expect(room.actions).toBeLessThanOrEqual(room.bottom);
  expect(room.bottom).toBeLessThanOrEqual(room.world + 1);
});

// #1175. The same on an upright and a sideways phone: a finger needs all of these.
test.describe('on a phone', () => {
  test.use({hasTouch:true,isMobile:true});
  for (const [width, height] of [[390,844],[360,640],[844,390],[667,375]]) test('bags and inventory leave the character and the controls free at ' + width + 'x' + height, async ({page}) => {
    test.setTimeout(90_000);
    await page.setViewportSize({width,height});
    await page.addInitScript(saveHotkeys,{words:['say:Bag|fixture container',...Array(23).fill('')]});
    for (const [file,body] of Object.entries(mockAssets)) await page.route('**/assets/760/' + file, r => r.fulfill({body}));
    await page.goto('/play.html?tv=0&autologin=0&telemetry=0&proxy=ws://127.0.0.1:18090');
    await page.getByLabel('Account number',{exact:true}).fill('1');
    await page.getByLabel('Password',{exact:true}).fill('mock');
    await page.getByRole('button',{name:'Log in'}).tap();
    await page.getByRole('button',{name:/Trinity/}).tap();
    await page.waitForFunction(() => window.jameraWorld?.tileRevision && window.jameraPixi?.stage.children.length);
    await page.locator('.touch-hotkeys').getByRole('button',{name:/Bag/}).tap();
    await openMenu(page);
    await page.locator('.game-menu-pane').getByRole('button',{name:'Inventory',exact:true}).tap();
    await expect(page.locator('.inventory-pane')).toBeVisible();
    await expect(page.locator('.container-pane .window')).toHaveCount(1);
    // An open chat moves the world up and leaves more room.
    if (await page.evaluate(() => document.documentElement.classList.contains('phone-chat'))) await page.locator('.chat-open-btn').tap();
    await expect(page.locator('html')).not.toHaveClass(/phone-chat/);
    // Two full backpacks, as the page would draw them.
    await page.evaluate(() => {
      const pane = document.querySelector('.container-pane'), bag = pane.querySelector('.window'), grid = bag.querySelector('.grid');
      while (grid.children.length < 20) grid.append(grid.lastElementChild.cloneNode(true));
      const other = pane.insertBefore(bag.cloneNode(true),bag);
      other.dataset.containerId = '9';
      window.dispatchEvent(new Event('jamera:viewport'));
    });
    const found = await page.evaluate(() => {
      const root = document.documentElement.style, [x,y,tile] = ['--player-x','--player-y','--world-tile'].map(name => parseFloat(root.getPropertyValue(name)));
      const boxes = selector => [...document.querySelectorAll(selector)].map(el => el.getBoundingClientRect()).filter(box => box.width);
      const parts = [['the character',{left:x - tile / 2,right:x + tile / 2,top:y - tile / 2,bottom:y + tile / 2}],
        ...['.joystick','.game-menu-btn','.chat-open-btn','.menu-quick-btn','.touch-attack'].flatMap(name => boxes(name).map(box => [name,box]))];
      const windows = [...boxes('.container-pane'),...boxes('.inventory-pane')];
      parts.push(['the inventory',windows[1]]);
      const over = windows.flatMap((a,i) => parts.filter(([,b]) => b !== a && a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1).map(([name]) => i + ' ' + name));
      return {over, parts:parts.length, inView:windows.every(b => b.left >= 0 && b.top >= 0 && b.right <= innerWidth && b.bottom <= innerHeight),
        rows:[...document.querySelectorAll('.container-pane .grid')].map(grid => grid.clientHeight && Math.floor((grid.clientHeight + 4) / (grid.firstElementChild.offsetHeight + 3)))};
    });
    expect(found).toMatchObject({over:[],parts:7,inView:true});
    // Two rows of each, or all the room for the one opened last.
    expect(found.rows[1]).toBeGreaterThanOrEqual(2);
    if (width === 360) expect(found.rows[0]).toBe(0); else expect(found.rows[0]).toBeGreaterThanOrEqual(2);
    // A window stays where it is.
    const title = page.locator('.container-pane .window.front .head'), at = await title.boundingBox();
    await page.mouse.move(at.x + 20,at.y + 16);
    await page.mouse.down();
    await page.mouse.move(at.x + 90,at.y - 60,{steps:4});
    await page.mouse.up();
    expect(await title.boundingBox()).toEqual(at);
  });
});
