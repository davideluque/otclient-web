/* global window, document, getComputedStyle */
import { expect, test } from '@playwright/test';
import { press, select, tap } from './controller-flow.mjs';
import { enter860, login860 } from './lib/chat.mjs';
import { differentPixels } from './lib/pictures.mjs';
import { waitForBounces } from './lib/pressBounce.mjs';

// The mock echoes plain speech, private and channel messages. Feed the other speech classes to the same dispatcher.
async function hear(page, lines) {
  await page.evaluate(async lines => {
    const { InputPacket } = await import('/src/lib/net/common/InputPacket.ts');
    const { OutputPacket } = await import('/src/lib/net/common/OutputPacket.ts');
    const world = window.jameraWorld;
    for (const [kind, name, level, text] of lines) {
      const out = new OutputPacket();
      out.addU8(0xaa);
      out.addU32(0);
      out.addString(name);
      out.addU16(level);
      out.addU8(kind);
      out.addPosition(world.playerX + 1, world.playerY, world.playerZ);
      out.addString(text);
      window.jameraClient.getDispatcher().dispatch(new InputPacket(out.toArrayBuffer()));
    }
  }, lines);
}

async function room(panel) {
  await waitForBounces(panel.page()); // A button that still grows back from its press is larger.
  const problems = await panel.evaluate(panel => {
    const errors = [];
    const box = el => el.getBoundingClientRect();
    const list = panel.querySelector('.quick-chat-messages,.full-chat-messages') ?? panel;
    const bounds = box(list), css = getComputedStyle(list);
    const size = parseFloat(css.fontSize), line = parseFloat(css.lineHeight);
    const strip = panel.classList.contains('strip');
    // The strip uses the columns' unit, including its padding. Full chat keeps the page's unit.
    const unit = strip ? parseFloat(document.documentElement.style.getPropertyValue('--side-u'))
      : parseFloat(getComputedStyle(document.querySelector('.world-unit')).width) / 100;
    const scale = strip ? unit : 1;
    const phone = !document.documentElement.classList.contains('tv-layout');
    const gap = 4 * (phone ? 1 : unit);
    const near = (label, got, wanted, tolerance = .6) => {
      if (!Number.isFinite(got) || Math.abs(got - wanted) > tolerance) errors.push([label, got, wanted]);
    };
    near('line height', line, 1.45 * size);
    // The strip clips scrolled text with a transparent top border, rounded down to whole pixels.
    if (strip) near('list border', parseFloat(css.borderTopWidth), Math.floor(8 * unit));
    if ((!strip && parseFloat(css.paddingTop) < 8) || parseFloat(css.paddingBottom) < 8 * scale - .1) errors.push('list padding');
    const rows = [...list.children].filter(row => box(row).left < bounds.right).sort((a,b) => box(a).top - box(b).top);
    if (!rows.length) errors.push('empty list');
    for (const [i, row] of rows.entries()) {
      const r = box(row);
      if (r.left - bounds.left < 11.9 * scale || bounds.right - r.right + parseFloat(getComputedStyle(row).paddingRight) < 11.9 * scale) errors.push('side padding');
      if (i) near('message gap', r.top - box(rows[i - 1]).bottom, gap);
      if (row.scrollWidth > row.clientWidth + 1) errors.push('horizontal overflow');
      const time = row.querySelector('.timestamp'), sender = row.querySelector('.sender'), text = row.querySelector('.text');
      if (!sender) continue;
      if (box(time).width) near('time to name', box(sender).left - box(time).right, .4 * size, 1);
      // Measure from the colon so the ordinary space copied with the sender counts too.
      const colon = document.createRange();
      colon.setStart(sender.lastChild, 0);
      colon.setEnd(sender.lastChild, 1);
      const end = colon.getBoundingClientRect(), start = text.getClientRects()[0];
      if (start.top < end.bottom) near('name to text', start.left - end.right, .4 * size, .1 * size);
    }
    if (rows.length) {
      if (box(rows[0]).top + list.scrollTop - bounds.top < 7) errors.push('top padding');
      if (bounds.bottom - box(rows.at(-1)).bottom + list.scrollHeight - list.clientHeight - list.scrollTop < 7) errors.push('bottom padding');
    }
    const overlaps = (a,b) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
    if (!panel.classList.contains('full-chat')) {
      for (const other of document.querySelectorAll('.side,.chat-open-btn,.game-menu-btn,.touch-hotkeys ul.on li,.action-bar,.controller-r3,.joystick')) {
        const r = box(other);
        if (r.width && r.height && getComputedStyle(other).visibility === 'visible' && overlaps(box(panel),r)) errors.push(other.className);
      }
    }
    if (list === panel) return errors;

    const head = panel.querySelector('.quick-chat-head,.gp-tabs'), input = panel.querySelector('input');
    const send = input.parentElement.querySelector('button');
    const tab = head.querySelector('.active,[aria-pressed=true]');
    if (head.querySelectorAll('.active,[aria-pressed=true]').length !== 1) errors.push('active tabs');
    const style = getComputedStyle(tab);
    if (parseFloat(style.paddingLeft) < 14 * scale - .1 || parseFloat(style.paddingRight) < 14 * scale - .1) errors.push('tab padding');
    if (strip) near('strip tabs', box(head).height, 40 * unit);
    else if (phone) near('phone tab', box(tab).height, 44);
    near('field and Send', box(input).height, box(send).height);
    if (box(input).height < 36) errors.push('short field');
    if (phone) near('phone field', box(input).height, 44);
    near('field gap', box(send).left - box(input).right, parseFloat(getComputedStyle(input.parentElement).paddingTop));
    const parts = [head, list, ...panel.querySelectorAll('.quick-chat-npc,.strip-mode,.gp-hints'), input, send];
    const visible = parts.filter(el => box(el).width && box(el).height);
    for (const [i, a] of visible.entries()) for (const b of visible.slice(i + 1)) {
      if (overlaps(box(a), box(b))) errors.push([a.className,b.className]);
    }
    return errors;
  });
  expect(problems).toEqual([]);
}

for (const [width, height, tv = false] of [[1280,720], [390,844], [844,390], [1920,1080,true]]) {
  const phone = width < 900, computer = !phone && !tv;
  test.describe('chat room at ' + width, () => {
    test.use({ viewport: { width, height }, hasTouch: phone, isMobile: phone });
    test('speech, private messages, World Chat and NPCs before and after reload', async ({ page, browserName }) => {
      test.setTimeout(240_000);
      const quick = page.locator('.quick-chat.open'), full = page.locator('.full-chat.open');
      const preview = page.locator('.chat-glance-stack'), toggle = page.locator('.chat-open-btn');
      const log = full.locator('.full-chat-messages');
      const click = button => phone ? button.tap() : button.click();
      const cdp = phone && browserName === 'chromium' ? await page.context().newCDPSession(page) : null;
      let step = 0;
      const shot = name => page.screenshot({path:'test-results/final/room-' + width + '-' + String(++step).padStart(2,'0') + '-' + name + '.png'});
      async function push(button, key, name) {
        if (tv) await press(page, key);
        else {
          const b = await button.boundingBox();
          const point = {x:b.x + b.width / 2, y:b.y + b.height / 2};
          if (cdp) await cdp.send('Input.dispatchTouchEvent', {type:'touchStart',touchPoints:[point]});
          else if (phone) await button.tap();
          else { await page.mouse.move(point.x,point.y); await page.mouse.down(); }
        }
        await shot(name + '-pressed');
        if (tv) await press(page, key, false);
        else if (cdp) await cdp.send('Input.dispatchTouchEvent', {type:'touchEnd',touchPoints:[]});
        else if (!phone) await page.mouse.up();
      }
      async function open() {
        if (phone && !await quick.isVisible()) await push(toggle, 0, 'small');
        if (!tv) {
          await expect(quick).toBeVisible();
          await shot('small');
          await room(quick);
        }
        if (tv || height > width) {
          await push(page.locator('.game-menu-btn'), 9, 'menu');
          const menu = page.locator('.game-menu-pane.open');
          await expect(menu).toBeVisible();
          await shot('menu');
          if (tv) await select(page, '.game-menu-pane.open', 'Chat');
          else await click(menu.getByRole('button', {name:'Chat',exact:true}));
        } else await push(quick.locator('.quick-chat-expand'), 0, 'expand');
        await expect(full).toBeVisible();
        await shot('full');
        await room(full);
      }
      async function close() {
        await push(full.locator('.full-chat-close'), 1, 'close');
        await expect(full).toBeHidden();
        await expect(page.locator('.quick-chat button:active,.chat-open-btn:active,.game-menu-btn:active')).toHaveCount(0);
        await shot('closed');
        if (phone && await quick.isVisible()) {
          await push(toggle, 0, 'hide');
          await expect(quick).toBeHidden();
          await shot('hidden');
        }
        if (phone) await expect(toggle).toHaveAttribute('aria-pressed','false');
        await room(computer ? quick : preview);
      }
      async function say(text) {
        if (tv) {
          await select(page, '.full-chat', 'Message');
          await select(page, '.pad-keyboard', text);
          await shot('keyboard');
          await tap(page, 7);
          await expect(page.locator('.pad-keyboard')).toHaveCount(0);
        } else {
          await full.locator('.full-chat-input-row input').fill(text);
          await push(full.locator('.full-chat-input-row button'), 0, 'send');
        }
      }
      await login860(page, tv);
      for (const again of [false, true]) {
        if (again) { await page.reload(); await enter860(page, tv); }
        await expect(page.locator('.login-backdrop')).toHaveCount(0, {timeout:20_000});
        await expect(page.locator('.game-message-overlay .answer')).toHaveCount(0);
        await page.evaluate(() => document.fonts.ready);
        if (phone && await quick.isVisible()) {
          await shot('upright');
          await push(toggle, 0, 'hide');
          await expect(quick).toBeHidden();
        }
        await hear(page, [[1,'Ann',23,'Meet me nearby.'], [2,'Ben',12,'Quiet.'], [3,'Cal',42,'Run!']]);
        const resting = computer ? quick.locator('.quick-chat-messages') : preview;
        await expect(resting).toContainText('Cal [42]: Run!');
        await shot(again ? 'reloaded' : 'rest');
        await room(computer ? quick : preview);
        const picture = () => resting.screenshot({style:'canvas { visibility:hidden !important }'});
        const before = await picture();
        await open();
        for (const line of ['Ann [23]: Meet me nearby.', 'Ben [12]: Quiet.', 'Cal [42]: Run!']) await expect(log).toContainText(line);
        await close();
        expect(await differentPixels(page, before, await picture())).toBeLessThan(20);

        await open();
        if (again) {
          await say('ok');
          await expect(log).toContainText('Trinity [8]: ok');
          await shot('one-more');
          await room(full);
        }
        if (tv) await select(page,'.full-chat','Channels');
        else await click(full.locator('.full-chat-channels'));
        await expect(full.locator('.chat-channel-picker')).toBeVisible();
        await shot('channels');
        if (tv) await select(page,'.full-chat','World Chat');
        else await click(full.getByRole('button',{name:'World Chat',exact:true}));
        await expect(full.locator('[aria-pressed=true]')).toHaveText('World Chat');
        await say('ok');
        await expect(log).toContainText('Trinity [8]: ok');
        await shot('world');
        await room(full);

        await page.evaluate(() => {
          const client = window.jameraClient;
          client.send(client.getProtocol().chat.buildOpenPrivateChannel('Bob'));
        });
        await expect(full.locator('[aria-pressed=true]')).toHaveText('Bob');
        await say('ok');
        await expect(log.locator('.mine')).toContainText('Trinity [8]: ok');
        await expect(log.locator('.private')).toContainText('Bob [8]: echo: ok');
        await shot('private');
        await room(full);
        await close();
        await open();
        await expect(log.locator('.mine')).toContainText('Trinity [8]: ok');
        await hear(page, [[5,'Sam',0,'Welcome! I sell ropes and shovels. Take a rope if you are going down into the caves.']]);
        await expect(log.locator('.npc')).toContainText('Sam: Welcome!');
        await shot('npc-answer');
        await page.evaluate(() => window.jameraChat.manager.recordOwnToNpc('A rope, please.'));
        await expect(log.locator('.npc .sender-level')).toHaveCount(0);
        await expect(log.locator('.mine')).toContainText('Trinity [8]: A rope, please.');
        await shot('npc');
        await room(full);
        await close();
        if (phone) {
          await push(toggle, 0, 'npc');
          await expect(quick.locator('.npc .text')).toBeVisible();
          expect(await quick.locator('.npc .text').evaluate(el => el.getClientRects().length)).toBeGreaterThan(1);
          await shot('npc-small');
          await room(quick);
          await push(toggle, 0, 'hide');
          await expect(quick).toBeHidden();
          await shot('npc-hidden');
        }
      }
    });
  });
}
