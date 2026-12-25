import {expect, test} from '@playwright/test';
import {mockAssets} from './mock-assets.mjs';
import {fakeController, select, tap, tapStick} from './controller-flow.mjs';

async function enterGame(page, tv) {
  if (tv) await page.addInitScript(fakeController);
  for (const [filename, body] of Object.entries(mockAssets)) {
    await page.route('**/assets/760/' + filename, route => route.fulfill({body}));
  }
  await page.goto('/jamera.html?tv='+(tv?'1':'0')+'&autologin=0&telemetry=0&proxy=ws://127.0.0.1:18090');
  if (tv) { await expect.poll(() => page.evaluate(() => window.padPolls)).toBeGreaterThan(0); await tap(page,9); }
  await page.getByLabel('Account number',{exact:true}).fill('1');
  await page.getByLabel('Password',{exact:true}).fill('mock');
  await page.getByRole('button',{name:'Log in'}).click();
  await page.getByRole('button',{name:/Trinity/}).click();
  await expect(page.locator('.game-menu-btn')).toBeAttached(); // A pad hides it: Options opens the menu.
}
const withPad = ['Character','Inventory','Map','Battle','Focus next pane','Close containers','Chat','VIP','Hotkeys','Settings','Changelog','Log out'];

for (const [width, height] of [[1280,720], [1920,1080]]) {
  test('every entry fits on one TV screen and answers the controller at ' + width, async ({page}, info) => {
    test.setTimeout(180_000);
    await page.setViewportSize({width,height});
    // The installed TV app names its build in the menu.
    await page.addInitScript(() => document.addEventListener('DOMContentLoaded', () => {
      const meta = document.head.appendChild(document.createElement('meta'));
      meta.name = 'tv-build';
      meta.content = '0123456789ab · 2026-12-23T12:34:56.789Z';
    }));
    await enterGame(page,true);
    await expect(page.locator('.controller-hud')).toBeVisible();
    const menu = page.locator('.game-menu-pane'), focused = menu.locator('button:focus');
    for (const size of ['3','1','2']) {
      await page.evaluate(value => { document.documentElement.dataset.tvTextSize = value; }, size);
      await tap(page,9);
      await expect(menu).toBeVisible();
      await expect(menu.locator('button:visible')).toHaveText(withPad);
      await expect(menu.locator('.tv-build-stamp')).toHaveText('Build 0123456789ab · 2026-12-23T12:34:56.789Z');
      await expect(focused).toHaveText('Character');
      await expect(menu.locator('.gp-hints')).toHaveText('✕Select○Back');
      await expect(page.locator('.tv-button-guide')).toBeHidden();
      const box = await menu.boundingBox();
      expect(box.y).toBeGreaterThanOrEqual(height*.05-1);
      expect(box.y+box.height).toBeLessThanOrEqual(height*.95+1);
      expect(box.x+box.width).toBeLessThanOrEqual(width*.95+1);
      expect(await menu.evaluate(pane => [...pane.querySelectorAll('*')].filter(el =>
        el.scrollWidth > el.clientWidth+1 && el.clientWidth || el.matches('.gp-list') && el.scrollHeight > el.clientHeight+1)
        .map(el => el.className + el.textContent))).toEqual([]);
      // Room for the letters in every row.
      expect(await menu.locator('button:visible').evaluateAll(rows => rows.every(row => row.clientHeight >= parseFloat(getComputedStyle(row).fontSize)*1.25))).toBe(true);
      await page.screenshot({path:info.outputPath('menu-size-'+size+'-'+width+'.png')});
      await tap(page,1);
      await expect(menu).toBeHidden();
    }
    await tap(page,9);
    for (const name of withPad.slice(1)) { await tapStick(page,13); await expect(focused).toHaveText(name); }
    await tap(page,1);
    // Character has its own entries. Circle comes back to it, Options closes everything.
    await tap(page,9);
    await select(page,'.game-menu-pane.open','Character');
    await expect(menu.locator('button:visible')).toHaveText(['Look at yourself','Outfit','Skills']);
    await expect(menu.locator('.gp-title')).toHaveText('Character');
    await expect(focused).toHaveText('Look at yourself');
    await page.screenshot({path:info.outputPath('menu-character-'+width+'.png')});
    await tap(page,1);
    await expect(focused).toHaveText('Character');
    await tap(page,0);
    await tap(page,9);
    await expect(menu).toBeHidden();
    await tap(page,9);
    await select(page,'.game-menu-pane.open','Changelog');
    await expect(page.locator('.changelog-pane')).toBeVisible();
    await tap(page,9);
    await expect(page.locator('.changelog-pane')).toBeHidden();
  });
}

for (const [width, height] of [[1280,800], [390,844], [844,390]]) {
  test('the menu works with a mouse or finger without a controller at ' + width, async ({page}, info) => {
    await page.setViewportSize({width,height});
    await enterGame(page,false);
    const menu = page.locator('.game-menu-pane');
    await page.locator('.game-menu-btn').click();
    await expect(menu.locator('button:visible')).toHaveText(
      ['Character','Inventory','Map','Battle','Chat','VIP','Touch spells','Settings','Full screen','Changelog','Log out']);
    await expect(menu.locator('.gp-hints')).toBeHidden();
    await expect(menu.locator('button:focus')).toHaveCount(0);
    expect(await menu.evaluate(pane => [...pane.querySelectorAll('button')].filter(b => !b.hidden && b.offsetHeight < 44).length)).toBe(0);
    await page.screenshot({path:info.outputPath('menu-'+width+'x'+height+'.png')});
    // A low screen scrolls, with a fade and no scrollbar.
    if (height < 500) await expect(menu.locator('.gp-list')).toHaveClass(/more-below/);
    expect(await menu.locator('.gp-list').evaluate(el => el.offsetWidth - el.clientWidth)).toBe(0);
    await page.mouse.click(20,height/2);
    await expect(menu).toBeHidden();
    await page.locator('.game-menu-btn').click();
    // Character's own entries, and back with a real click: nothing may lie over the button.
    await menu.getByRole('button',{name:'Character'}).click();
    await expect(menu.locator('.game-menu-list button:visible')).toHaveText(['Look at yourself','Outfit','Skills']);
    await page.screenshot({path:info.outputPath('menu-character-'+width+'x'+height+'.png')});
    await menu.getByRole('button',{name:'Back to the menu'}).click();
    await expect(menu.locator('.gp-title')).toHaveText('Menu');
    await menu.getByRole('button',{name:'Touch spells'}).click();
    await expect(page.locator('.spell-customizer')).toBeVisible();
  });
}

for (const [width, height] of [[390,844], [320,640], [844,390]]) {
  test('Big screen on a phone keeps rows for a finger at ' + width, async ({page}, info) => {
    await page.setViewportSize({width,height});
    await enterGame(page,false);
    await page.evaluate(() => document.documentElement.classList.add('tv-layout'));
    const menu = page.locator('.game-menu-pane');
    for (const size of ['1','2','3']) {
      await page.evaluate(value => { document.documentElement.dataset.tvTextSize = value; }, size);
      await page.locator('.game-menu-btn').click();
      const rows = await menu.locator('button:visible').evaluateAll(all => all.map(b => [b.offsetHeight, parseFloat(getComputedStyle(b).fontSize)]));
      expect(rows.length).toBeGreaterThan(9);
      for (const [tall, text] of rows) { expect(tall).toBeGreaterThanOrEqual(44); expect(text).toBeGreaterThanOrEqual(16); }
      await page.screenshot({path:info.outputPath('menu-big-screen-'+size+'-'+width+'x'+height+'.png')});
      await menu.getByRole('button',{name:'Character'}).click();
      await menu.getByRole('button',{name:'Skills'}).click();
      await expect(menu).toBeHidden();
    }
  });
}
