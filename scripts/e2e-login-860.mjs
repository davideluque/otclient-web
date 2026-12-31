import { expect, test } from '@playwright/test';
import { mockAssets } from './mock-assets.mjs';

// The 8.60 mock (MOCK_PROTOCOL=860) sits behind its own proxy; see playwright.config.mjs.
const PROXY_860 = 'ws://127.0.0.1:28090';

test('8.60: log in by account name, enter the game, walk and chat', async ({ page }, testInfo) => {
  const errors = [];
  const consoleLog = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    consoleLog.push(message.type() + ': ' + message.text());
    if (/Unhandled opcode|dropped (corrupt frame|malformed packet)/i.test(message.text())) errors.push(message.text());
  });

  // No 8.60 Tibia.dat/.spr exist in the repo; the mock world only uses the ids
  // the small mock fixtures define, so serve those as the 8.60 asset set.
  await page.route('**/assets/860/*', (route) => {
    const name = new URL(route.request().url()).pathname.split('/').pop();
    if (name === 'manifest.json') {
      return route.fulfill({ json: { files: { dat: 'Tibia.dat', spr: 'Tibia.spr', otb: 'items.otb' } } });
    }
    const body = mockAssets[name];
    return body ? route.fulfill({ contentType: 'application/octet-stream', body }) : route.fulfill({ status: 404 });
  });

  try {
    await page.goto('/play.html?version=860&autologin=0&telemetry=0&proxy=' + PROXY_860);
    const account = page.getByLabel('Account name',{exact:true});
    await expect(account).toHaveAttribute('type', 'text');
    await expect(account).toHaveAttribute('inputmode', 'text');
    await account.fill('mockaccount');
    await page.getByLabel('Password', { exact: true }).fill('secret');
    await page.getByRole('button', { name: 'Log in' }).click();
    const character = page.getByRole('button', { name: /Trinity/ });
    await expect(character).toBeVisible();
    await character.click();

    await page.waitForFunction(() => window.jameraWorld?.tileRevision > 0 && window.jameraPixi?.stage.children.length > 0);
    const initial = await page.evaluate(() => {
      const w = window.jameraWorld;
      return {
        position: [w.playerX, w.playerY, w.playerZ],
        tiles: Array.from(w.tilesInRegion(80, 80, 120, 120, 7)).length,
        self: w.getCreature(w.playerCreatureId)?.name,
        names: w.getAllCreatures().map((c) => c.name),
      };
    });
    expect(initial.position).toEqual([100, 100, 7]);
    expect(initial.tiles).toBe(18 * 14);
    expect(initial.self).toBe('Trinity');
    expect(initial.names).toEqual(expect.arrayContaining(['Other player', 'Rat', 'Wolf']));
    // U32 health/mana from the 8.60 stats packet.
    await expect(page.locator('.hud')).toContainText('150 / 185');
    await expect(page.locator('.hud')).toContainText('35 / 90');

    await page.keyboard.down('ArrowRight');
    try {
      await page.waitForFunction(() => window.jameraWorld.playerX > 100);
    } finally {
      await page.keyboard.up('ArrowRight');
    }
    expect(await page.evaluate(() => {
      const w = window.jameraWorld;
      const self = w.getCreature(w.playerCreatureId);
      return [self.x === w.playerX, w.playerY, Array.from(w.tilesInRegion(80, 80, 130, 120, 7)).length >= 18 * 14];
    })).toEqual([true, 100, true]);

    const text = 'hello 8.60 world';
    await page.keyboard.press('Enter');
    const chat = page.getByRole('region', { name: 'Quick chat' });
    await expect(chat.getByRole('textbox', { name: 'Chat message' })).toBeFocused();
    await page.keyboard.type(text);
    await chat.getByRole('button', { name: 'Send message' }).click();
    await expect(chat.getByText(text, { exact: true })).toBeVisible();
    // The echo is the server's 0xAA (statement id, level, class, position), not a local copy.
    await page.waitForFunction((expected) =>
      window.jameraChat.manager.speechBubbles.some((bubble) => bubble.senderName === 'Trinity' && bubble.text.split('\n').includes(expected)), text);

    await page.screenshot({ path: testInfo.outputPath('world-860.png') });
    await page.keyboard.press('Escape');
    await page.locator('.game-menu-btn').click();
    await page.getByRole('button', { name: 'Log out', exact: true }).click();
    await expect(page.locator('.jamera-login')).toBeVisible();
    expect(errors).toEqual([]);
  } catch (error) {
    console.error(consoleLog.slice(-30).join('\n'), errors);
    throw error;
  }
});

test('8.60: a refused account name shows the server message', async ({ page }) => {
  await page.goto('/play.html?version=860&autologin=0&telemetry=0&proxy=' + PROXY_860);
  await page.getByLabel('Account name',{exact:true}).fill('refused');
  await page.getByLabel('Password', { exact: true }).fill('secret');
  await page.getByRole('button', { name: 'Log in' }).click();
  await expect(page.getByText('Account name or password is not correct.')).toBeVisible();
});

for (const { version, account, message } of [
  { version: '860-canary', account: 'canary-refused', message: 'Username or password is not correct.' },
  { version: '860', account: 'blocked', message: 'Too many failed login attempts. Please try again later. Wait about 5 minutes.' },
]) {
  test(`${version}: "${message}" stays on the form without another try`, async ({ page }) => {
    let logins = 0;
    page.on('websocket', (socket) => { if (new URL(socket.url()).pathname === '/login') logins++; });
    await page.goto(`/play.html?version=${version}&autologin=0&telemetry=0&proxy=${PROXY_860}`);
    await page.getByLabel('Account name', { exact: true }).fill(account);
    await page.getByLabel('Password', { exact: true }).fill('secret');
    await page.getByRole('button', { name: 'Log in' }).click();
    await expect(page.getByText(message, { exact: true })).toBeVisible();
    await page.waitForTimeout(3000); // After a lost connection the next tries start at once and after a second.
    await expect(page.getByLabel('Password', { exact: true })).toBeVisible();
    await expect(page.getByText('Cannot reach the server')).toBeHidden();
    expect(logins).toBe(1);
  });
}

async function play(page) {
  await page.route('**/assets/860/*', (route) => {
    const name = new URL(route.request().url()).pathname.split('/').pop();
    if (name === 'manifest.json') {
      return route.fulfill({ json: { files: { dat: 'Tibia.dat', spr: 'Tibia.spr', otb: 'items.otb' } } });
    }
    const body = mockAssets[name];
    return body ? route.fulfill({ contentType: 'application/octet-stream', body }) : route.fulfill({ status: 404 });
  });
  await page.goto('/play.html?version=860&autologin=0&telemetry=0&proxy=' + PROXY_860);
  await page.getByLabel('Account name',{exact:true}).fill('mockaccount');
  await page.getByLabel('Password', { exact: true }).fill('secret');
  await page.getByRole('button', { name: 'Log in' }).click();
  await page.getByRole('button', { name: /Trinity/ }).click();
  await page.waitForFunction(() => window.jameraWorld?.tileRevision > 0);

  const say = async (text) => {
    await page.keyboard.press('Enter');
    const chat = page.getByRole('region', { name: 'Quick chat' });
    await chat.getByRole('textbox', { name: 'Chat message' }).fill(text);
    await chat.getByRole('button', { name: 'Send message' }).click();
    await page.keyboard.press('Escape');
  };
  return say;
}

test('Loot nearby follows bodies, and Alt + Q also works out of reach', async ({ page }) => {
  const say = await play(page);
  const row = page.locator('.combat-buttons');
  const loot = row.getByRole('button', { name: 'Loot nearby', exact: true });
  const chase = row.locator('.chase'), hand = row.locator('.secure');
  await expect(hand).toBeVisible();
  await expect(loot).toBeHidden();
  const before = await hand.boundingBox();
  await say('fixture body');
  await expect(loot).toBeVisible();
  await expect(loot).not.toHaveAttribute('aria-pressed');
  expect((await hand.boundingBox()).x).toBe(before.x);
  expect((await loot.boundingBox()).x).toBeGreaterThan(before.x);
  const answer = page.locator('.game-message-overlay').getByText('You took the loot from nearby bodies.');
  await loot.click();
  await expect(answer).toBeVisible();

  for (const [width, height] of [[390, 844], [844, 390]]) {
    await page.setViewportSize({ width, height });
    await expect.poll(async () => {
      const bag = await loot.boundingBox(), left = await chase.boundingBox(), right = await hand.boundingBox();
      return bag && left && right && bag.width === 44 && bag.height === 44 && bag.y === left.y && bag.x < left.x;
    // Without a graphics card the first picture of the new squares can hold up the change of size.
    }, { timeout: 15000 }).toBe(true);
  }
  await page.keyboard.down('ArrowRight');
  try {
    await page.waitForFunction(() => window.jameraWorld.playerX >= 102);
    await expect(loot).toBeHidden();
  } finally {
    await page.keyboard.up('ArrowRight');
  }
  await expect(answer).toBeHidden();
  await page.keyboard.press('Alt+KeyQ');
  await expect(answer).toBeVisible();
});

test('8.60: invite, share experience as leader, and leave from the Battle list', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (/Unhandled opcode|dropped (corrupt frame|malformed packet)/i.test(message.text())) errors.push(message.text());
  });
  const say = await play(page);
  await page.locator('.game-menu-btn').click();
  await page.getByRole('button', { name: 'Battle', exact: true }).click();
  const player = page.locator('.battle-list button.entry').filter({ hasText: 'Other player' });
  await expect(player).toBeVisible();
  const markers = player.locator('.markers');
  const sharedExp = page.locator('.battle-list .shared-exp');
  const leave = page.locator('.battle-list .leave-party');
  const selfSharedExp = () => page.evaluate(() => {
    const w = window.jameraWorld;
    const self = w.getCreature(w.playerCreatureId);
    return [self.shield, self.sharedExp ?? null];
  });

  await expect(sharedExp).toBeHidden();
  await player.click({ button: 'right' });
  await page.locator('.action-sheet button', { hasText: 'Invite to party' }).click();
  await expect(markers).toHaveText('⛨ Invited');
  // Inviting founds the party with us as leader: the 8.60 switch appears.
  await expect(sharedExp).toHaveText('Enable shared experience');

  await say('fixture party accept');
  await expect(markers).toHaveText('⛨ Member');
  await sharedExp.click();
  await expect(markers).toHaveText('⛨ Member (shared exp)');
  await expect(sharedExp).toHaveText('Disable shared experience');
  expect(await selfSharedExp()).toEqual(['Leader', 'Active']);

  await sharedExp.click();
  await expect(markers).toHaveText('⛨ Member');
  await expect(sharedExp).toHaveText('Enable shared experience');
  expect(await selfSharedExp()).toEqual(['Leader', null]);

  await leave.click();
  await expect(markers).toHaveCount(0);
  await expect(leave).toBeHidden();
  await expect(sharedExp).toBeHidden();
  expect(errors).toEqual([]);
});
