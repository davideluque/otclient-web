/* global window, document */
import { expect, test } from '@playwright/test';
import { fakeController, press, tap } from './controller-flow.mjs';
import { mockAssets } from './mock-assets.mjs';
import { differentPixels, hideMetricValues } from './lib/pictures.mjs';
import { waitForBounces } from './lib/pressBounce.mjs';

test.describe.configure({ mode: 'serial' });
const empty = 'kills 0 0 0 3 0 5 0 10 1 3';
const few = 'kills 0 0 2 3 3 5 4 10 1 3;120:Kelvar Swift;68400:Bram Holt;90000:Kelvar Swift;900000:Mira Fenn';
const red = 'kills 4 80100 3 3 3 5 4 10 1 3;300:Kelvar Swift;4000:Bram Holt;7000:Kelvar Swift;900000:Mira Fenn';
const many = 'kills 5 172800 4 3 25 5 100 10 1 3' + Array.from({length:100}, (_, i) =>
  ';' + (i * 25000) + ':' + (i ? 'Player ' + (i + 1) : 'A Long Name: <Knight>')).join('');

async function play(page, pad, touch) {
  if (pad) await page.addInitScript(fakeController);
  const assets = { ...mockAssets, 'manifest.json': JSON.stringify({files:{dat:'Tibia.dat',spr:'Tibia.spr',otb:'items.otb'}}) };
  for (const [file, body] of Object.entries(assets)) await page.route('**/assets/860/' + file, route => route.fulfill({body}));
  await page.goto('/play.html?version=860&server=local&autologin=0&telemetry=0&tv=' + Number(pad));
  if (pad) { await page.waitForFunction(() => window.padPolls > 2); await tap(page, 9); }
  const click = el => touch ? el.tap() : el.click();
  await page.getByLabel('Account name', {exact:true}).fill('mockaccount');
  await page.getByLabel('Password', {exact:true}).fill('mock');
  await click(page.getByRole('button', {name:'Log in'}));
  await click(page.locator('.characters .login-row').first());
  await page.waitForFunction(() => window.jameraWorld?.tileRevision && window.jameraPixi?.stage.children.length);
  await page.evaluate(async () => {
    const {InputPacket} = await import('/src/lib/net/common/InputPacket.ts');
    const {OutputPacket} = await import('/src/lib/net/common/OutputPacket.ts');
    const client = window.jameraClient, send = client.send.bind(client);
    window.reply = text => {
      const out = new OutputPacket();
      out.addU8(0x32); out.addU8(70); out.addString(text);
      client.getDispatcher().dispatch(new InputPacket(out.toArrayBuffer()));
    };
    window.skull = code => {
      const out = new OutputPacket();
      out.addU8(client.getProtocol().serverOpcodes.CreatureSkull);
      out.addU32(window.jameraWorld.playerCreatureId); out.addU8(code);
      client.getDispatcher().dispatch(new InputPacket(out.toArrayBuffer()));
    };
    window.requests = [];
    client.send = (packet, player) => {
      const input = new InputPacket(packet.toArrayBuffer());
      if (input.getU8() !== 0x32 || input.getU8() !== 70) return send(packet, player);
      window.requests.push(input.getString());
      return true;
    };
    await document.fonts.ready;
  });
  if (touch && await page.locator('.quick-chat').isVisible()) await page.locator('.chat-open-btn').tap();
  await expect(page.locator('.game-message-overlay .message,.gp-popup')).toHaveCount(0, {timeout:15000});
}

for (const [width, height] of [[390,844], [844,390], [1440,900], [1920,1080]]) test.describe(width + 'x' + height, () => {
  const touch = width < 900, pad = width === 1920;
  test.use({viewport:{width,height}, hasTouch:touch, isMobile:touch});

  test('Frags, from the offer to a second opening, a skull change and a retry', async ({page, browserName}) => {
    test.setTimeout(300_000);
    await play(page, pad, touch);
    const menu = page.locator('.game-menu-btn'), pane = page.locator('.game-menu-pane.open');
    const entry = pane.getByRole('button', {name:'Frags', exact:true});
    const dialog = page.getByRole('dialog', {name:'Frags', exact:true}), list = dialog.locator('.gp-list');
    const retry = dialog.getByRole('button', {name:'Try again'});
    const reply = text => page.evaluate(text => window.reply(text), text);
    const requests = () => page.evaluate(() => window.requests);
    const top = () => list.evaluate(el => el.scrollTop);
    const finger = touch && browserName === 'chromium' && await page.context().newCDPSession(page);
    const point = (type, ...touchPoints) => finger.send('Input.dispatchTouchEvent', {type, touchPoints});
    let step = 0;
    async function shot(name, held = false) {
      if (!held) await waitForBounces(page);
      const file = 'frags-' + width + 'x' + height + '-' + String(++step).padStart(2,'0') + '-' + name;
      const image = await page.screenshot({path:'test-results/final/' + file + '.png', style:hideMetricValues});
      if (!held && await dialog.isVisible()) {
        expect(await dialog.evaluate((el, touch) => {
          const problems = [], boxes = [];
          for (const part of el.querySelectorAll('.gp-card,.gp-list,.gp-title,.gp-hints,.kill > *,button')) {
            if (!part.getClientRects().length) continue;
            const r = part.getBoundingClientRect();
            if (part.scrollWidth > part.clientWidth + 1) problems.push('cut ' + part.className);
            if (part.matches('.gp-card') && (r.top < 0 || r.bottom > window.innerHeight || part.scrollHeight > part.clientHeight + 1)) problems.push('cut card');
            if (!touch && part.matches('.gp-card')) {
              const hud = document.querySelector('.hud'), bars = hud.getBoundingClientRect();
              // Below the bars on TV, beside them when they have their own column.
              if (hud.closest('.side') ? r.right > bars.left : r.top < bars.bottom) problems.push('covers status');
            }
            if (!part.matches('button,.gp-title,.gp-hints')) continue;
            if (touch && part.matches('button') && Math.min(r.width, r.height) < 44) problems.push('small button');
            if (boxes.some(b => b.left < r.right && b.right > r.left && b.top < r.bottom && b.bottom > r.top)) problems.push('overlap');
            boxes.push(r);
          }
          return problems;
        }, touch), name).toEqual([]);
        if (pad) {
          await expect(dialog.locator('.gp-hints')).toContainText('Close');
          await expect(dialog.locator('.gp-close')).toBeHidden();
        } else await expect(dialog.locator('.gp-close')).toBeInViewport({ratio:1});
      }
      return image;
    }
    async function push(el, button, name) {
      if (pad) {
        await press(page, button);
        await shot(name + '-pressed', true);
        await press(page, button, false);
      } else if (touch && !finger) await el.tap();
      else {
        await el.scrollIntoViewIfNeeded();
        const b = await el.boundingBox(), x = b.x + b.width / 2, y = b.y + b.height / 2;
        if (finger) await point('touchStart', {x,y});
        else { await page.mouse.move(x,y); await page.mouse.down(); }
        await shot(name + '-pressed', true);
        if (finger) await point('touchEnd');
        else { await page.mouse.up(); await page.mouse.move(0,0); }
      }
      await waitForBounces(page);
    }
    async function open() {
      await push(menu, 9, 'menu');
      await expect(entry).toBeVisible();
      if (pad) {
        for (let i = 0; i < 15 && !await entry.evaluate(el => el.matches(':focus')); i++) await tap(page, 13);
        await expect(entry).toBeFocused();
      } else await entry.scrollIntoViewIfNeeded();
      await expect(entry).toBeInViewport({ratio:.99});
      expect(await entry.evaluate(el => {
        const row = el.getBoundingClientRect();
        return el.previousElementSibling.textContent === 'Quest log' && !el.hasAttribute('aria-pressed')
          && [...el.parentElement.querySelectorAll('button:not([hidden])')].every(other => {
            const r = other.getBoundingClientRect();
            return el === other || r.bottom <= row.top + 1 || r.top >= row.bottom - 1;
          });
      })).toBe(true);
      await shot('menu');
      await push(entry, 0, 'frags');
      await expect(pane).toBeHidden();
      await expect(dialog).toContainText('Loading…');
      expect(await top()).toBe(0);
      await shot('loading');
    }
    async function close(escape = false) {
      if (escape && !touch && !pad) await page.keyboard.press('Escape');
      else await push(dialog.locator('.gp-close'), 1, 'close');
      await expect(page.locator('.frags,.game-menu-pane.open,button:active,[data-pressed=true]')).toHaveCount(0);
      await shot('closed');
    }
    async function scroll(down) {
      if (pad) await tap(page, down ? 13 : 12);
      else if (finger) {
        const b = await list.boundingBox(), x = b.x + b.width / 2;
        const y = i => b.y + b.height * (down ? .85 - i * .07 : .15 + i * .07);
        await point('touchStart', {x,y:y(0)});
        for (let i = 1; i <= 10; i++) await point('touchMove', {x,y:y(i)});
        await page.waitForTimeout(150);
        await point('touchEnd');
      } else await page.keyboard.press(down ? 'ArrowDown' : 'ArrowUp');
    }
    async function readEnd(name) {
      const end = list.locator(':scope > :last-child');
      for (let i = 0; i < 6 && await list.evaluate(el => el.scrollTop + el.clientHeight < el.scrollHeight - 1); i++) {
        await scroll(true);
        await shot(name + '-scrolled');
      }
      await expect(end).toBeInViewport({ratio:.99});
    }

    await shot('rest');
    await reply('can kills ');
    await push(menu, 9, 'menu');
    await expect(pane).toBeVisible();
    await expect(entry).toHaveCount(0);
    await shot('no-offer');
    if (pad) await tap(page, 1);
    else if (touch) await page.touchscreen.tap(5, height / 2);
    else await page.mouse.click(5, height / 2);
    await expect(pane).toBeHidden();
    await shot('no-offer-closed');
    await reply('can kills');
    expect(await requests()).toEqual([]);
    await page.evaluate(() => window.jameraPixi.ticker.stop());
    const before = await shot('before');
    await open();
    await reply(empty);
    await expect(list.locator('.skull')).toHaveText('No skull');
    await expect(list).toContainText('No unjustified kills in the last 30 days.');
    await shot('empty');
    await readEnd('empty');
    await close();
    await expect.poll(async () => differentPixels(page, before, await page.screenshot({style:hideMetricValues})),
      {timeout:10000}).toBeLessThan(200);
    await shot('restored');
    await page.evaluate(() => window.jameraPixi.ticker.start());

    await open();
    await reply(few);
    await expect(list.locator('.period').first()).toContainText('1 kill left until the red skull · the oldest one stops counting in 5 hours');
    await expect(list.locator('.kill strong')).toHaveText(['Kelvar Swift','Bram Holt','Kelvar Swift','Mira Fenn']);
    await shot('few');
    await readEnd('few');
    await page.evaluate(() => window.skull(4));
    await expect(list).toHaveText('Loading…');
    await shot('skull-changed');
    await reply(red);
    await expect(list.locator('.skull')).toHaveText('Red skull · 22 hours left');
    await expect(list.locator('.skull canvas')).toBeVisible();
    await expect(list.locator('.total strong')).toHaveText(['3 of 6','3 of 10','4 of 20']);
    expect(await list.locator('.bar > div').evaluateAll(all => all.map(el => el.style.width))).toEqual(['50%','30%','20%']);
    await shot('red');
    await readEnd('red');
    await page.evaluate(() => window.skull(5));
    await expect(list).toHaveText('Loading…');
    await shot('black-loading');
    await reply(many);
    await expect(list.locator('.kill')).toHaveCount(100);
    await expect(list.locator('.kill strong').first()).toHaveText('A Long Name: <Knight>');
    await expect(list.locator('.period').first()).not.toContainText('left');
    if (pad) await expect(dialog.locator('.gp-hints')).toContainText('Scroll');
    await shot('hundred');
    await scroll(true);
    await expect.poll(top).toBeGreaterThan(0);
    await shot('down');
    for (let i = 0; i < 4; i++) await scroll(true);
    const at = await top();
    await shot('names');
    await scroll(false);
    await expect.poll(top).toBeLessThan(at);
    await shot('up');
    await close(true);

    await open();
    await reply('kills later');
    await expect(list).toContainText('Try again in a moment.');
    await expect(retry).toBeDisabled();
    await shot('later');
    await expect(retry).toBeEnabled({timeout:15000});
    await expect(list).toContainText('No answer came.');
    await shot('retry');
    expect(await requests()).toEqual(Array(5).fill('kills'));
    await push(retry, 0, 'retry');
    await expect(list).toHaveText('Loading…');
    await shot('trying-again');
    await reply(many);
    await expect(list.locator('.kill')).toHaveCount(100);
    expect(await top()).toBe(0);
    await shot('answer');
    await close(true);
    expect(await requests()).toEqual(Array(6).fill('kills'));
  });
});
