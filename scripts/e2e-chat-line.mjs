/* global window, document, localStorage, Buffer */
import { expect, test } from '@playwright/test';
import { mockAssets } from './mock-assets.mjs';
import { differentPixels, hideMetricValues } from './lib/pictures.mjs';
import { waitForBounces } from './lib/pressBounce.mjs';

test.describe.configure({ mode: 'serial' });

for (const [width, height] of [[1280,720], [390,844], [844,390]]) test.describe(width + 'x' + height, () => {
  const touch = width < 900;
  test.use({ viewport: { width, height }, hasTouch: touch, isMobile: touch });

  test('write back from a line at the edge of the game', async ({ page, browserName }, info) => {
    test.setTimeout(180_000);
    const actions = [];
    let game;
    await page.routeWebSocket(/\/game(\?|$)/, route => {
      game = route;
      const server = route.connectToServer();
      route.onMessage(frame => {
        // Walking, moving or using a thing, speaking and attacking.
        const op = frame[2];
        if (op >= 0x64 && op <= 0x6d || [0x78,0x82,0x83,0x84,0x96,0xa1].includes(op)) actions.push(op);
        server.send(frame);
      });
    });
    await page.addInitScript(() => localStorage.removeItem('otclient.chat.upright'));
    for (const [file, body] of Object.entries(mockAssets)) await page.route('**/assets/760/' + file, route => route.fulfill({ body }));
    await page.goto('/play.html?tv=0&autologin=0&telemetry=0');
    const click = target => touch ? target.tap() : target.click();
    await page.getByLabel('Account number', { exact: true }).fill('1');
    await page.getByLabel('Password', { exact: true }).fill('mock');
    await click(page.getByRole('button', { name: 'Log in' }));
    await click(page.getByRole('button', { name: /Trinity/ }));
    await page.waitForFunction(() => window.jameraWorld?.tileRevision && window.jameraPixi?.stage.children.length);
    await expect(page.locator('.login-backdrop')).toHaveCount(0);
    await page.evaluate(() => document.fonts.ready);

    const chat = page.locator('.quick-chat'), field = chat.locator('input'), audience = chat.locator('.chat-audience');
    const preview = page.locator(touch ? '.chat-glance-stack' : '.strip-last');
    const row = preview.locator(touch ? '.chat-glance-msg .text' : '.strip-message').first(); // Over the world only the words can be pressed.
    const close = touch && height > width ? page.locator('.chat-open-btn') : chat.locator('.quick-chat-close');
    const finger = touch && browserName === 'chromium' ? await page.context().newCDPSession(page) : null;
    let step = 0;
    async function shot(name, pressed = false) {
      if (!pressed) await waitForBounces(page);
      return page.screenshot({ style: hideMetricValues, path: info.outputPath('final', String(++step).padStart(2, '0') + '-' + name + '.png') });
    }

    async function open(name, target, tab, destination, draft = '') {
      await expect(target).toBeVisible();
      await shot(name + '-rest');
      const box = await target.boundingBox();
      // The first word, where the finger presses a line: the coloured words of an NPC say themselves.
      const x = box.x + (target === preview ? box.width - 6 : touch ? 12 : box.width / 2);
      const y = box.y + (touch ? 10 : box.height / 2);
      expect(await target.evaluate((el, [x, y]) => el.contains(document.elementFromPoint(x, y)), [x, y])).toBe(true);
      const before = actions.length;
      if (finger) await finger.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
      else if (touch) await page.touchscreen.tap(x, y);
      else { await page.mouse.move(x, y); await page.mouse.down(); }
      await shot(name + '-pressed', true);
      if (finger) await finger.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      else if (!touch) await page.mouse.up();
      await expect(field).toBeFocused();
      await expect(chat.locator('.quick-chat-tabs .active')).toHaveText(tab);
      await expect(audience).toHaveText(destination);
      await expect(field).toHaveValue(draft);
      await shot(name + '-open');
      expect(actions.slice(before)).toEqual([]);
      expect(await chat.evaluate(chat => {
        const [label, input, send] = ['.chat-audience', 'input', '.quick-chat-input-row button'].map(s => chat.querySelector(s));
        const [a, b, c] = [label, input, send].map(el => el.getBoundingClientRect());
        return label.scrollWidth <= label.clientWidth && label.scrollHeight <= label.clientHeight &&
          a.right <= b.left && b.right <= c.left && a.bottom > b.top && a.top < b.bottom && b.width > 60;
      })).toBe(true);
    }

    async function hide(name) {
      await click(close);
      await expect(field).toBeHidden();
      await expect(field).not.toBeFocused();
      await expect(page.locator('.chat-open-btn')).toHaveAttribute('aria-pressed', 'false');
      await expect(chat.locator('.strip-mode.writing')).toHaveCount(0);
      return shot(name + '-closed');
    }

    // Feed the mock's game connection a few lines from other speakers and channels.
    const string = text => [text.length, 0, ...Buffer.from(text)];
    const incoming = (...bytes) => game.send(Buffer.from([bytes.length & 255, bytes.length >> 8, ...bytes]));
    const say = words => page.evaluate(words => {
      const client = window.jameraClient;
      client.send(client.getProtocol().chat.buildSay(words));
    }, words);
    if (!touch) await hide('strip');
    await expect(page.locator('.game-message-overlay .answer')).toHaveCount(0);
    incoming(0xb4, 0x14, ...string('The gates are open.'));
    await expect(row).toContainText('The gates');
    await open('server', row, 'Server Log', 'Nearby');
    const first = await hide('server');
    await open('again', row, 'Server Log', 'Nearby');
    const second = await hide('again');
    expect(await differentPixels(page, first, second)).toBeLessThan(30);

    await say('Meet here');
    await expect(row).toContainText('Meet here');
    if (!touch) {
      await open('empty', preview, 'Server Log', 'Nearby');
      await hide('empty');
    }
    await open('nearby', row, 'Default', 'Nearby');
    await page.keyboard.type('half a sentence');
    await expect(audience).toBeVisible();
    await shot('nearby-writing');
    await hide('nearby');

    incoming(0xaa, ...string('Anna'), 4, ...string('Coming?'));
    await expect(row).toContainText('Coming?');
    await open('private', row, 'Anna', 'To Anna');
    await page.keyboard.type('just for you');
    await expect(audience).toHaveText('To Anna');
    await shot('private-writing');
    await hide('private');
    if (touch) {
      // Beside the words the press belongs to what lies below, and the phone keeps the lines of the open tab.
      const box = await preview.boundingBox();
      await page.touchscreen.tap(box.x + box.width - 4, box.y + box.height - 6);
      await page.waitForTimeout(300);
      await expect(field).toBeHidden();
      await click(page.locator('.chat-open-btn'));
      await click(chat.locator('.quick-chat-tabs button', { hasText: 'Default' }));
      await hide('default');
    }
    await say('Meet at the bridge');
    await expect(row).toContainText('Meet at the bridge');
    await open('draft', row, 'Default', 'Nearby', 'half a sentence');
    await hide('draft');

    await say('fixture npc');
    await page.waitForFunction(() => window.jameraChat.manager.talk.near.length);
    await say('hi');
    await expect(row).toContainText('Hello, Trinity');
    await open('npc', row, 'NPCs', 'To NPC · aloud');
    await hide('npc');
    await say('job');
    await expect(row).toContainText('job');
    await open('to-npc', row, 'NPCs', 'To NPC · aloud');
    await page.keyboard.type('balance');
    await shot('npc-writing');
    await say('no');
    await page.waitForFunction(() => !window.jameraChat.manager.talk.near.length);
    const before = actions.length;
    await click(chat.locator('.quick-chat-input-row button'));
    await expect(page.locator('.game-message-overlay .answer')).toHaveText('No NPC is close enough.');
    await expect(field).toHaveValue('balance');
    await shot('npc-too-far');
    expect(actions).toHaveLength(before);
    await hide('to-npc');

    for (const [id, name] of [[1,'Party'], [0,'Guild'], [5,'Trade']]) {
      incoming(0xac, id, 0, ...string(name));
      // The phone previews the chosen conversation. The folded computer strip shows the last line of any tab.
      await page.waitForFunction(name => window.jameraChat.manager.channelList.some(tab => tab.name === name), name);
      if (touch) await page.evaluate(name => {
        const manager = window.jameraChat.manager;
        manager.setActiveChannel(manager.channelList.find(tab => tab.name === name).id);
      }, name);
      incoming(0xaa, ...string('Anna'), 5, id, 0, ...string('Hello ' + name));
      await expect(row).toContainText('Hello ' + name);
      if (!touch && name === 'Party') {
        incoming(0xb3, id, 0);
        await page.waitForFunction(id => !window.jameraChat.manager.getChannel(id), id);
        await open('rejoin', row, name, 'Joining Party…');
        await page.keyboard.type('wait for me');
        const before = actions.length;
        await click(chat.locator('.quick-chat-input-row button'));
        await expect(field).toHaveValue('wait for me');
        await shot('waiting');
        incoming(0xac, id, 0, ...string(name));
        await expect(audience).toHaveText(name);
        await expect(field).toHaveValue('wait for me');
        await shot('joined');
        expect(actions).toHaveLength(before);
      } else await open(name, row, name, name);
      await hide(name);
    }

    if (touch && width > height) {
      const box = await row.boundingBox();
      await page.evaluate(() => document.documentElement.classList.add('chat-fades'));
      await expect(preview).toHaveCSS('visibility', 'hidden', { timeout: 12_000 });
      expect(await page.evaluate(([x,y]) => document.elementFromPoint(x,y) === window.jameraPixi.canvas,
        [box.x + box.width / 2, box.y + box.height / 2])).toBe(true);
      await shot('faded');
    }
  });
});
