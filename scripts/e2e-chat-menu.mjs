/* global window, document, navigator */
import { writeFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { press, select, tap } from './controller-flow.mjs';
import { enter860, login860 } from './lib/chat.mjs';
import { differentPixels, hideMetricValues } from './lib/pictures.mjs';
import { waitForBounces } from './lib/pressBounce.mjs';

test.describe.configure({ mode: 'serial' });

async function hear(page, senderName, text) {
  await page.evaluate(({ senderName, text }) => {
    window.jameraChat.manager.handleMessage({ senderName, text, level: 23, messageType: 'say', timestamp: Date.now() });
  }, { senderName, text });
}

for (const [width, height, tv = false] of [[1280,720], [390,844], [1920,1080,true]]) {
  const phone = width === 390, mouse = !phone && !tv;
  test.describe('chat line menu at ' + width, () => {
    test.use({ viewport: { width, height }, hasTouch: phone, isMobile: phone });
    test('open twice, copy, message, ignore and restore after login', async ({ page, browserName }) => {
      test.setTimeout(240_000);
      test.skip(phone && browserName !== 'chromium', 'Holding a real touch needs Chromium input events.');
      const finger = phone ? await page.context().newCDPSession(page) : null;
      const quick = page.locator('.quick-chat.open'), full = page.locator('.full-chat.open');
      const toggle = page.locator('.chat-open-btn'), sheet = page.locator('.action-sheet');
      const click = target => phone ? target.tap() : target.click();
      const choose = (scope, name) => tv ? select(page, scope, name)
        : click(page.locator(scope).getByRole('button', { name, exact: true }));
      let step = 0;
      async function shot(name, pressed = false) {
        if (!pressed) await waitForBounces(page);
        await page.screenshot({path:'test-results/final/chat-menu/' + width + '-' + String(++step).padStart(2,'0') + '-' + name + '.png'});
      }
      // Compare all the controls, leaving out the moving world and changing metric values.
      const picture = () => page.screenshot({style: hideMetricValues + ' canvas { visibility:hidden !important }'});
      async function ready() {
        await expect(page.locator('.login-backdrop')).toHaveCount(0, {timeout:20_000});
        await expect(page.locator('.game-message-overlay .answer')).toHaveCount(0);
        await page.evaluate(() => document.fonts.ready);
      }
      async function gameMenu(name) {
        if (tv) await tap(page, 9); else await click(page.locator('.game-menu-btn'));
        await shot('game-menu');
        await choose('.game-menu-pane.open', name);
        await shot(name);
      }
      async function open(target, name) {
        await expect(target).toBeInViewport();
        const box = await target.boundingBox(), point = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
        if (tv) {
          await expect(target).toBeFocused();
          await press(page, 3);
        } else if (phone) await finger.send('Input.dispatchTouchEvent', {type:'touchStart', touchPoints:[point]});
        else { await page.mouse.move(point.x,point.y); await page.mouse.down({button:'right'}); }
        await shot(name + '-pressed', true);
        if (tv) await press(page, 3, false);
        else if (phone) {
          await expect(sheet).toBeVisible();
          await shot(name + '-held', true);
          expect(await sheet.evaluate((el, {x,y}) => el.contains(document.elementFromPoint(x,y)), point)).toBe(false);
          await finger.send('Input.dispatchTouchEvent', {type:'touchEnd', touchPoints:[]});
        } else await page.mouse.up({button:'right'});
        await expect(sheet).toBeVisible();
        await shot(name + '-open');
        const buttons = sheet.locator('button:visible');
        expect(await buttons.evaluateAll((buttons, phone) => buttons.every((button, i) => {
          const r = button.getBoundingClientRect();
          return r.top >= 0 && r.bottom <= window.innerHeight && r.left >= 0 && r.right <= window.innerWidth
            && button.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2))
            && (!phone || r.height >= 44) && button.scrollWidth <= button.clientWidth + 1
            && (!i || buttons[i-1].getBoundingClientRect().bottom <= r.top);
        }), phone)).toBe(true);
      }
      async function dismiss(name) {
        if (tv) await tap(page, 1);
        else if (phone) await sheet.locator('.cancel').tap();
        else await page.keyboard.press('Escape');
        await expect(sheet).toHaveCount(0);
        await expect(page.locator('.msg:active,.strip-message:active,.chat-glance-msg:active,button:active')).toHaveCount(0);
        await shot(name + '-closed');
      }
      async function twice(target, name) {
        if (mouse) await target.hover();
        await shot(name + '-rest');
        expect(await target.evaluate(el => {
          const panel = el.closest('.quick-chat,.full-chat,.chat-glance-stack');
          const parts = panel.querySelectorAll('.strip-last,.strip-mode,.strip-unread,.quick-chat-close,.quick-chat-tabs,.gp-tabs,.msg:focus,input,.quick-chat-input-row button,.full-chat-input-row button,.gp-hints');
          const boxes = [...parts].map(part => part.getBoundingClientRect()).filter(r => r.width && r.height);
          return boxes.every((a, i) => boxes.slice(i + 1).every(b => a.right <= b.left || a.left >= b.right || a.top >= b.bottom || a.bottom <= b.top));
        })).toBe(true);
        // The first picture without the world can still show an edge a shade differently: take one that stays.
        let before = await picture();
        await expect.poll(async () => { const last = before; before = await picture(); return differentPixels(page, last, before); }, {timeout:20_000}).toBe(0);
        await open(target, name);
        await dismiss(name);
        let after = before;
        try { await expect.poll(async () => differentPixels(page, before, after = await picture()), {timeout:20_000}).toBeLessThan(20); }
        catch (error) {
          for (const [when, body] of [['before', before], ['after', after]]) writeFileSync('test-results/final/chat-menu/' + width + '-' + name + '-' + when + '.png', body);
          throw error;
        }
        await open(target, name + '-again');
      }
      async function action(label) {
        await choose('.action-sheet', label);
        await expect(sheet).toHaveCount(0);
        await shot(label.replaceAll(' ', '-'));
      }
      async function copy(label, expected) {
        await action(label);
        expect(await page.evaluate(() => window.copied)).toBe(expected);
      }

      // Keep the test's copies off the system clipboard.
      await page.addInitScript(() => Object.defineProperty(navigator, 'clipboard', {
        value: { writeText: async text => { window.copied = text; } },
      }));
      await login860(page, tv);
      await ready();
      await hear(page, 'Ada', 'Meet me here.');
      const line = quick.locator('.quick-chat-messages .text', {hasText:'Meet me here.'});
      if (phone) {
        if (await quick.isVisible()) await toggle.tap();
        const preview = page.locator('.chat-glance-msg .text', {hasText:'Meet me here.'});
        await twice(preview, 'preview');
        await copy('Copy name', 'Ada');
        await preview.tap();
        await expect(quick.locator('input')).toBeFocused();
        await shot('preview-tapped');
        await toggle.tap();
        await shot('hidden');
        await toggle.tap();
      }
      if (mouse) {
        await expect(line).toBeVisible();
        const box = await line.boundingBox();
        await page.mouse.move(box.x + 1, box.y + box.height / 2);
        await page.mouse.down();
        await page.mouse.move(box.x + box.width - 1, box.y + box.height / 2, {steps:6});
        await page.mouse.up();
        expect(await page.evaluate(() => window.getSelection().toString())).toBe('Meet me here.');
        await page.evaluate(() => document.addEventListener('copy', e => {
          window.selection = window.getSelection().toString();
          e.preventDefault();
        }, {once:true}));
        await page.keyboard.press('Control+c');
        expect(await page.evaluate(() => window.selection)).toBe('Meet me here.');
        await shot('selected-and-copied');
        await line.click();
        await twice(line, 'strip');
        await copy('Copy message', 'Ada [23]: Meet me here.');
        await quick.locator('.quick-chat-close').click();
        // The extra row of tiles brings the Wolf into Battle before the comparison.
        await expect(page.locator('.side-right .battle-list')).toContainText('Wolf');
        await twice(quick.locator('.strip-message .text'), 'folded');
      }
      if (phone) await twice(line, 'small');
      const log = full.locator('.full-chat-messages');
      if (tv) {
        await gameMenu('Chat');
        await expect(full.locator('[aria-pressed=true]')).toBeFocused();
        await tap(page, 13);
        await twice(log.locator('.msg', {hasText:'Meet me here.'}), 'chosen');
      }
      await action('Message to Ada');
      if (tv) {
        await expect(full.locator('[aria-pressed=true]')).toHaveText('Ada');
        await expect(page.locator('.pad-keyboard')).toBeVisible();
        await tap(page, 1);
        await shot('keyboard-closed');
        await tap(page, 4);
        await tap(page, 4);
      } else {
        await expect(quick.locator('.active')).toHaveText('Ada');
        await expect(quick.locator('input')).toBeFocused();
        await click(quick.getByRole('button', {name:'Default', exact:true}));
        if (mouse) await quick.locator('.quick-chat-expand').click();
        else await gameMenu('Chat');
      }
      await expect(full.locator('[aria-pressed=true]')).toHaveText('Default');
      await hear(page, 'Ben', 'Ready?');
      const ben = log.locator('.msg', {hasText:'Ready?'});
      if (tv) {
        for (let i = 0; i < 5 && !await ben.evaluate(el => el === document.activeElement); i++) await tap(page, 13);
      }
      await twice(ben, 'full');
      await expect(sheet.locator('.gp-list button')).toHaveText(['Message to Ben', 'Add to VIP list', 'Ignore Ben', 'Copy name', 'Copy message']);
      await copy('Copy message', 'Ben [23]: Ready?');
      await open(ben, 'ignore');
      await action('Ignore Ben');
      await hear(page, 'BEN', 'Hidden line');
      await expect(log).not.toContainText('Hidden line');
      await open(ben, 'ignored');
      await expect(sheet).toContainText('Stop ignoring Ben');
      await dismiss('ignored');

      await page.reload();
      await enter860(page, tv);
      await ready();
      await hear(page, 'ben', 'Still hidden');
      await expect(page.locator('body')).not.toContainText('Still hidden');
      await shot('reloaded');
      await gameMenu('VIP');
      const vip = page.locator('.vip-list.open');
      await expect(vip).toContainText('Ignored players');
      await choose('.vip-list.open', 'Stop ignoring Ben');
      await expect(vip).not.toContainText('Ignored players');
      await shot('restored');
      if (tv) await tap(page, 1); else await click(vip.locator('.gp-close'));
      if (mouse && await quick.locator('.strip-last').isVisible()) await quick.locator('.quick-chat-close').click();
      await hear(page, 'Ben', 'Back again.');
      await expect(page.locator('.quick-chat.open .msg:visible,.chat-glance-msg:visible').filter({hasText:'Back again.'})).toBeVisible();
      await shot('visible-again');
      if (tv) return;

      await page.evaluate(() => window.jameraChat.manager.handleMessage({
        senderName: 'Sam', messageType: 'say', fromNpc: true, text: 'Say {trade}.', timestamp: Date.now(),
      }));
      await click(quick.locator('.quick-chat-tabs button', {hasText:'NPCs'}));
      const word = quick.locator('.npc-word');
      await shot('npc');
      await open(word, 'keyword');
      await expect(sheet.locator('.gp-list button')).toHaveText(['Copy name', 'Copy message']);
      await expect(page.locator('.game-message-overlay .answer')).toHaveCount(0);
      await copy('Copy message', 'Sam: Say trade.');
      await click(word);
      await expect(page.locator('.game-message-overlay .answer')).toHaveText('No NPC is close enough.');
      await shot('keyword-tapped');

      if (mouse) {
        await page.evaluate(() => { navigator.clipboard.writeText = undefined; });
        await open(word, 'clipboard-unavailable');
        await action('Copy name');
        await expect(page.locator('.game-message-overlay .answer')).toHaveText('Could not copy to the clipboard.');
        await shot('copy-failed');
      }

      if (phone) {
        await click(quick.locator('.quick-chat-tabs button', {hasText:'Default'}));
        await page.evaluate(() => {
          for (let i = 1; i <= 20; i++) window.jameraChat.manager.handleMessage({
            senderName: 'Ada', messageType: 'say', text: 'Line ' + i, timestamp: Date.now(),
          });
        });
        const messages = quick.locator('.quick-chat-messages');
        const before = await messages.evaluate(el => el.scrollTop);
        const box = await messages.locator('.msg').nth(-5).boundingBox();
        const move = (type, dy) => finger.send('Input.dispatchTouchEvent', {
          type, touchPoints:[{x:box.x + 20, y:box.y + box.height / 2 + dy}],
        });
        await shot('scroll-rest');
        await move('touchStart', 0);
        for (const dy of [20,40,60,80]) await move('touchMove', dy);
        await page.waitForTimeout(600); // Longer than a hold, after moving away.
        await shot('scroll-held', true);
        await finger.send('Input.dispatchTouchEvent', {type:'touchEnd', touchPoints:[]});
        await expect(sheet).toHaveCount(0);
        expect(await messages.evaluate(el => el.scrollTop)).toBeLessThan(before);
        await shot('scrolled');
      }
    });
  });
}
