import {expect, test} from '@playwright/test';
import {mockAssets} from './mock-assets.mjs';
import {fakeController, select, tap, tapStick} from './controller-flow.mjs';

async function enterGame(page, tv) {
  if (tv) await page.addInitScript(fakeController);
  for (const [filename, body] of Object.entries(mockAssets)) {
    await page.route('**/assets/760/' + filename, route => route.fulfill({body}));
  }
  await page.goto('/play.html?tv='+(tv?'1':'0')+'&autologin=0&telemetry=0&proxy=ws://127.0.0.1:18090');
  if (tv) { await expect.poll(() => page.evaluate(() => window.padPolls)).toBeGreaterThan(0); await tap(page,9); }
  await page.getByLabel('Account number',{exact:true}).fill('1');
  await page.getByLabel('Password',{exact:true}).fill('mock');
  await page.getByRole('button',{name:'Log in'}).click();
  await page.getByRole('button',{name:/Trinity/}).click();
  await expect(page.locator('.game-menu-btn')).toBeAttached(); // A pad hides it: Options opens the menu.
}
const character = ['Look at yourself','Outfit','Skills',/^Full attack/,/^Balanced/,/^Full defense/];
const withPad = ['Inventory','Map','Character','Letters','Battle','Close containers','Chat','VIP','Hotkeys','Settings','Changelog','Log out'];
const withoutPad = ['Inventory','Map','Character','Letters','Battle','Chat','VIP','Hotkeys','Settings','Full screen','Changelog','Log out'];

async function checkVersion(menu, entries) {
  const line = menu.locator('.game-menu-version');
  await expect(menu.locator('.game-menu-list > :visible')).toHaveText([...entries,'Development version']);
  await expect(line).toBeInViewport({ratio:1});
  expect(await line.evaluate(el => el.tabIndex)).toBe(-1);
}

/** What is wider than its place, or lies over something else, in the Character view. */
const cut = menu => menu.evaluate(pane => {
  const parts = [...pane.querySelectorAll('.part')].map(el => el.getBoundingClientRect());
  return [
    ...[...pane.querySelectorAll('.part, .part *:not(svg *)')].filter(el => el.clientWidth && el.scrollWidth > el.clientWidth + 1).map(el => el.className + ' ' + el.textContent),
    ...parts[0].right > parts[1].left && parts[0].bottom > parts[1].top + 1 ? ['parts overlap'] : [],
  ];
});

for (const [width, height] of [[1280,720], [1920,1080]]) {
  test('every entry fits on one TV screen and answers the controller at ' + width, async ({page}, info) => {
    test.setTimeout(180_000);
    await page.setViewportSize({width,height});
    // The installed TV app carries the stamp of its build.
    await page.addInitScript(() => document.addEventListener('DOMContentLoaded', () => {
      const meta = document.head.appendChild(document.createElement('meta'));
      meta.name = 'tv-build';
      meta.content = '0123456789ab · 2026-12-23T12:34:56.789Z';
    }));
    await enterGame(page,true);
    await expect(page.locator('.controller-hud')).toBeVisible();
    const menu = page.locator('.game-menu-pane'), focused = menu.locator('button:focus');
    await tap(page,9);
    await expect(menu).toBeVisible();
    await expect(menu.locator('button:visible')).toHaveText(withPad);
    await expect(menu).not.toContainText('01234567'); // The TV diagnostics stamp is separate.
    await checkVersion(menu,withPad);
    await expect(focused).toHaveText('Inventory');
    await expect(menu.locator('.gp-hints')).toHaveText('○Back✕Select');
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
    await page.screenshot({path:info.outputPath('menu-size-'+width+'.png')});
    await tap(page,1);
    await expect(menu).toBeHidden();
    await tap(page,9);
    for (const name of withPad.slice(1)) { await tapStick(page,13); await expect(focused).toHaveText(name); }
    await tapStick(page,13);
    await expect(focused).toHaveText('Log out');
    await tap(page,1);
    // Options and then Cross opens the inventory: it is selected when the menu opens (#1004).
    await tap(page,9); await tap(page,0);
    await expect(page.locator('.inventory-screen')).toBeVisible();
    await expect(menu).toBeHidden();
    await tap(page,1);
    await expect(page.locator('.inventory-screen')).toHaveCount(0);
    // Character has its own entries. Circle comes back to it, Options closes everything.
    await tap(page,9);
    await select(page,'.game-menu-pane.open','Character');
    await expect(menu.locator('button:visible')).toHaveText(character);
    await expect(menu.locator('.gp-title')).toHaveText('Character');
    await expect(menu.locator('.game-menu-version')).toHaveCount(0);
    await expect(focused).toHaveText('Look at yourself');
    await expect(menu.locator('.character-card')).toContainText('Trinity');
    expect(await cut(menu)).toEqual([]);
    // How you fight: a press chooses, and the view stays open.
    const styles = menu.getByRole('radiogroup',{name:'How you fight'});
    await expect(styles.getByRole('radio',{checked:true})).toHaveAccessibleName('Balanced');
    // It stands beside the entries: right goes there, left comes back.
    await tapStick(page,15);
    await expect(focused).toHaveAttribute('role','radio');
    await tapStick(page,14);
    await expect(focused).not.toHaveAttribute('role','radio');
    await tapStick(page,15);
    for (let i = 0; i < 3; i++) await tapStick(page,13);
    await expect(focused).toHaveAccessibleName('Full defense');
    await tap(page,0);
    await expect(styles.getByRole('radio',{checked:true})).toHaveAccessibleName('Full defense');
    await expect(focused).toHaveAccessibleName('Full defense');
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
    await expect(menu.locator('button:visible')).toHaveText(width === 1280 ? withoutPad : ['Backpack',...withoutPad]);
    await expect(menu.locator('.gp-hints')).toBeHidden();
    await expect(menu.locator('button:focus')).toHaveCount(0);
    expect(await menu.evaluate((pane, low) => [...pane.querySelectorAll('button')].filter(b => !b.hidden && b.offsetHeight < low).length, width === 1280 ? 34 : 44)).toBe(0); // A finger needs more than a mouse.
    await page.screenshot({path:info.outputPath('menu-'+width+'x'+height+'.png')});
    // A low screen scrolls, with a fade and no scrollbar.
    if (height < 500) await expect(menu.locator('.gp-list')).toHaveClass(/more-below/);
    expect(await menu.locator('.gp-list').evaluate(el => el.offsetWidth - el.clientWidth)).toBe(0);
    await page.mouse.click(20,height/2);
    await expect(menu).toBeHidden();
    await page.locator('.game-menu-btn').click();
    // Character's own entries, and back with a real click: nothing may lie over the button.
    await menu.getByRole('button',{name:'Character'}).click();
    await expect(menu.locator('.game-menu-list button:visible')).toHaveText(character);
    expect(await cut(menu)).toEqual([]);
    await menu.getByRole('radio',{name:'Full attack'}).click();
    await expect(menu.getByRole('radio',{checked:true})).toHaveAccessibleName('Full attack');
    await page.screenshot({path:info.outputPath('menu-character-'+width+'x'+height+'.png')});
    await menu.getByRole('button',{name:'Back to the menu'}).click();
    await expect(menu.locator('.gp-title')).toHaveText('Menu');
    await menu.getByRole('button',{name:'Hotkeys'}).click();
    if (width === 1280) await page.getByRole('tab',{name:'Ring',exact:true}).click();
    await expect(page.locator('.pad-hotkeys.no-pad .pad-spot')).toHaveCount(6);
  });
}

for (const [width,height] of [[390,844],[320,568],[480,320],[1440,900]]) test.describe(width+'x'+height, () => {
  const touch = width < 900, press = touch ? 'tap' : 'click';
  test.use({viewport:{width,height}, hasTouch:touch, isMobile:touch});
  test('the version follows every reachable menu entry with a ' + (touch ? 'finger' : 'mouse'), async ({page},info) => {
    await enterGame(page,false);
    await page.locator('.game-menu-btn')[press]();
    const menu = page.locator('.game-menu-pane.open'), entries = touch ? ['Backpack',...withoutPad] : withoutPad;
    await expect(menu.locator('button:visible')).toHaveText(entries);
    for (const name of entries) {
      const button = menu.getByRole('button',{name,exact:true});
      await button[press]({trial:true});
      expect((await button.boundingBox()).height).toBeGreaterThanOrEqual(touch ? 44 : 34);
    }
    await menu.locator('.game-menu-version').scrollIntoViewIfNeeded();
    await checkVersion(menu,entries);
    await expect(menu.locator('.gp-list')).not.toHaveClass(/more-below/);
    await page.screenshot({path:info.outputPath('version-'+width+'x'+height+'.png')});
    await menu.getByRole('button',{name:'Settings'})[press]();
    await page.getByRole('tab',{name:'Advanced'})[press]();
    await expect(page.locator('.settings-fact:visible')).toHaveText('Development version');
  });
});

