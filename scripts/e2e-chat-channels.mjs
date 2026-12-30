/* global URL, window, localStorage, sessionStorage, document, getComputedStyle, getSelection, Event */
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

async function login860(page) {
  await page.route('**/assets/860/*', (route) => {
    const name = new URL(route.request().url()).pathname.split('/').pop();
    if (name === 'manifest.json') {
      return route.fulfill({ json: { files: { dat: 'Tibia.dat', spr: 'Tibia.spr', otb: 'items.otb' } } });
    }
    const body = mockAssets[name];
    return body ? route.fulfill({ contentType: 'application/octet-stream', body }) : route.fulfill({ status: 404 });
  });
  await page.goto(`/play.html?version=860&autologin=0&telemetry=0&proxy=${PROXY_860}`);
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
async function joinTalkLeave(page, listed, channel) {
  const tabs = page.locator('.full-chat-tabs');
  await page.getByRole('button', { name: 'Channels' }).click();
  const picker = page.locator('.chat-channel-picker');
  await expect(picker.locator('.chat-channel-list button')).toHaveText(listed);
  await picker.getByRole('button', { name: channel, exact: true }).click();
  await expect(tabs.locator('[aria-pressed=true]')).toHaveText(channel);

  await say(page, `hello ${channel}`);
  await expect(page.locator('.full-chat-messages')).toContainText(`Trinity: hello ${channel}`);

  await page.getByRole('button', { name: `Leave ${channel}` }).click();
  await expect(tabs.getByRole('button', { name: channel, exact: true })).toHaveCount(0);
  await expect(tabs.locator('[aria-pressed=true]')).toHaveText('Default');
}

async function privateConversation(page) {
  await page.getByRole('button', { name: 'New private chat' }).click();
  await page.getByLabel('Name of the player').fill('Bob');
  await page.getByRole('button', { name: 'Start private chat' }).click();
  await expect(page.locator('.full-chat-tabs [aria-pressed=true]')).toHaveText('Bob');
  await say(page, 'psst');
  const messages = page.locator('.full-chat-messages');
  await expect(messages).toContainText('You: psst');
  // The receiver's answer lands in the same tab.
  await expect(messages).toContainText('Bob: echo: psst');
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

  await joinTalkLeave(page, ['World Chat', 'English Chat', 'Advertising', 'Help'], 'World Chat');
  await privateConversation(page);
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
