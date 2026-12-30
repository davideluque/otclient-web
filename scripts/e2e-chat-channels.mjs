/* global URL, window, localStorage, sessionStorage, document, getComputedStyle, getSelection, Event */
import { differentPixels } from './lib/pictures.mjs';
import { expect, test } from '@playwright/test';
import { fakeController, openMenu, press, select, tap } from './controller-flow.mjs';
import { mockAssets } from './mock-assets.mjs';

// Both mocks answer the channel list (0x97 → 0xAB), joins (0x98 → 0xAC),
// private conversations (0x9A → 0xAD), echo channel talk into the channel
// and answer a private message from its receiver ("echo: …").
const PROXY_76 = 'ws://127.0.0.1:18090';
const PROXY_860 = 'ws://127.0.0.1:28090';

function watchErrors(page) {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (/Unhandled opcode|dropped (corrupt frame|malformed packet)/i.test(message.text())) errors.push(message.text());
  });
  return errors;
}

async function login76(page, query = '') {
  for (const [name, body] of Object.entries(mockAssets)) {
    await page.route('**/assets/760/' + name, (route) => route.fulfill({ contentType: 'application/octet-stream', body }));
  }
  await page.goto(`/play.html?autologin=0&telemetry=0${query}&proxy=${PROXY_76}`);
}

async function enter76(page) {
  await page.getByLabel('Account number',{exact:true}).fill('1');
  await page.getByLabel('Password', { exact: true }).fill('1');
  await page.getByRole('button', { name: 'Log in' }).click();
  await page.getByRole('button', { name: /Trinity/ }).click();
  await expect(page.locator('.hud')).toBeVisible();
}

async function login860(page, tv = false) {
  if (tv) await page.addInitScript(fakeController);
  await page.route('**/assets/860/*', (route) => {
    const name = new URL(route.request().url()).pathname.split('/').pop();
    if (name === 'manifest.json') {
      return route.fulfill({ json: { files: { dat: 'Tibia.dat', spr: 'Tibia.spr', otb: 'items.otb' } } });
    }
    const body = mockAssets[name];
    return body ? route.fulfill({ contentType: 'application/octet-stream', body }) : route.fulfill({ status: 404 });
  });
  await page.goto(`/play.html?version=860&tv=${Number(tv)}&autologin=0&telemetry=0&proxy=${PROXY_860}`);
  if (tv) {
    await expect.poll(() => page.evaluate(() => window.padPolls)).toBeGreaterThan(0);
    await tap(page, 9);
  }
  await page.getByLabel('Account name',{exact:true}).fill('mockaccount');
  await page.getByLabel('Password', { exact: true }).fill('secret');
  await page.getByRole('button', { name: 'Log in' }).click();
  await page.getByRole('button', { name: /Trinity/ }).click();
  await expect(page.locator('.hud')).toBeVisible();
}

async function openFullChat(page) {
  await openMenu(page);
  await page.locator('.game-menu-pane').getByRole('button', { name: 'Chat', exact: true }).click();
  if (await page.locator('.quick-chat-expand').isVisible()) await page.locator('.quick-chat-expand').click(); // Without a controller it opens small.
  await expect(page.locator('.full-chat.open')).toBeVisible();
}

async function say(page, text) {
  await page.locator('.full-chat-input-row input').fill(text);
  await page.locator('.full-chat-input-row button').click();
}

/** Join `channel` from the list, talk in it, then leave it from its tab. */
async function joinTalkLeave(page, listed, channel, level = '') {
  const tabs = page.locator('.full-chat-tabs');
  await page.getByRole('button', { name: 'Channels' }).click();
  const picker = page.locator('.chat-channel-picker');
  await expect(picker.locator('.chat-channel-list button')).toHaveText(listed);
  await picker.getByRole('button', { name: channel, exact: true }).click();
  await expect(tabs.locator('[aria-pressed=true]')).toHaveText(channel);

  await say(page, `hello ${channel}`);
  await expect(page.locator('.full-chat-messages')).toContainText(`Trinity${level}: hello ${channel}`);

  await page.getByRole('button', { name: `Leave ${channel}` }).click();
  await expect(tabs.getByRole('button', { name: channel, exact: true })).toHaveCount(0);
  await expect(tabs.locator('[aria-pressed=true]')).toHaveText('Default');
}

async function privateConversation(page, level = '') {
  await page.getByRole('button', { name: 'New private chat' }).click();
  await page.getByLabel('Name of the player').fill('Bob');
  await page.getByRole('button', { name: 'Start private chat' }).click();
  await expect(page.locator('.full-chat-tabs [aria-pressed=true]')).toHaveText('Bob');
  await say(page, 'psst');
  const messages = page.locator('.full-chat-messages');
  await expect(messages).toContainText('You: psst');
  // The receiver's answer lands in the same tab.
  await expect(messages).toContainText(`Bob${level}: echo: psst`);
}

test('7.6: login tabs are joined, channels open from the list, private chat opens a tab', async ({ page }) => {
  const errors = watchErrors(page);
  await login76(page);
  await enter76(page);
  await openFullChat(page);
  // The login tabs are joined: the server's confirmation names them.
  await expect(page.locator('.full-chat-tabs')).toContainText('Game-Chat');
  await expect(page.locator('.full-chat-tabs [aria-pressed=true]')).toHaveText('Default');

  await joinTalkLeave(page, ['Game-Chat', 'Trade', 'RL-Chat', 'Help'], 'RL-Chat');
  await privateConversation(page);
  expect(errors).toEqual([]);
});

test('8.60: TFS channels open from the list instead of 7.6 tabs', async ({ page }) => {
  const errors = watchErrors(page);
  await login860(page);
  await openFullChat(page);
  await expect(page.locator('.full-chat-tabs button')).toHaveText(['Default', 'Server Log']);
  await page.locator('.full-chat-tabs').getByRole('button', { name: 'Server Log' }).click();
  await expect(page.locator('.full-chat-messages')).toContainText('Welcome to the 8.60 mock server.');
  await page.locator('.full-chat-tabs').getByRole('button', { name: 'Default' }).click();
  await expect(page.locator('.full-chat-messages')).not.toContainText('Welcome to the 8.60 mock server.');

  await joinTalkLeave(page, ['World Chat', 'English Chat', 'Advertising', 'Help'], 'World Chat', ' [8]');
  await privateConversation(page, ' [8]');
  expect(errors).toEqual([]);
});

test('controller: the D-pad reaches the channel list and Back closes it', async ({ page }) => {
  const errors = watchErrors(page);
  await page.addInitScript(fakeController);
  await login76(page, '&tv=1');
  await expect.poll(() => page.evaluate(() => window.padPolls)).toBeGreaterThan(0);
  await tap(page, 9);
  await enter76(page);

  await tap(page, 9);
  await select(page, '.game-menu-pane.open', 'Chat');
  await expect(page.locator('.full-chat.open')).toBeVisible();
  await select(page, '.full-chat', 'Channels');
  await expect(page.locator('.chat-channel-list button')).toHaveCount(4);
  await select(page, '.full-chat', 'Help');
  await expect(page.locator('.full-chat-tabs [aria-pressed=true]')).toHaveText('Help');

  await select(page, '.full-chat', 'Channels');
  await expect(page.locator('.chat-channel-picker')).toBeVisible();
  await tap(page, 1); // Back
  await expect(page.locator('.chat-channel-picker')).toHaveCount(0);
  await expect(page.locator('.full-chat.open')).toBeVisible();
  expect(errors).toEqual([]);
});

for (const [width, height] of [[1280, 720], [1920, 1080]]) {
  test('controller: tabs, a private chat by name and unread messages at ' + width, async ({ page }, info) => {
    test.setTimeout(180_000);
    const errors = watchErrors(page);
    await page.setViewportSize({ width, height });
    await page.addInitScript(fakeController);
    await page.addInitScript(() => localStorage.setItem('otclient.pad.phrases', JSON.stringify(['Follow me, please', 'Selling a sword, 90 gold', 'Anyone for a hunt? The bridge north of town is full of trolls again'])));
    await login76(page, '&tv=1');
    await expect.poll(() => page.evaluate(() => window.padPolls)).toBeGreaterThan(0);
    await tap(page, 9);
    await enter76(page);
    const tabs = page.locator('.full-chat-tabs'), active = tabs.locator('[aria-pressed=true]');
    const hints = page.locator('.full-chat .gp-hints');
    const shot = name => page.screenshot({ path: info.outputPath(name + '-' + width + '.png') });

    await tap(page, 9);
    await select(page, '.game-menu-pane.open', 'Chat');
    await expect(active).toBeFocused(); // The controller begins on the tabs.
    await expect(hints).toHaveText('□Private chat○Back✕Select');
    await tap(page, 5);
    await expect(active).toHaveText('Server Log');
    await expect(hints).not.toContainText('Close channel'); // It always stays, as Default does.
    await tap(page, 5);
    await expect(active).toHaveText('Game-Chat');
    await expect(active).toBeFocused();
    await expect(hints).toContainText('△Close channel');
    await tap(page, 5);
    await expect(active).toHaveText('Trade');
    await tap(page, 3);
    await expect(tabs).not.toContainText('Trade');
    await expect(active).toHaveText('Default');
    await tap(page, 4); // Nothing before the first tab.
    await expect(active).toHaveText('Default');
    await expect(active).toBeFocused();
    // The open tab is pressed in, with room before it and no square around it (#900).
    expect(await active.evaluate(el => {
      const style = getComputedStyle(el), badge = document.querySelector('.full-chat .gp-tabs > .gp-key').getBoundingClientRect();
      return [style.outlineStyle, el.getBoundingClientRect().left - badge.right > 12];
    })).toEqual(['none', true]);
    await shot('open-tab');
    for (let i = 0; i < 4 && await active.textContent() !== 'Help'; i++) await tap(page, 5);
    await expect(active).toHaveText('Help');
    // R1 stands at the right edge, in line with Send (#1004).
    const edge = selector => page.locator(selector).evaluate(el => el.getBoundingClientRect().right);
    expect(await edge('.full-chat .gp-tabs > button + .gp-key')).toBeCloseTo(await edge('.full-chat-input-row button'), 0);
    // R1 goes on to + and #, which wait for Cross.
    const plus = page.getByRole('button', { name: 'New private chat' }), channels = page.getByRole('button', { name: 'Channels' });
    await tap(page, 5);
    await expect(plus).toBeFocused();
    await shot('plus');
    await tap(page, 5);
    await expect(channels).toBeFocused();
    await tap(page, 5);
    await expect(channels).toBeFocused();
    await expect(page.locator('.pad-keyboard, .chat-channel-picker')).toHaveCount(0);
    await expect(active).toHaveText('Help');
    await tap(page, 4); await tap(page, 4);
    await expect(active).toBeFocused();
    await expect(active).toHaveText('Help');

    // Square: the keyboard opens at once, Circle leaves it and stays in the chat.
    await tap(page, 2);
    await expect(page.getByRole('dialog', { name: 'Name of the player' })).toBeVisible();
    await expect(page.locator('.pad-words')).toHaveCount(0);
    await shot('name');
    await tap(page, 1);
    await expect(page.locator('.pad-keyboard')).toHaveCount(0);
    await expect(page.locator('.full-chat-private')).toBeHidden();
    // The + tab does the same, reached with the arrows.
    await select(page, '.full-chat', 'New private chat');
    await select(page, '.pad-keyboard', 'b');
    await tap(page, 9);
    await expect(active).toHaveText('b');

    // The receiver answers while another tab is open. Quick words write the message, but never offered a name (#810).
    await select(page, '.full-chat', 'Message');
    await shot('words');
    await select(page, '.pad-keyboard', 'thanks');
    await select(page, '.pad-keyboard', 'Follow me, please');
    // Circle closes the keyboard and keeps the text, each tab has its own, and R2 sends (#901).
    const message = page.locator('.full-chat-input-row input');
    await tap(page, 1);
    await expect(page.locator('.pad-keyboard')).toHaveCount(0);
    await expect(message).toHaveValue('thanks Follow me, please');
    await expect(page.getByRole('button', { name: 'Send', exact: true })).toHaveText('SendR2');
    await shot('draft');
    await tap(page, 4);
    await expect(active).toHaveText('Help');
    await expect(message).toHaveValue('');
    await tap(page, 7); // Nothing to send here.
    await expect(page.locator('.full-chat-messages .msg')).toHaveCount(0);
    await tap(page, 5);
    await expect(active).toHaveText('b');
    await expect(message).toHaveValue('thanks Follow me, please');
    await tap(page, 7);
    await expect(page.locator('.full-chat-messages')).toContainText('You: thanks Follow me, please');
    await expect(message).toHaveValue('');
    // The keyboard sends as well.
    await select(page, '.full-chat', 'Message');
    await select(page, '.pad-keyboard', 'ok');
    await press(page, 6);
    await shot('symbols');
    await press(page, 6, false);
    await tap(page, 7);
    await expect(page.locator('.pad-keyboard')).toHaveCount(0);
    await expect(page.locator('.full-chat-messages')).toContainText('You: ok');
    // L2 brings back what was sent in this tab, and after the oldest one the field as it was (#1004).
    await expect(hints).toContainText('L2Earlier message');
    await tap(page, 6);
    await expect(message).toHaveValue('ok');
    await shot('earlier');
    for (const text of ['thanks Follow me, please', '']) { await tap(page, 6); await expect(message).toHaveValue(text); }
    // R2 held down sends the earlier message once, and never the half-written text that comes back after it.
    const write = text => message.evaluate((el, text) => { el.value = text; el.dispatchEvent(new Event('input')); }, text);
    await write('half a sen');
    await tap(page, 6);
    await expect(message).toHaveValue('ok');
    await press(page, 7);
    await expect(message).toHaveValue('half a sen');
    await page.waitForTimeout(1500);
    await press(page, 7, false);
    await expect(message).toHaveValue('half a sen');
    await expect(page.locator('.full-chat-messages .msg').filter({ hasText: 'echo: ok' })).toHaveCount(2);
    await expect(page.locator('.full-chat-messages')).not.toContainText('half a sen');
    await write('');
    await tap(page, 4);
    await expect(active).toHaveText('Help');
    await page.evaluate(() => {
      const say = (name, text) => window.jameraChat.manager.handleMessage({ senderName: name, messageType: 'privateFrom', text, timestamp: Date.now() });
      for (let i = 0; i < 12; i++) say('b', 'Are you there?');
      say('Sir Lancelot of the Lake', 'Hello!');
    });
    await expect(tabs.getByRole('button', { name: 'b, 12 unread' })).toHaveAttribute('data-unread', '12');
    await shot('tabs');
    await tap(page, 5);
    await expect(active).toHaveText('b');
    await expect(active).not.toHaveAttribute('data-unread', /./);
    // The right stick scrolls, and the line of hints says so. Reading further up is not disturbed (#1004).
    const list = page.locator('.full-chat-messages'), news = page.locator('.full-chat .gp-new');
    const hear = text => page.evaluate(text => window.jameraChat.manager.handleMessage({ senderName: 'b', messageType: 'privateFrom', text, timestamp: Date.now() }), text);
    const stick = value => page.evaluate(value => { window.testPad.axes[3] = value; }, value);
    for (let i = 0; i < 25; i++) await hear('Line ' + i);
    await expect(hints).toHaveText('L2Earlier messageRight stickScroll□Private chat○Back✕Select'); // The message field is still selected.
    expect(await hints.evaluate(el => el.firstElementChild.getBoundingClientRect().left >= el.getBoundingClientRect().left)).toBe(true);
    await stick(-1);
    await expect.poll(() => list.evaluate(el => el.scrollTop), { timeout: 30_000 }).toBe(0);
    await stick(0);
    await expect(news).toBeHidden();
    await hear('Are you still there?');
    await expect(news).toBeVisible();
    expect(await list.evaluate(el => el.scrollTop)).toBe(0);
    await shot('new-message');
    await stick(1);
    await expect(news).toBeHidden({ timeout: 30_000 });
    await stick(0);

    await tap(page, 1);
    await expect(page.locator('.full-chat')).toBeHidden();
    expect(errors).toEqual([]);
  });
}

for (const query of ['', '&tv=1']) {
  test('Shift and the arrows bring back earlier messages until the logout' + query, async ({ page }, info) => {
    const errors = watchErrors(page);
    await login76(page, query);
    await enter76(page);
    await openFullChat(page);
    const message = page.locator('.full-chat-input-row input'), earlier = page.locator('.full-chat .chat-earlier');
    await expect(earlier).toBeHidden();
    const size = await message.boundingBox();
    for (const text of ['hello there', 'hello there', 'anyone for a hunt?']) await say(page, text);
    expect(await message.boundingBox()).toEqual(size);
    await message.fill('half a sen');
    for (const [key, text] of [['Up', 'anyone for a hunt?'], ['Up', 'hello there'], ['Up', 'hello there'], ['Down', 'anyone for a hunt?'], ['Down', 'half a sen'], ['Down', 'half a sen']]) {
      await page.keyboard.press('Shift+Arrow' + key);
      await expect(message).toHaveValue(text);
      await expect(message).toBeFocused();
    }
    // A TV without a controller shows what a controller needs: no button for a mouse there.
    if (query) await page.keyboard.press('Shift+ArrowUp'); else await earlier.click();
    await expect(message).toHaveValue('anyone for a hunt?');
    await expect(message).toBeFocused();
    await page.screenshot({ path: info.outputPath('earlier-mouse' + (query && '-tv') + '.png') });
    // Enter held down, and pressed again quickly: the half-written text stays.
    await page.keyboard.down('Enter');
    for (let i = 0; i < 5; i++) await page.keyboard.down('Enter');
    await page.keyboard.up('Enter');
    await page.keyboard.press('Enter');
    await expect(message).toHaveValue('half a sen');
    await expect(page.locator('.full-chat-messages')).not.toContainText('half a sen');
    expect(await page.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage }))).not.toContain('anyone for a hunt');

    await page.keyboard.press('Escape');
    await expect(page.locator('.full-chat')).toBeHidden();
    await openMenu(page);
    await page.getByRole('button', { name: 'Log out', exact: true }).click();
    await expect(page.locator('.jamera-login')).toBeVisible();
    await page.getByRole('button', { name: /Trinity/ }).click();
    await expect(page.locator('.hud')).toBeVisible();
    await openFullChat(page);
    await expect(earlier).toBeHidden();
    await message.focus();
    await page.keyboard.press('Shift+ArrowUp');
    await expect(message).toHaveValue('half a sen');
    expect(errors).toEqual([]);
  });
}

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  test('a finger brings back an earlier message and goes to a new one', async ({ page }, info) => {
    const errors = watchErrors(page);
    await login76(page);
    await enter76(page);
    // Upright the chat is open from the start.
    const chat = page.locator('.quick-chat'), message = chat.locator('input'), earlier = chat.locator('.chat-earlier');
    await expect(earlier).toBeHidden();
    for (const text of ['hello there', 'anyone for a hunt?']) {
      await message.fill(text);
      await chat.getByRole('button', { name: 'Send message' }).tap();
    }
    await message.fill('half');
    const box = await earlier.boundingBox();
    expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(43.9);
    for (const text of ['anyone for a hunt?', 'hello there', 'half', 'anyone for a hunt?']) {
      await earlier.tap();
      await expect(message).toHaveValue(text);
      await expect(message).toBeFocused(); // The keyboard of the phone stays open.
    }
    await page.screenshot({ path: info.outputPath('earlier-phone.png') });

    const hear = text => page.evaluate(text => window.jameraChat.manager.handleMessage({ senderName: 'Ann', messageType: 'say', text, timestamp: Date.now() }), text);
    for (let i = 0; i < 40; i++) await hear('Line ' + i);
    const list = chat.locator('.quick-chat-messages'), news = chat.locator('.gp-new');
    await list.evaluate(el => { el.scrollTop = 0; });
    await hear('Are you still there?');
    await expect(news).toBeVisible();
    await page.screenshot({ path: info.outputPath('new-message-phone.png') });
    await news.tap();
    await expect(news).toBeHidden();
    expect(await list.evaluate(el => el.scrollHeight - el.scrollTop - el.clientHeight)).toBeLessThanOrEqual(2);

    // The large chat has the same text and the same button.
    // Upright its list of channels leads there.
    await chat.getByRole('button', { name: 'Channels', exact: true }).tap();
    const full = page.locator('.full-chat.open');
    await expect(full.locator('.chat-channel-picker')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(full.locator('.chat-channel-picker')).toHaveCount(0);
    await expect(full.locator('.full-chat-input-row input')).toHaveValue('anyone for a hunt?');
    await full.locator('.chat-earlier').tap();
    await expect(full.locator('.full-chat-input-row input')).toHaveValue('hello there');
    await page.screenshot({ path: info.outputPath('earlier-phone-large.png') });
    expect(errors).toEqual([]);
  });
});

for (const [width, height] of [[390, 844], [844, 390], [1440, 900]]) {
  const phone = width < 900;
  test.describe('small chat at ' + width + 'x' + height, () => {
    test.use({ viewport: { width, height }, hasTouch: phone, isMobile: phone });
    test('close a small chat tab with a hold or right click', async ({ page }, info) => {
      const errors = watchErrors(page);
      await login76(page, '&tv=0');
      await enter76(page);
      await expect(page.locator('.login-backdrop')).toHaveCount(0);
      if (phone && width > height) await page.locator('.chat-open-btn').tap();
      const chat = page.locator('.quick-chat.open'), tabs = chat.locator('.quick-chat-tabs');
      await expect(chat).toHaveClass(phone ? (width > height ? /landscape/ : /portrait/) : /strip/);
      const tab = name => tabs.getByRole('button', { name, exact: true });
      const game = tab('Game-Chat'), active = tabs.locator('.active'), sheet = page.locator('.action-sheet');
      const press = button => phone ? button.tap() : button.click();
      const cdp = phone ? await page.context().newCDPSession(page) : null;
      const touch = (type, point) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: point ? [point] : [] });
      async function middle(button) {
        await button.evaluate(el => el.scrollIntoView({ inline: 'center', block: 'nearest' }));
        const box = await button.boundingBox();
        return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
      }
      async function menu(button) {
        if (!phone) return button.click({ button: 'right' });
        await touch('touchStart', await middle(button));
        await page.waitForTimeout(650);
        await touch('touchEnd');
      }

      await press(game);
      await expect(active).toHaveText('Game-Chat');
      await expect(sheet).toHaveCount(0);
      if (phone) {
        const point = await middle(game), before = await tabs.evaluate(el => el.scrollLeft);
        await touch('touchStart', point);
        for (let i = 1; i <= 5; i++) await touch('touchMove', { x: point.x + i * 12, y: point.y });
        await page.waitForTimeout(650);
        await touch('touchEnd');
        expect(await tabs.evaluate(el => el.scrollLeft)).toBeLessThan(before);
      } else {
        const point = await middle(game);
        await page.mouse.move(point.x, point.y);
        await page.mouse.down({ button: 'right' });
        await page.mouse.move(point.x + 30, point.y);
        await page.mouse.up({ button: 'right' });
      }
      await expect(sheet).toHaveCount(0);
      await expect(active).toHaveText('Game-Chat');
      for (const name of ['Default', 'Server Log']) {
        await menu(tab(name));
        await expect(sheet).toHaveCount(0);
        await expect(active).toHaveText('Game-Chat');
      }

      await menu(game);
      await expect(sheet.locator('.gp-list button')).toHaveText(['Close channel']);
      await expect(sheet.locator('.gp-title')).toHaveText('Game-Chat');
      await expect(active).toHaveText('Game-Chat');
      expect(await page.evaluate(() => getSelection().toString())).toBe('');
      await page.screenshot({ path: info.outputPath('close-chat-tab-' + width + 'x' + height + '.png') });
      await press(sheet.getByRole('button', { name: 'Close channel', exact: true }));
      await expect(sheet).toHaveCount(0);
      await expect(game).toHaveCount(0);
      await expect(active).toHaveText('Default');
      expect(errors).toEqual([]);
    });
  });
}

for (const [width, height, tv = false] of [[1280, 720], [390, 844], [360, 640], [844, 390], [1920, 1080, true]]) {
  const phone = width < 900, computer = !phone && !tv;
  test.describe('Levels in chat at ' + width + 'x' + height, () => {
    test.use({ viewport: { width, height }, hasTouch: phone, isMobile: phone });
    test('the same lines with levels on, off and on again', async ({ page, browserName }, info) => {
      test.setTimeout(300_000);
      const errors = watchErrors(page);
      await login860(page, tv);
      await expect(page.locator('.login-backdrop')).toHaveCount(0, { timeout: 20_000 });
      await expect(page.locator('.game-message-overlay .answer')).toHaveCount(0);
      await page.evaluate(() => document.fonts.ready);
      const quick = page.locator('.quick-chat.open'), full = page.locator('.full-chat.open');
      const chat = page.locator('.chat-open-btn'), settings = page.locator('.settings-pane');
      const toggle = settings.getByRole('switch', { name: 'Levels in chat' });
      const speaker = 'Alexandriasilvermoonriver';
      let step = 0;
      const shot = name => page.screenshot({ path: info.outputPath('levels', String(++step).padStart(2, '0') + '-' + name + '.png') });
      const click = button => phone ? button.tap() : button.click();
      const cdp = phone && browserName === 'chromium' ? await page.context().newCDPSession(page) : null;

      async function fromMenu(name) {
        if (tv) await tap(page, 9); else await click(page.locator('.game-menu-btn'));
        const menu = page.locator('.game-menu-pane.open');
        await expect(menu).toBeVisible();
        await shot('menu');
        if (tv) await select(page, '.game-menu-pane.open', name);
        else await click(menu.getByRole('button', { name, exact: true }));
      }

      async function change(on) {
        await fromMenu('Settings');
        await expect(settings).toBeVisible();
        await shot('settings');
        if (tv) {
          await tap(page, 5);
          for (let i = 0; i < 20 && !await toggle.evaluate(el => el === document.activeElement); i++) await tap(page, 13);
          await expect(toggle).toBeFocused();
        } else {
          await click(settings.getByRole('tab', { name: 'Display' }));
          await toggle.scrollIntoViewIfNeeded();
        }
        await expect(toggle).toHaveAttribute('aria-checked', String(!on));
        await separate(toggle.locator('span'));
        await shot('display');
        if (tv) await press(page, 0);
        else {
          const choice = toggle.locator(on ? '.on' : '.off');
          const box = await choice.boundingBox();
          const point = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
          if (cdp) await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] });
          else if (phone) await choice.tap();
          else { await page.mouse.move(point.x, point.y); await page.mouse.down(); }
        }
        await shot('pressed');
        if (tv) await press(page, 0, false);
        else if (cdp) await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        else if (!phone) await page.mouse.up();
        await expect(toggle).toHaveAttribute('aria-checked', String(on));
        await expect(settings.locator('.settings-help')).toContainText('level');
        await separate(settings.locator('.settings-row.selected .gp-label,.settings-row.selected .settings-switch,.settings-help'));
        await shot(on ? 'on' : 'off');
        if (tv) await tap(page, 1); else await click(settings.locator('.gp-close'));
        await expect(settings).toBeHidden();
        await shot('settings-closed');
      }

      async function check(row, on) {
        await expect(row.locator('.sender')).toHaveText(speaker + (on ? ' [1234]:' : ':'), { useInnerText: true });
        expect(await row.evaluate(el => el.scrollWidth <= el.clientWidth + 1 && el.scrollHeight <= el.clientHeight + 1)).toBe(true);
        const level = row.locator('.sender-level');
        if (!on) return expect(level).toBeHidden();
        expect(await level.evaluate(el => {
          const style = getComputedStyle(el);
          return el.getClientRects().length === 1 && style.color === getComputedStyle(el.parentElement).color
            && Number(style.opacity) > 0 && Number(style.opacity) < 1;
        })).toBe(true);
      }

      /** Nothing lies over another. The list can still be rolling under a longer help text. */
      async function separate(items) {
        await expect(async () => {
          const boxes = [];
          for (const item of await items.all()) {
            const box = await item.boundingBox();
            expect(box).toBeTruthy();
            expect(box.x >= -1 && box.y >= -1 && box.x + box.width <= width + 1 && box.y + box.height <= height + 1).toBe(true);
            // Borders may touch.
            for (const other of boxes) expect(box.x > other.x + other.width - 2 || other.x > box.x + box.width - 2 ||
              box.y > other.y + other.height - 2 || other.y > box.y + box.height - 2).toBe(true);
            boxes.push(box);
          }
        }).toPass({ timeout: 5000 });
      }

      if (phone && await quick.isVisible()) await chat.tap();
      await page.evaluate(() => {
        const client = window.jameraClient;
        client.send(client.getProtocol().chat.buildSay('fixture chat levels'));
      });
      await page.waitForFunction(() => window.jameraChat.manager.latest?.text === 'Ready?');
      expect(await page.evaluate(() => window.jameraChat.manager.speechBubbles.map(b => b.senderName))).toContain(speaker);
      await shot('rest');
      let first, plain;
      for (const state of ['on', 'off', 'again']) {
        const on = state !== 'off';
        if (state !== 'on') {
          if (phone && height > width) await chat.tap();
          await change(on);
          if (await quick.isVisible()) {
            const last = quick.locator('.msg').last();
            await check(last, on);
            await expect(last).toBeInViewport({ ratio: 0.99 });
            if (phone) await chat.tap();
          }
        }
        if (computer) await quick.locator('.quick-chat-close').click();
        const preview = page.locator(computer ? '.strip-message' : '.chat-glance-msg').first();
        await expect(preview).toBeInViewport({ ratio: 0.99 });
        await check(preview, on);
        await shot(state + '-preview');
        if (computer) await quick.locator('.quick-chat-close').click();
        // The game keeps moving behind the preview. Compare just the chat when we come back.
        const resting = computer ? quick.locator('.quick-chat-messages') : page.locator('.chat-glance-stack');
        const picture = () => resting.screenshot({ style: 'canvas { visibility:hidden !important }' });
        const before = await picture();
        if (phone) await chat.tap();
        if (!tv) {
          await check(quick.locator('.msg').filter({ hasText: 'Meet me' }), on);
          await check(quick.locator('.msg').last(), on);
          await separate(quick.locator('.quick-chat-head,.quick-chat-messages,.quick-chat-input-row'));
          await shot(state + '-small');
        }
        if (tv || height > width) await fromMenu('Chat');
        else await click(quick.locator('.quick-chat-expand'));
        const log = full.locator('.full-chat-messages');
        await expect(log).toContainText(on ? 'Ann [23]: Hi!' : 'Ann: Hi!', { useInnerText: true });
        await check(log.locator('.msg').filter({ hasText: 'Meet me' }), on);
        expect(await log.evaluate(el => el.scrollHeight <= el.clientHeight + 1)).toBe(true);
        await separate(full.locator('.gp-tabs,.full-chat-messages,.full-chat-input-row'));
        await separate(log.locator('.msg'));
        await shot(state + '-full');
        if (state === 'on') {
          first = await log.screenshot();
          plain = await log.screenshot({ style: '.sender-level { display:none !important }' });
        } else expect(await differentPixels(page, on ? first : plain, await log.screenshot())).toBeLessThan(20);
        if (tv) await tap(page, 1); else await click(full.locator('.full-chat-close'));
        await expect(full).toBeHidden();
        await shot(state + '-closed');
        if (phone && await quick.isVisible()) { await chat.tap(); await shot(state + '-small-closed'); }
        if (phone) await expect(chat).toHaveAttribute('aria-pressed', 'false');
        // The browser smooths the quieter level a shade differently after another view was in front.
        expect(await differentPixels(page, before, await picture())).toBeLessThan(1000);
      }
      expect(errors).toEqual([]);
    });
  });
}
