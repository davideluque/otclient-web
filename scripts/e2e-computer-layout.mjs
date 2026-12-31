/* global window, document, getComputedStyle, innerWidth, innerHeight */
// #1338: on a computer everything has its own place, and nothing covers the world.
import { expect, test } from '@playwright/test';
import { mockAssets } from './mock-assets.mjs';
import { openMenu } from './controller-flow.mjs';
import { waitForBounces } from './lib/pressBounce.mjs';

async function enter(page, chat = '.quick-chat.strip') {
  await page.getByLabel('Account number', { exact: true }).fill('1');
  await page.getByLabel('Password', { exact: true }).fill('mock');
  await page.getByRole('button', { name: 'Log in' }).click();
  await page.getByRole('button', { name: /Trinity/ }).click();
  await page.waitForFunction(() => window.jameraWorld?.tileRevision && window.jameraPixi?.stage.children.length);
  await expect(page.locator(chat)).toBeVisible();
}
async function start(page, width, height) {
  await page.setViewportSize({ width, height });
  for (const [file, body] of Object.entries(mockAssets)) await page.route('**/assets/760/' + file, route => route.fulfill({ body }));
  await page.goto('/play.html?tv=0&autologin=0&telemetry=0&proxy=ws://127.0.0.1:18090');
  await enter(page);
}
const say = (page, text) => page.evaluate(text => window.jameraClient.send(window.jameraClient.getProtocol().chat.buildSay(text)), text);
async function menu(page, ...names) {
  await openMenu(page);
  for (const name of names) await page.locator('.game-menu-pane').getByRole('button', { name, exact: true }).click();
}

/** The parts of the screen that lie on each other or outside the window. */
const wrong = page => page.evaluate(() => {
  const parts = ['body > canvas', '.action-bar', '.quick-chat.strip', '.side-left:not(.side-inside)', '.side-right'].flatMap(selector =>
    [...document.querySelectorAll(selector)].filter(el => el.checkVisibility()).map(el => [selector, el.getBoundingClientRect()]));
  const out = parts.filter(([, b]) => b.left < 0 || b.top < 0 || b.right > innerWidth + 1 || b.bottom > innerHeight + 1).map(([name]) => name + ' outside');
  for (const [i, [name, a]] of parts.entries()) for (const [other, b] of parts.slice(i + 1)) {
    if (a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1) out.push(name + ' on ' + other);
  }
  return [...out, ...parts.length < 4 ? ['only ' + parts.map(([name]) => name)] : []];
});

for (const [width, height] of [[1280, 720], [1440, 900], [1920, 1080], [1100, 700]]) test('everything has its own place at ' + width + 'x' + height, async ({ page }, info) => {
  test.setTimeout(150_000);
  let step = 0;
  const shot = async name => {
    await waitForBounces(page);
    await page.screenshot({ path: info.outputPath('final', String(++step).padStart(2, '0') + '-' + name + '.png') });
  };
  await start(page, width, height);
  const two = width > 1200, bags = page.locator(two ? '.side-left' : '.side-right');
  await expect(page.locator('.side-left:not(.side-inside)')).toHaveCount(two ? 1 : 0);
  // The first time these are open.
  for (const name of ['.game-menu-btn', '.minimap', '.hud', '.inventory-pane', '.battle-list']) await expect(page.locator('.side-right ' + name), name).toBeVisible();
  await expect(page.locator('.touch-hotkeys ul.on')).toBeHidden();
  await expect(page.locator('.action-bar')).toBeVisible();
  expect(await wrong(page)).toEqual([]);
  // Frame rate and ping are text in the world's corner, and a click there is a click on the world.
  expect(await page.locator('.game-metrics').evaluate(el => {
    const box = el.getBoundingClientRect(), world = document.querySelector('body > canvas').getBoundingClientRect();
    return [box.top >= world.top, box.right <= world.right, world.right - box.right < 20, document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2).tagName];
  })).toEqual([true, true, true, 'CANVAS']);
  await shot('rest');

  for (const [name, selector, show, hide] of [
    ['shop', '.shop-pane', () => say(page, 'fixture shop'), pane => pane.getByRole('button', { name: /close/i }).click()],
    ['trade', '.trade-pane', () => say(page, 'fixture trade'), pane => pane.getByRole('button', { name: 'Cancel' }).click()],
    ['skills', '.skill-pane', () => menu(page, 'Character', 'Skills'), pane => pane.getByRole('button', { name: /close/i }).click()],
    ['bag', '.container-pane .window', () => say(page, 'fixture container')],
  ]) {
    await show();
    const pane = bags.locator(selector).first();
    await expect(pane, name).toBeVisible();
    await pane.scrollIntoViewIfNeeded();
    // Nothing sticks out of the column.
    expect(await pane.evaluate(el => {
      const column = el.closest('.side').getBoundingClientRect();
      return [el, ...el.querySelectorAll('button,canvas,h2,h3,.name')].filter(part => part.checkVisibility()).map(part => part.getBoundingClientRect())
        .filter(box => box.left < column.left || box.right > column.right).length;
    }), name).toBe(0);
    expect(await wrong(page), name).toEqual([]);
    await shot(name);
    if (hide) { await hide(pane); await expect(page.locator(selector), name).toHaveCount(0).catch(() => expect(page.locator(selector).first(), name).toBeHidden()); }
  }

  // A click on the title folds a bag and opens it again.
  const bag = bags.locator('.container-pane .window').first(), grid = bag.locator('.grid');
  await bag.locator('.name').click();
  await expect(grid).toBeHidden();
  await shot('folded');
  await bag.locator('.name').click();
  await expect(grid).toBeVisible();

  // Escape closes a letter over the world, and no window in a column.
  await say(page, 'fixture letter');
  const letter = page.locator('.text-window .card');
  await expect(letter).toBeVisible();
  await shot('letter');
  await page.keyboard.press('Escape');
  await expect(letter).toBeHidden();
  await page.keyboard.press('Escape');
  await expect(bag).toBeVisible();
  await expect(page.locator('.inventory-pane')).toBeVisible();
  await bag.getByRole('button', { name: /close/i }).click();
  await expect(bag).toBeHidden();

  // Folding the chat gives its room to the world and moves neither column.
  const box = selector => page.locator(selector).first().boundingBox();
  const right = await box('.side-right'), world = await box('body > canvas');
  await page.locator('.quick-chat-close').click();
  await expect.poll(async () => (await box('body > canvas')).height).not.toBe(world.height);
  expect(await box('.side-right')).toEqual(right);
  expect(await wrong(page)).toEqual([]);
  await shot('chat-folded');
});

test('the columns come and go with the window, the controller and the setting', async ({ page }) => {
  test.setTimeout(120_000);
  await start(page, 1440, 900);
  const side = page.locator('.side');
  await expect(side).toHaveCount(2);
  await page.setViewportSize({ width: 1000, height: 640 });
  await expect(page.locator('.side:not(.side-inside)')).toHaveCount(1);
  expect(await wrong(page)).toEqual([]);
  await page.setViewportSize({ width: 1920, height: 1080 });
  await expect(page.locator('.side-inside')).toHaveCount(0);
  await expect(side).toHaveCount(2);

  await menu(page, 'Settings');
  await page.getByRole('tab', { name: 'Display', exact: true }).click();
  await expect(page.locator('.settings-panel').getByRole('button', { name: /Put all windows back/ })).toHaveCount(0);
  await page.evaluate(() => localStorage.setItem('otclient.settings.device.fillWorld', 'true'));
  await page.reload();
  await enter(page, '.chat-open-btn');
  await expect(side).toHaveCount(0);
  for (const name of ['.game-menu-btn', '.minimap', '.hud']) await expect(page.locator(name)).toBeVisible();
  expect(await page.evaluate(() => getComputedStyle(document.querySelector('body > canvas')).width)).toBe('1920px');
});
