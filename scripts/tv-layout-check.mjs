import { expect } from '@playwright/test';
import { fakeController, tap } from './controller-flow.mjs';
import { mockAssets } from './mock-assets.mjs';

export async function checkLayout(page, info, width, height) {
  await page.setViewportSize({width,height});
  await page.addInitScript(fakeController);
  for (const [name,body] of Object.entries(mockAssets)) {
    await page.route('**/assets/760/' + name, r => r.fulfill({contentType:'application/octet-stream',body}));
  }
  const shot = async name => page.screenshot({path:info.outputPath(name + '.png')});
  const safe = async locator => {
    await expect(locator).toBeVisible();
    const r = await locator.boundingBox();
    expect(r.x).toBeGreaterThanOrEqual(width * .05 - 1);
    expect(r.y).toBeGreaterThanOrEqual(height * .05 - 1);
    expect(r.x+r.width).toBeLessThanOrEqual(width * .95 + 1);
    expect(r.y+r.height).toBeLessThanOrEqual(height * .95 + 1);
  };
  const menu = async name => {
    await page.locator('.game-menu-btn').click();
    await page.locator('.game-menu-pane').getByRole('button',{name,exact:true}).click();
  };
  await page.goto('/jamera.html?tv=1&metrics=1&autologin=0&proxy=ws://127.0.0.1:18090');
  await safe(page.locator('.tv-button-guide'));
  await shot('login');
  await tap(page,9);
  await page.getByLabel('Account number').focus();
  await tap(page,0);
  await safe(page.getByRole('dialog'));
  await shot('text-entry');
  await page.getByRole('button',{name:'Cancel',exact:true}).click();
  await page.getByLabel('Account number').fill('1');
  await page.getByLabel('Password',{exact:true}).fill('1');
  await page.getByRole('button',{name:'Log in'}).click();
  await safe(page.getByRole('button',{name:/Trinity/}));
  await shot('characters');
  await page.getByRole('button',{name:/Trinity/}).click();
  await safe(page.locator('.controller-hud'));
  await expect(page.locator('.tv-button-guide')).toBeHidden();
  const map = await page.locator('.minimap').boundingBox();
  const chat = await page.locator('.chat-glance-stack').boundingBox();
  expect(map.x + map.width).toBeLessThanOrEqual(chat.x);
  await shot('world');
  await page.locator('.game-menu-btn').click();
  await shot('menu');
  await page.locator('.game-menu-pane').getByText('Settings',{exact:true}).click();
  await safe(page.locator('.settings-card'));
  await expect(page.locator('.game-metrics')).toBeHidden();
  await expect(page.getByText('Tap to walk',{exact:true})).toHaveCount(0);
  const slider = page.getByRole('slider',{name:'TV text size'});
  await slider.focus();
  await safe(slider);
  await page.keyboard.press('ArrowDown');
  await safe(page.locator(':focus'));
  await shot('settings');
  await page.keyboard.press('Escape');
  for (const [label,selector,passive] of [
    ['Skills','.skill-pane',true],['Inventory','.inventory-pane',true],['Battle','.battle-list',true],
    ['Chat','.full-chat'],['VIP','.vip-list'],['Changelog','.changelog-card'],['Hotkeys','.spell-customizer'],
    ['Controller spells','[data-pad-dialog]'],['Calibrate controller','[data-pad-dialog]'],['Controller input tester','[data-pad-dialog]'],
  ]) {
    await menu(label);
    await expect(page.locator(selector)).toBeVisible();
    await shot(label);
    if (label === 'Controller spells') {
      await page.locator(selector + ' button').first().click();
      await shot('picker');
      await page.keyboard.press('Escape');
    }
    if (passive) await menu(label);
    else await page.keyboard.press('Escape');
  }
  await page.evaluate(() => { window.testPad.connected = false; });
  await safe(page.getByRole('dialog'));
  await shot('disconnect');
  await page.keyboard.press('Escape');
  await page.evaluate(() => window.dispatchEvent(new KeyboardEvent('keydown',{keyCode:404,bubbles:true})));
  await safe(page.getByRole('dialog'));
  await shot('remote-recovery');
  await page.keyboard.press('Escape');
  await page.reload();
  await page.waitForSelector('.tv-button-guide');
  await page.evaluate(() => { setTimeout(() => { throw Error('Layout check'); }); });
  await safe(page.locator('.tv-render-error'));
  await shot('error-banner');
}

