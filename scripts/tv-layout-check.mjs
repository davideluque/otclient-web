/* global window, document, localStorage, getComputedStyle, KeyboardEvent, setTimeout */
import { expect } from '@playwright/test';
import {fakeController, openMenu, tap, tapStick, openControls, openPhrases} from './controller-flow.mjs';
import { mockAssets } from './mock-assets.mjs';

/** What lies over the status area, or shows a panel behind it (#775). Dimming may only be under it. */
async function overStatus(page) {
  return page.evaluate(() => {
    const hud = document.querySelector('.hud');
    const parts = [...hud.querySelectorAll('.hud-level,.track,.num')];
    // The status area lets clicks through, so it has to join the hit test for a moment.
    for (const part of parts) part.style.pointerEvents = 'auto';
    const found = new Set();
    for (const part of parts) {
      const r = part.getBoundingClientRect();
      for (const x of [r.left+1, (r.left+r.right)/2, r.right-1]) for (const y of [r.top+1, r.bottom-1]) {
        const stack = document.elementsFromPoint(x,y);
        const own = stack.findIndex(el => hud.contains(el));
        stack.forEach((el,i) => {
          if (hud.contains(el) || el === document.body || el === document.documentElement || el.matches('canvas,#app')) return;
          // The shade around a dialog is hit as the dialog itself; what counts is its panel.
          const box = el.getBoundingClientRect();
          if (el.matches('dialog') && (x < box.left || x > box.right || y < box.top || y > box.bottom)) return;
          const colour = getComputedStyle(el).backgroundColor.match(/[\d.]+/g) ?? [];
          const alpha = colour.length === 4 ? Number(colour[3]) : 1;
          // An open dialog takes the status area out of the hit test (own is -1).
          if (i < own || alpha > .8) found.add((i < own ? 'over: ' : 'behind: ') + el.tagName.toLowerCase() + '.' + el.className);
        });
      }
    }
    for (const part of parts) part.style.pointerEvents = '';
    return [...found];
  });
}

export async function checkLayout(page, info, width, height) {
  await page.setViewportSize({width,height});
  await page.addInitScript(fakeController);
  for (const [name,body] of Object.entries(mockAssets)) {
    await page.route('**/assets/760/' + name, r => r.fulfill({contentType:'application/octet-stream',body}));
  }
  const shot = async name => {
    await page.screenshot({path:info.outputPath(name + '.png')});
    if (await page.locator('.hud').isVisible()) expect.soft(await overStatus(page), name + ' leaves level, life, mana and experience free').toEqual([]);
  };
  const safe = async locator => {
    await expect(locator).toBeVisible();
    const r = await locator.boundingBox();
    expect(r.x).toBeGreaterThanOrEqual(width * .05 - 1);
    expect(r.y).toBeGreaterThanOrEqual(height * .05 - 1);
    expect(r.x+r.width).toBeLessThanOrEqual(width * .95 + 1);
    expect(r.y+r.height).toBeLessThanOrEqual(height * .95 + 1);
  };
  async function clearsGuide(panel) {
    const guide = page.locator('.tv-button-guide');
    // The cached surface is updated on the next controller frame.
    await safe(guide);
    const card = await panel.boundingBox();
    const footer = await guide.boundingBox();
    expect(card.y + card.height).toBeLessThanOrEqual(footer.y);
  }
  const menu = async name => {
    await openMenu(page);
    if (['Skills','Outfit','Look at yourself'].includes(name)) await page.locator('.game-menu-pane').getByRole('button',{name:'Character'}).click();
    await page.locator('.game-menu-pane').getByRole('button',{name,exact:true}).click();
  };
  const apart = (a, b) => a.x + a.width <= b.x + 1 || b.x + b.width <= a.x + 1 || a.y + a.height <= b.y + 1 || b.y + b.height <= a.y + 1;
  const closeSettings = async () => { await tap(page,1); await expect(page.locator('.settings-pane')).toBeHidden(); };
  /** With a controller a choice shows only its current option: R2 steps to the next until it is `label`. */
  async function choose(group, label) {
    await group.locator('[aria-pressed=true]').focus();
    for (let i=0; i<4 && await group.locator('[aria-pressed=true]').textContent() !== label; i++) await tap(page,7);
    await expect(group.getByRole('button',{name:label})).toHaveAttribute('aria-pressed','true');
  }
  // HUD bars: size follows the HUD size setting; nothing overlaps; inside the safe area.
  async function hudBox(selector) { return page.locator(selector).boundingBox(); }
  async function measureHud(size) {
    await menu('Battle');
    await expect(page.locator('.battle-list')).toBeVisible();
    const hud = await hudBox('.hud'), bar = await hudBox('.hud .hp'), level = await hudBox('.hud-level');
    const num = await page.locator('.hud .hp .num').evaluate(n => parseFloat(getComputedStyle(n).fontSize));
    const map = await hudBox('.minimap'), battle = await hudBox('.battle-list');
    const unit = {1:1.125,2:1.5,3:2.1}[size] * width / 1280;
    // Minimum bar/number heights at the medium text size of each screen.
    expect(bar.height).toBeGreaterThanOrEqual(Math.round(12 * unit * 10) / 10 - 0.5);
    expect(bar.height).toBeGreaterThanOrEqual({1:13,2:17,3:24}[size]);
    expect(num).toBeGreaterThanOrEqual(9 * unit - 0.5);
    expect(level.height).toBeGreaterThanOrEqual(34 * unit - 1);
    expect(hud.x).toBeGreaterThanOrEqual(width * .05 - 1);
    expect(hud.y).toBeGreaterThanOrEqual(height * .05 - 1);
    expect(hud.x + hud.width).toBeLessThanOrEqual(width * .95 + 1);
    // The minimap stands at the right (#693), clear of the bars and their numbers.
    expect(apart(hud,map)).toBe(true);
    expect(map.x).toBeGreaterThan(width / 2);
    // The readout of ?metrics=1 has its own place.
    await expect(page.locator('.game-metrics')).toBeVisible(); // Hidden under the menu, and back a frame after it closes.
    const metrics = await hudBox('.game-metrics');
    for (const other of [hud,map,await hudBox('.controller-hud')]) expect(apart(metrics,other)).toBe(true);
    // The condition row sits under the bars when the server shows one.
    const status = await hudBox('.status-bar');
    if (status) {
      expect(hud.y + hud.height).toBeLessThanOrEqual(status.y + 1);
      expect(status.y + status.height).toBeLessThanOrEqual(battle.y + 1);
    }
    expect(hud.y + hud.height).toBeLessThanOrEqual(battle.y + 1);
    expect(apart(map,battle)).toBe(true);
    expect(battle.y + battle.height).toBeLessThanOrEqual(height * .95 + 1);
    await menu('Battle');
    return bar.height;
  }
  async function checkHudSizes() {
    await menu('Settings');
    await page.getByRole('tab',{name:'Display',exact:true}).click();
    const sizes = page.getByRole('group',{name:'Health and mana bars'});
    await expect(sizes.getByRole('button',{name:'Medium'})).toHaveAttribute('aria-pressed','true');
    await closeSettings();
    const heights = {};
    for (const [size,label] of [[2,'Medium'],[3,'Large'],[1,'Small']]) {
      await menu('Settings');
      await page.getByRole('tab',{name:'Display',exact:true}).click();
      await choose(sizes,label);
      await closeSettings();
      heights[size] = await measureHud(size);
    }
    expect(heights[1]).toBeLessThan(heights[2]);
    expect(heights[2]).toBeLessThan(heights[3]);
    expect(await page.evaluate(() => localStorage.getItem('jamera.tv.hudSize'))).toBe('1');
    await menu('Settings');
    await page.getByRole('tab',{name:'Display',exact:true}).click();
    await choose(sizes,'Medium');
    await closeSettings();
  }
  await page.goto('/jamera.html?tv=1&metrics=1&autologin=0&proxy=ws://127.0.0.1:18090');
  await safe(page.locator('.login-panel'));
  await shot('login');
  await expect.poll(() => page.evaluate(() => window.padPolls)).toBeGreaterThan(2);
  await tap(page,9);
  await expect(page.getByRole('button',{name:'Edit Account number'})).toBeFocused();
  await tap(page,0);
  await safe(page.getByRole('dialog'));
  await shot('text-entry');
  await page.getByRole('button',{name:'Cancel',exact:true}).click();
  await page.getByLabel('Account number',{exact:true}).fill('1');
  await page.getByLabel('Password',{exact:true}).fill('1');
  await page.getByRole('button',{name:'Log in'}).click();
  await safe(page.getByRole('button',{name:/Trinity/}));
  await shot('characters');
  await page.getByRole('button',{name:/Trinity/}).click();
  await safe(page.locator('.controller-hud'));
  await expect(page.locator('.tv-button-guide')).toBeHidden();
  const map = await page.locator('.minimap').boundingBox();
  for (const other of ['.hud','.chat-glance-stack','.controller-hud']) expect(apart(map, await page.locator(other).boundingBox())).toBe(true);
  await shot('world');
  await checkHudSizes();
  await menu('Outfit');
  const outfit = page.getByRole('dialog', { name: 'Change outfit' });
  await safe(outfit);
  await shot('outfit');
  expect.soft(await outfit.evaluate(el => el.scrollHeight - el.clientHeight), 'the outfit window shows everything at once').toBeLessThanOrEqual(1);
  await tap(page,13);
  await expect(outfit.getByRole('option',{selected:true})).toHaveText('Hunter');
  await tap(page,1);
  await expect(outfit).toHaveCount(0);
  await page.keyboard.press('F10');
  const help = page.getByRole('dialog', { name: 'Keyboard controls' });
  await safe(help);
  await shot('keyboard-help');
  await tap(page,1);
  await expect(help).toHaveCount(0);
  await openControls(page);
  await safe(page.getByRole('dialog',{name:'Controller layout'}));
  await shot('spell-layout');
  await page.keyboard.press('Escape');
  await openPhrases(page);
  await safe(page.locator('.phrase-bar'));
  await expect(page.locator('.chat-glance-stack')).toBeVisible();
  const phraseBar = await page.locator('.phrase-bar').boundingBox();
  for (const other of ['.hud','.minimap','.chat-glance-stack']) expect(apart(phraseBar, await page.locator(other).boundingBox()), 'the phrases and ' + other).toBe(true);
  await shot('quick-phrases');
  await page.keyboard.press('Escape');
  await page.locator('.chat-glance-stack').dispatchEvent('click');
  await safe(page.getByRole('dialog',{name:'Quick chat'}));
  await shot('quick-chat');
  await page.getByRole('dialog',{name:'Quick chat'}).getByRole('button',{name:'Close chat'}).press('Enter');
  await expect(page.locator('.quick-chat')).toBeHidden();
  await openMenu(page);
  await shot('menu');
  await page.locator('.game-menu-pane').getByText('Settings',{exact:true}).click();
  await safe(page.locator('.settings-panel'));
  await page.getByRole('tab',{name:'Display',exact:true}).click();
  await expect(page.locator('.game-metrics')).toBeHidden();
  await expect(page.getByText('Tap to walk',{exact:true})).toHaveCount(0);
  const textSize = page.getByRole('group',{name:'Text size'});
  await textSize.getByRole('button',{name:'Medium'}).focus();
  await page.keyboard.press('ArrowRight');
  await expect(textSize.getByRole('button',{name:'Large'})).toHaveAttribute('aria-pressed','true');
  // #626: a controller reset moves focus to the default option, so Space cannot re-select Large.
  await tap(page,3);
  const medium = textSize.getByRole('button',{name:'Medium'});
  await expect(medium).toHaveAttribute('aria-pressed','true');
  await expect(textSize.getByRole('button',{name:'Large',includeHidden:true})).toHaveAttribute('aria-pressed','false');
  await expect(medium).toBeFocused();
  await page.keyboard.press('Space');
  await expect(medium).toHaveAttribute('aria-pressed','true');
  await expect(medium).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(textSize.getByRole('button',{name:'Large'})).toHaveAttribute('aria-pressed','true');
  await safe(page.locator('.settings-panel'));
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowDown');
  await safe(page.locator(':focus'));
  await shot('settings');
  const slider = page.getByRole('slider',{name:'Night darkness'});
  await slider.focus();
  // Release after one sampled frame. Slow software rendering can otherwise trigger D-pad repeat.
  await tapStick(page,14);
  await expect(slider).toHaveValue('95');
  await tap(page,3);
  await expect(slider).toHaveValue('100');
  await tap(page,4);
  await expect(page.getByRole('tab',{name:'Combat'})).toHaveAttribute('aria-selected','true');
  await tap(page,5);
  await expect(page.getByRole('tab',{name:'Display'})).toHaveAttribute('aria-selected','true');
  await page.keyboard.press('Escape');
  await expect(page.locator('.settings-pane')).toBeHidden();
  for (const [label,selector,passive] of [
    ['Skills','.skill-pane',true],['Inventory','.inventory-screen'],['Battle','.battle-list',true],
    ['Chat','.full-chat'],['VIP','.vip-list'],['Changelog','.changelog-card'],
    ['Hotkeys','[data-pad-dialog]'],['Calibrate controller','[data-pad-dialog]'],['Test the buttons','[data-pad-dialog]'],
  ]) {
    const settingsTool = label === 'Calibrate controller' || label === 'Test the buttons';
    if (settingsTool) {
      await menu('Settings');
      await page.getByRole('tab',{name:'Controller',exact:true}).click();
      await page.getByRole('button',{name:label,exact:true}).click();
    } else await menu(label);
    await expect(page.locator(selector)).toBeVisible();
    if (label === 'Inventory') await safe(page.locator(selector));
    if (label === 'Chat' || label === 'Changelog') {
      const card = page.locator(label === 'Chat' ? '.full-chat-card' : '.changelog-card');
      await safe(card);
    }
    await shot(label);
    if (label === 'Hotkeys') {
      await page.locator(selector + ' button').first().click();
      await shot('picker');
      await page.keyboard.press('Escape');
    }
    if (passive) await menu(label);
    else await page.keyboard.press('Escape');
    if (settingsTool) await closeSettings();
  }
  async function fixture(name) {
    await menu('Chat');
    await page.locator('.full-chat-input-row input').fill('fixture ' + name);
    // Close chat in the same task, before the server opens the requested surface.
    await page.evaluate(() => {
      document.querySelector('.full-chat-input-row button').click();
      document.querySelector('.full-chat-close').click();
    });
  }
  await fixture('container');
  const container = page.locator('.container-pane .window');
  await safe(container);
  await shot('container');
  await container.locator('.cell.filled').click();
  await safe(page.locator('.action-sheet'));
  await clearsGuide(page.locator('.action-sheet'));
  await shot('item-actions');
  await page.locator('.action-sheet .cancel').click();
  await menu('Close containers');
  await expect(container).toHaveCount(0);
  await fixture('shop');
  await safe(page.locator('.shop-pane'));
  await shot('shop');
  await page.keyboard.press('Escape');
  await expect(page.locator('.shop-pane')).toBeHidden();
  await fixture('letter');
  await safe(page.locator('.text-window .card'));
  await shot('letter');
  await tap(page,1);
  await fixture('trade');
  await safe(page.locator('.trade-pane'));
  await shot('trade');
  await page.locator('.trade-pane').getByText('Cancel',{exact:true}).click();
  await expect(page.locator('.trade-pane')).toHaveCount(0);
  await page.evaluate(() => { window.testPad.connected = false; });
  await safe(page.getByRole('dialog',{name:/Controller disconnected/}));
  await shot('disconnect');
  await page.keyboard.press('Escape');
  await page.evaluate(() => window.dispatchEvent(new KeyboardEvent('keydown',{keyCode:404,bubbles:true})));
  await safe(page.getByRole('dialog',{name:'Controller recovery'}));
  await shot('remote-recovery');
  await page.keyboard.press('Escape');
  await page.evaluate(() => window.dropMockSession(true));
  const closed = page.getByRole('group',{name:'Connection lost'});
  await safe(closed);
  await shot('connection-closed');
  await closed.getByRole('button',{name:'Return to login'}).click();
  await page.evaluate(() => { window.mockOffline = false; });
  await safe(page.locator('.login-panel'));
  await shot('welcome-back');
  await page.getByRole('button',{name:'Use another account'}).click();
  await page.getByLabel('Account number',{exact:true}).fill('1');
  await page.getByLabel('Password',{exact:true}).fill('1');
  await page.getByRole('button',{name:'Log in'}).click();
  await page.getByRole('button',{name:/Trinity/}).click();
  await safe(page.locator('.controller-hud'));
  await fixture('death');
  await safe(page.locator('.death-card'));
  await shot('death');
  // Jamera closes the socket after a death. The death card explains it, so no network notice.
  await page.evaluate(() => window.dropMockSession());
  await expect(page.getByRole('button',{name:'Continue as Trinity'})).toBeVisible();
  await safe(page.locator('.death-card'));
  await expect(closed).toBeHidden();
  await page.reload();
  await page.waitForSelector('.login-panel');
  await page.evaluate(() => { setTimeout(() => { throw Error('Layout check'); }); });
  await safe(page.locator('.tv-render-error'));
  await shot('error-banner');
  // The next start with a saved login: one press plays the last character.
  await page.evaluate(() => {
    const look = {lookType:1,head:0,body:0,legs:0,feet:0}, key = 'jamera.characters';
    localStorage.setItem(key, JSON.stringify(JSON.parse(localStorage.getItem(key)).map(c => ({...c,look}))));
    const trinity = JSON.parse(localStorage.getItem(key)).find(c => c.name === 'Trinity');
    localStorage.setItem('jamera.tv.account','1');
    localStorage.setItem('jamera.tv.password','1');
    localStorage.setItem('jamera.tv.character', JSON.stringify(trinity));
  });
  await page.reload();
  const again = page.getByRole('button',{name:/Continue as Trinity/});
  await expect(again).toBeFocused();
  await expect(page.locator('.tv-render-error')).toHaveCount(0);
  await shot('next-start');
  await again.click();
  await safe(page.locator('.controller-hud'));
}


/** What of a panel leaves its frame: text and controls past the edge of whatever cuts them off, and lists too low to read. */
function cutOff(panel) {
  return panel.evaluate(root => {
    const name = el => el.tagName.toLowerCase() + '.' + el.className + ' "' + (el.textContent || el.placeholder || '').trim().slice(0,30) + '"';
    const found = [];
    for (const el of [root, ...root.querySelectorAll('*')]) {
      const style = getComputedStyle(el), r = el.getBoundingClientRect();
      if (style.visibility === 'hidden' || !r.width || !r.height || /rect\(0/.test(style.clip)) continue;
      const scrolls = /auto|scroll/.test(style.overflowY) && el.scrollHeight > el.clientHeight + 1;
      if (scrolls && el.clientHeight < 4 * parseFloat(style.fontSize)) found.push('too low: ' + name(el));
      const shows = el.matches('button,input,output,canvas') || [...el.childNodes].some(n => n.nodeType === 3 && n.data.trim());
      if (!shows || el === root) continue;
      for (let box = el.parentElement; box; box = box === root ? null : box.parentElement) {
        const cut = getComputedStyle(box), b = box.getBoundingClientRect();
        if (cut.overflowY === 'visible' && box !== root) continue;
        const across = !/auto|scroll/.test(cut.overflowX) && (r.left < b.left - 1 || r.right > b.right + 1);
        const down = !/auto|scroll/.test(cut.overflowY) && (r.top < b.top - 1 || r.bottom > b.bottom + 1);
        if (across || down) { found.push(name(el) + ' leaves ' + box.className); break; }
        if (/auto|scroll/.test(cut.overflowY)) break; // It can be scrolled into view.
      }
    }
    return found;
  });
}

/** Every panel at every text size (#802): inside the margins of the screen, below the status, and nothing cut off. */
export async function checkPanels(page, info, width, height) {
  await page.setViewportSize({width,height});
  await page.addInitScript(() => localStorage.setItem('jamera.pad.phrases',JSON.stringify(['Follow me, please']))); // Another row on the keyboard.
  await page.addInitScript(fakeController);
  for (const [name,body] of Object.entries(mockAssets)) {
    await page.route('**/assets/760/' + name, r => r.fulfill({contentType:'application/octet-stream',body}));
  }
  await page.goto('/jamera.html?tv=1&autologin=0&proxy=ws://127.0.0.1:18090');
  await tap(page,9);
  await page.getByLabel('Account number',{exact:true}).fill('1');
  await page.getByLabel('Password',{exact:true}).fill('1');
  await page.getByRole('button',{name:'Log in'}).click();
  await page.getByRole('button',{name:/Trinity/}).click();
  await expect(page.locator('.controller-hud')).toBeVisible();
  const menu = async name => {
    await openMenu(page);
    if (['Skills','Outfit','Look at yourself'].includes(name)) await page.locator('.game-menu-pane').getByRole('button',{name:'Character'}).click();
    await page.locator('.game-menu-pane').getByRole('button',{name,exact:true}).click();
  };
  const say = async text => {
    await page.locator('.full-chat-input-row input').fill(text);
    await page.locator('.full-chat-input-row button').click();
  };
  const fixture = async name => {
    await menu('Chat');
    await page.evaluate(name => {
      document.querySelector('.full-chat-input-row input').value = 'fixture ' + name;
      document.querySelector('.full-chat-input-row button').click();
      document.querySelector('.full-chat-close').click();
    }, name);
  };
  const back = () => tap(page,1);
  const settings = async button => {
    await menu('Settings');
    await page.getByRole('tab',{name:'Controller',exact:true}).click();
    await page.getByRole('button',{name:button,exact:true}).click();
  };
  const panels = [
    ['menu', '.game-menu-pane', () => openMenu(page)],
    ['chat', '.full-chat-card', () => menu('Chat')],
    ['channels', '.full-chat-card', async () => { await menu('Chat'); await page.getByRole('button',{name:'Channels'}).click(); }, 2],
    ['vip', '.vip-list .card', () => menu('VIP')],
    ['changelog', '.changelog-card', () => menu('Changelog')],
    ['settings', '.settings-panel', () => menu('Settings')],
    ['spells', '[data-pad-dialog]', () => menu('Hotkeys')],
    ['controls', '.pad-layout', () => openControls(page)],
    ['tester', '[data-pad-dialog]', () => settings('Test the buttons'), 0],
    ['inventory', '.inventory-screen', () => menu('Inventory')],
    ['outfit', '.outfit-dialog', () => menu('Outfit')],
    ['map', '.map-screen', () => menu('Map')],
    ['shop', '.shop-pane', () => fixture('shop')],
    ['trade', '.trade-pane', () => fixture('trade')],
    ['letter', '.text-window .card', () => fixture('letter')],
    ['phrases', '[data-pad-dialog]', () => openPhrases(page)],
    ['keyboard', '.pad-keyboard', async () => { await menu('Chat'); await tap(page,13); await page.locator('.full-chat-input-row input').evaluate(el => el.focus()); await tap(page,0); }, 2],
  ];
  await menu('Chat');
  for (let i=0; i<12; i++) await say('Line ' + i + (i % 4 ? '' : ' that is long enough to need a second row, because people also tell whole stories in the chat'));
  await back();
  // Text size and bar size, as the two settings store them. The largest of both leave the least room.
  for (const [text,bars] of width === 1280 ? [[1,2],[2,2],[3,3]] : [[1,2],[3,3]]) {
    await page.evaluate(([text,k]) => {
      document.documentElement.dataset.tvTextSize = text;
      document.documentElement.style.setProperty('--hud-k', k);
    }, [text, bars === 3 ? 2.1 : 1.5]);
    for (const [name, selector, open, backs = 1] of panels) {
      const title = name + ' at text size ' + text;
      await open();
      const panel = page.locator(selector).first();
      await expect(panel, title).toBeVisible();
      if (width === 1280) await page.screenshot({path:info.outputPath(name + '-' + text + '.png')});
      const r = await panel.boundingBox(), hud = await page.locator('.hud').boundingBox();
      if (name === 'phrases') {
        const chat = page.locator('.chat-glance-stack');
        await expect(chat).toBeVisible();
        const preview = await chat.boundingBox();
        expect.soft(r.x, title + ' leaves chat visible').toBeGreaterThanOrEqual(preview.x + preview.width - 1);
      }
      if (name !== 'menu') {
        expect.soft(r.x, title + ': left').toBeGreaterThanOrEqual(width * .05 - 1);
        expect.soft(r.y, title + ': top, below the status').toBeGreaterThanOrEqual(hud.y + hud.height - 1);
        expect.soft(r.x + r.width, title + ': right').toBeLessThanOrEqual(width * .95 + 1);
        expect.soft(r.y + r.height, title + ': bottom').toBeLessThanOrEqual(height * .95 + 1);
        // The bar with the buttons takes room away: windows carry them inside.
        const guide = await page.locator('.tv-button-guide').boundingBox();
        if (guide) expect.soft(r.y + r.height, title + ': above the buttons').toBeLessThanOrEqual(guide.y + 1);
        if (selector.includes('card')) expect.soft(guide, title + ': the buttons stand in it').toBeNull();
      }
      expect.soft(await cutOff(panel), title).toEqual([]);
      if (name === 'tester') await page.keyboard.press('Escape');
      for (let i=0; i<backs; i++) await back();
      while (await page.evaluate(() => document.documentElement.classList.contains('tv-modal-open'))) await back();
    }
  }
}
