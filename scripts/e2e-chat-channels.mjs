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
  await page.goto(`/jamera.html?autologin=0&telemetry=0${query}&proxy=${PROXY_76}`);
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
  await page.goto(`/jamera.html?version=860&autologin=0&telemetry=0&proxy=${PROXY_860}`);
  await page.getByLabel('Account name',{exact:true}).fill('mockaccount');
  await page.getByLabel('Password', { exact: true }).fill('secret');
  await page.getByRole('button', { name: 'Log in' }).click();
  await page.getByRole('button', { name: /Trinity/ }).click();
  await expect(page.locator('.hud')).toBeVisible();
}

async function openFullChat(page) {
  await openMenu(page);
  await page.locator('.game-menu-pane').getByRole('button', { name: 'Chat', exact: true }).click();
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
    await page.addInitScript(() => localStorage.setItem('jamera.pad.phrases', JSON.stringify(['Follow me, please', 'Selling a sword, 90 gold', 'Anyone for a hunt? The bridge north of town is full of trolls again'])));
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

    await tap(page, 1);
    await expect(page.locator('.full-chat')).toBeHidden();
    expect(errors).toEqual([]);
  });
}
