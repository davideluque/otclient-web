import { expect, test } from '@playwright/test';
import { fakeController, press, tap, tapStick } from './controller-flow.mjs';
import { mockAssets } from './mock-assets.mjs';

test('walking out of sight removes monsters from the open Battle list', async ({page}) => {
  await page.setViewportSize({width:1280,height:720});
  await page.addInitScript(fakeController);
  // The wire observation remains independent of the fake controller’s frame reader.
  const clearText = 'Target 0';
  const attacks = [];
  let rawClear = false;
  page.on('websocket', socket => {
    if (!new URL(socket.url()).pathname.endsWith('/game')) return;
    socket.on('framesent', ({payload}) => {
      if (Buffer.isBuffer(payload) && payload.length === 7 && payload[2] === 0xa1)
        attacks.push(payload.readUInt32LE(3));
    });
    let tail = Buffer.alloc(0);
    socket.on('framereceived', ({payload}) => {
      if (!Buffer.isBuffer(payload)) return;
      const bytes = Buffer.concat([tail, payload]);
      if (bytes.includes(clearText)) rawClear = true;
      tail = Buffer.from(bytes.subarray(1 - clearText.length));
    });
  });
  for (const [name, body] of Object.entries(mockAssets)) {
    await page.route('**/assets/760/' + name, route => route.fulfill({body}));
  }
  await page.goto('/jamera.html?tv=1&autologin=0&telemetry=0&proxy=ws://127.0.0.1:18090');
  await page.getByLabel('Account number').fill('62101');
  await page.getByLabel('Password', {exact:true}).fill('1');
  await page.getByRole('button', {name:'Log in'}).click();
  await page.getByRole('button', {name:/Trinity/}).click();
  await page.locator('.game-menu-btn').click();
  await page.getByRole('button', {name:'Battle', exact:true}).click();
  const rat = page.locator('.battle-list').getByText('Rat', {exact:true});
  await expect(rat).toBeVisible();
  await tap(page, 11); // wake the pad before issuing the target command
  await tapStick(page, 10);
  await expect.poll(() => page.evaluate(() => window.mockReplies.messages.some(m => m.includes('Target 1073741825')))).toBe(true);
  const beforeWalk = await page.evaluate(() => window.mockReplies.messages.length);
  await press(page, 15);
  try {
    await page.waitForFunction(() => window.jameraWorld.playerX >= 109);
  } finally {
    await press(page, 15, false);
  }
  await expect(rat).toHaveCount(0);
  await expect.poll(() => attacks).toEqual([0x40000001, 0]);
  await expect.poll(() => rawClear).toBe(true);
  await expect.poll(() => page.evaluate(start => window.mockReplies.messages.slice(start)
    .filter(message => message === 'Battle updated' || message === 'Target 0'), beforeWalk))
    .toEqual(['Battle updated', 'Target 0']);
  await expect(page.locator('.battle-list')).toBeVisible();
});
