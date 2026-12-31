/* global document, window, getComputedStyle, Buffer */
import { expect, test } from '@playwright/test';
import { saveHotkeys } from './controller-flow.mjs';
import { differentPixels, hideMetricValues, stillPicture } from './lib/pictures.mjs';
import { waitForBounces } from './lib/pressBounce.mjs';
import { mockAssets } from './mock-assets.mjs';

test.describe.configure({mode:'serial'});

async function enter(page) {
  await page.getByLabel('Account number',{exact:true}).fill('1');
  await page.getByLabel('Password',{exact:true}).fill('mock');
  await page.getByRole('button',{name:'Log in'}).click();
  await page.locator('.characters button').first().click();
  await page.waitForFunction(() => window.jameraWorld?.tileRevision && window.jameraPixi?.stage.children.length);
  await expect(page.locator('.login-backdrop,.game-message-overlay .message,.gp-popup')).toHaveCount(0, {timeout:15000});
  await page.addStyleTag({content:hideMetricValues});
  await page.evaluate(() => document.fonts.ready);
  await page.waitForFunction(() => !document.querySelector('.hud').getAnimations({subtree:true}).length);
  await page.mouse.move(1,1);
}

async function fits(editor) {
  expect(await editor.evaluate(el => {
    const problems = [], boxes = [], panel = el.getBoundingClientRect();
    if (panel.top < 0 || panel.left < 0 || panel.right > window.innerWidth || panel.bottom > window.innerHeight
      || el.scrollHeight > el.clientHeight + 1 || el.scrollWidth > el.clientWidth + 1 || el.scrollTop) problems.push('panel');
    const list = el.querySelector('.pad-choices').getBoundingClientRect();
    if (list.height < 40) problems.push('list');
    for (const part of el.querySelectorAll('button,input,.gp-title,.key-line span,.key-bar > div,.key-foot span,.key-note,.key-board b,.key-board small')) {
      if (!part.getClientRects().length || getComputedStyle(part).visibility === 'hidden') continue;
      const name = part.getAttribute('aria-label') || part.textContent;
      const box = part.getBoundingClientRect();
      if (part.scrollWidth > part.clientWidth + 1 || part.scrollHeight > part.clientHeight + 1) problems.push('cut ' + name);
      if (part.matches('.key-board b,.key-board small')) {
        const key = part.parentElement.getBoundingClientRect();
        if (box.left < key.left || box.right > key.right || box.bottom > key.bottom) problems.push('outside key ' + name);
        if (window.innerHeight >= 720 && parseFloat(getComputedStyle(part).fontSize) < (part.matches('b') ? 16 : 12)) problems.push('small ' + name);
        continue;
      }
      const top = part.closest('.gp-list') ? Math.max(box.top,list.top) : box.top;
      const bottom = part.closest('.gp-list') ? Math.min(box.bottom,list.bottom) : box.bottom;
      if (bottom <= top) continue;
      if (top < panel.top || bottom > panel.bottom || box.left < panel.left || box.right > panel.right) problems.push('outside ' + name);
      for (const other of boxes) {
        if (top < other.bottom - .5 && bottom > other.top + .5 && box.left < other.right - .5 && box.right > other.left + .5)
          problems.push(name + ' over ' + other.name);
      }
      boxes.push({name, top, bottom, left:box.left, right:box.right});
    }
    return problems;
  })).toEqual([]);
  await expect(editor.locator('.key-board button[aria-pressed=true]')).toHaveCount(1);
  await expect(editor.locator('.key-board [tabindex="0"]')).toHaveCount(1);
}

for (const [width,height] of [[1280,720],[1440,900]]) test('keyboard hotkeys at ' + width + 'x' + height, async ({page}) => {
  test.setTimeout(180_000);
  await page.setViewportSize({width,height});
  await page.addInitScript(saveHotkeys, {words:['exura','','','utevo lux','','',...Array(18).fill('')]});
  for (const [file,body] of Object.entries(mockAssets)) await page.route('**/assets/*/' + file,r => r.fulfill({body}));
  const casts = [], moves = [];
  page.on('websocket', socket => socket.on('framesent', ({payload}) => {
    if (!Buffer.isBuffer(payload)) return;
    if (payload[2] === 0x96) casts.push(payload.subarray(6).toString());
    if (payload[2] >= 0x64 && payload[2] <= 0x72) moves.push(payload[2]);
  }));
  await page.goto('/play.html?tv=0&gamepad=0&autologin=0&telemetry=0');
  await enter(page);
  const editor = page.getByRole('dialog',{name:'Hotkeys',exact:true});
  const board = editor.locator('.key-board'), key = name => board.getByRole('button',{name,exact:true});
  const tab = name => editor.getByRole('tab',{name,exact:true});
  const button = name => editor.getByRole('button',{name,exact:true});
  const tick = editor.getByRole('checkbox',{name:'Repeat while held'});
  let step = 0;
  async function shot(name, held = false) {
    if (!held) await waitForBounces(page);
    const file = 'keys-' + width + 'x' + height + '-' + String(++step).padStart(2,'0') + '-' + name;
    const picture = await page.screenshot({path:'test-results/final/' + file + '.png'});
    if (await board.isVisible()) await fits(editor);
    return picture;
  }
  async function open(round) {
    await page.locator('.game-menu-btn').click();
    await shot('menu-' + round);
    const hotkeys = page.locator('.game-menu-pane').getByRole('button',{name:'Hotkeys',exact:true});
    await hotkeys.hover();
    await page.mouse.down();
    await shot('pressed-' + round,true);
    await page.mouse.up();
    await expect(editor).toBeVisible();
    await shot('open-' + round);
  }
  async function spell(words) {
    await editor.locator('[data-words="' + words + '"]').click();
    await expect(editor.locator('.pad-choice[data-current]')).toHaveAttribute('data-words',words);
    await shot(words.replaceAll(' ','-'));
  }
  async function closed(before, name) {
    await expect(editor).toHaveCount(0);
    await page.mouse.move(1,1);
    await expect(page.locator('.touch-hotkeys.typing,.touch-hotkeys [data-pressed=true]')).toHaveCount(0);
    await waitForBounces(page);
    await expect.poll(async () => differentPixels(page,before,await page.screenshot()), {timeout:10000}).toBeLessThan(20);
    await shot(name);
  }
  await stillPicture(page);
  const before = await shot('rest');
  await open(1);
  await expect(tab('Keyboard')).toHaveAttribute('aria-selected','true');
  await page.keyboard.press('Shift+Tab');
  await expect(tab('Alt + key')).toBeFocused();
  await shot('before-board');
  await page.keyboard.press('Tab');
  await expect(key('F: Empty')).toBeFocused();
  await shot('tab-to-board');
  await page.keyboard.press('ArrowRight');
  await expect(key('G: Empty')).toBeFocused();
  await shot('arrow');
  await page.keyboard.press('Enter');
  await expect(key('G: Empty')).toHaveAttribute('aria-pressed','true');
  await shot('enter');
  await key('F: Empty').hover();
  await page.mouse.down();
  await shot('f-down',true);
  await page.mouse.up();
  await expect(key('F: Empty')).toHaveAttribute('aria-pressed','true');
  await shot('f-click');
  await page.keyboard.press('Space');
  await expect(key('Space: Attack')).toHaveAttribute('aria-pressed','true');
  await shot('space');
  await page.keyboard.press('f');
  await expect(key('F: Empty')).toHaveAttribute('aria-pressed','true');
  await shot('f-press');
  await tab('Healing').click();
  await shot('healing');
  await editor.locator('[data-words="exura sio"]').click();
  const ask = page.getByRole('button',{name:'Ask me each time'});
  await expect(ask).toBeVisible();
  await ask.hover(); // The name picker must stand in front of the keyboard.
  await shot('name');
  await page.keyboard.press('Escape');
  await expect(ask).toHaveCount(0);
  await shot('name-closed');
  await spell('exura');
  await tick.click();
  await expect(key('F: Light Healing, repeats')).toBeVisible();
  await shot('repeat');
  await page.keyboard.press('Shift+f');
  await expect(tab('Shift + key')).toHaveAttribute('aria-selected','true');
  await expect(tick).not.toBeChecked();
  await shot('shift-f');
  await spell('exura gran');
  await page.keyboard.press('Control+s');
  await expect(tab('Ctrl + key')).toHaveAttribute('aria-selected','true');
  await expect(key('Ctrl + S: Empty')).toHaveAttribute('aria-pressed','true');
  await expect(key('Ctrl + T: belongs to the browser')).toBeDisabled();
  await expect(editor.locator('.key-note')).toHaveText('Faint keys belong to the browser or the system.');
  await shot('ctrl-s');
  await spell('exana pox');
  await tab('Alt + key').click();
  await shot('alt');
  await page.keyboard.press('w');
  await expect(editor.getByRole('status')).toHaveText('W walks. Choose another key.');
  await shot('walk');
  await page.keyboard.press('r');
  await shot('r');
  await spell('exura vita');
  await expect(editor.getByRole('status')).toHaveText('Next set has no key now. You find it under Actions.');
  await page.keyboard.press('n');
  await shot('n');
  await tab('Actions').click();
  await shot('actions');
  await button('Next set').click();
  await expect(key('N: Next set')).toBeVisible();
  await shot('next-set');
  expect(moves).toEqual([]);
  expect(casts).toEqual([]);
  await page.keyboard.press('Escape');
  await closed(before,'closed');
  await open(2);
  await expect(key('F: Light Healing, repeats')).toBeVisible();
  await tab('Ring').click();
  await expect(editor.locator('.pad-spot')).toHaveCount(6);
  await shot('ring');
  await button('Close').click();
  await closed(before,'ring-closed');
  await open(3);
  await expect(tab('Ring')).toHaveAttribute('aria-selected','true');
  await tab('Keyboard').click();
  await shot('keyboard-again');
  await button('Close').click();
  await closed(before,'closed-again');
  await page.evaluate(() => {
    window.addEventListener('keydown', e => { if (e.ctrlKey && e.code === 'KeyS') window.saveBlocked = e.defaultPrevented; });
  });
  for (const [press,words] of [['f','exura'],['Shift+f','exura gran'],['Control+s','exana pox']]) {
    const count = casts.length;
    await page.keyboard.press(press);
    await expect.poll(() => casts.slice(count)).toEqual([words]);
    await shot('cast-' + press);
  }
  expect(await page.evaluate(() => window.saveBlocked)).toBe(true);
  expect(moves).toEqual([]);
  page.once('dialog', dialog => dialog.accept());
  await page.reload();
  await enter(page);
  await shot('reload');
  await open(4);
  await expect(key('F: Light Healing, repeats')).toBeVisible();
  await expect(key('N: Next set')).toBeVisible();
  await expect(key('R: Ultimate Healing')).toBeVisible();
  await tab('Shift + key').click();
  await expect(key('Shift + F: Intense Healing')).toBeVisible();
  await shot('saved-shift');
  await tab('Ctrl + key').click();
  await expect(key('Ctrl + S: Antidote')).toBeVisible();
  await shot('saved-ctrl');
  await page.setViewportSize({width,height:560});
  await shot('low');
  await page.setViewportSize({width,height});
  await tab('Key alone').click();
  await shot('saved-alone');
  await button('Keys as at the start').click();
  await expect(key('N: Next set')).toBeVisible();
  await shot('confirm');
  await button('Reset keys for good').click();
  await expect(key('R: Next set')).toBeVisible();
  await expect(key('F: Empty')).toBeVisible();
  await expect(key('N: Empty')).toBeVisible();
  await expect(key('1: Light Healing')).toBeVisible();
  await shot('reset');
  await button('Close').click();
  await expect(editor).toHaveCount(0);
  await shot('done');
});
