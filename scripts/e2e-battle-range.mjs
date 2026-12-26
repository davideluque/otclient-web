import { expect, test } from '@playwright/test';
import { fakeController, openMenu, press, tap, tapStick } from './controller-flow.mjs';
import { mockAssets } from './mock-assets.mjs';

test('the controller probe waits for complete frames and keeps each game socket separate', async ({page}) => {
  await page.evaluate(() => {
    window.WebSocket = class extends EventTarget {};
  });
  await page.evaluate(fakeController);
  const samples = await page.evaluate(() => {
    const first = new WebSocket('ws://localhost/game');
    const second = new WebSocket('ws://localhost/game');
    function deliver(socket, bytes) {
      socket.dispatchEvent(new MessageEvent('message', {data:Uint8Array.from(bytes).buffer}));
    }
    function sample() {
      return {east:window.mockReplies.east, messages:window.mockReplies.messages.slice()};
    }
    // A one-byte header, a body split after its text length, then a second complete frame.
    deliver(first, [6]);
    deliver(first, [0, 0xb4, 0x11, 2, 0, 79]);
    const partial = sample();
    deliver(second, [1, 0, 0x66]);
    const independent = sample();
    deliver(first, [75, 1, 0, 0x66]);
    return [partial, independent, sample()];
  });
  expect(samples).toEqual([
    {east:0, messages:[]}, {east:1, messages:[]}, {east:2, messages:['OK']},
  ]);
});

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
  await page.getByLabel('Account number',{exact:true}).fill('62101');
  await page.getByLabel('Password', {exact:true}).fill('1');
  await page.getByRole('button', {name:'Log in'}).click();
  await page.getByRole('button', {name:/Trinity/}).click();
  await openMenu(page);
  await page.getByRole('button', {name:'Battle', exact:true}).click();
  const rat = page.locator('.battle-list').getByText('Rat', {exact:true});
  await expect(rat).toBeVisible();
  await tap(page, 4); // L1 alone does nothing: wake the pad before issuing the target command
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
