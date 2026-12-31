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

for (const [layout, width, height, touch] of [
  ['upright',390,844,true], ['sideways',844,390,true], ['desktop',1920,1080,false], ['TV',1280,720,false],
]) test.describe(layout, () => {
  test.use({viewport:{width,height}, hasTouch:touch, isMobile:touch});

  test('Battle at the edge of the picture', async ({page,context}, info) => {
    for (const [file,body] of Object.entries(mockAssets))
      await page.route('**/assets/760/' + file, route => route.fulfill({body}));
    await page.goto('/play.html?autologin=0&telemetry=0&tv=' + Number(layout === 'TV'));
    const choose = button => touch ? button.tap() : button.click();
    await page.getByLabel('Account number',{exact:true}).fill('1');
    await page.getByLabel('Password',{exact:true}).fill('mock');
    await choose(page.getByRole('button',{name:'Log in'}));
    await choose(page.getByRole('button',{name:/Trinity/}));
    await page.waitForFunction(() => window.jameraPixi?.stage.children.length && !document.querySelector('.login-backdrop'));
    const shot = step => page.screenshot({path:info.outputPath(step + '.png')});
    const menu = page.locator('.game-menu-btn'), battle = page.getByRole('button',{name:'Battle',exact:true});
    const list = page.locator('.battle-list'), rat = list.locator('.entry').filter({hasText:'Rat'});
    const cdp = touch ? await context.newCDPSession(page) : null;
    async function toggle(open, step) {
      await choose(menu);
      await expect(battle).toHaveAttribute('aria-pressed',String(!open));
      await battle.scrollIntoViewIfNeeded();
      const box = await battle.boundingBox(), point = {x:box.x + box.width / 2, y:box.y + box.height / 2};
      if (cdp) await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[point]});
      else { await page.mouse.move(point.x,point.y); await page.mouse.down(); }
      await shot(step + '-pressed');
      if (cdp) await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
      else await page.mouse.up();
      await expect(list).toBeVisible({visible:open});
      await shot(step);
    }
    // Both stay in the server window. The other player leaves the list even when the Rat is the target.
    const other = list.locator('.entry').filter({hasText:'Other player'});
    const move = dx => page.evaluate(dx => {
      const world = window.jameraWorld;
      for (const id of [0x40000001,0x10000002]) {
        const creature = world.getCreature(id);
        creature.x = world.playerX + dx;
        creature.lastMoveAt = performance.now();
      }
      world.creatureRevision++;
      world.onChange();
    },dx);
    if (layout === 'desktop') {
      await expect(page.locator('.side-right .battle-list')).toBeVisible();
      await shot('0-start');
      await toggle(false,'0-closed');
    }
    await expect(list).toBeHidden();
    await shot('0-rest');
    const before = await menu.screenshot();
    for (const round of [1,2]) {
      await toggle(true,round + '-open');
      await expect(rat).toBeVisible();
      await expect(other).toHaveCount(1);
      await expect(list.locator('.targeted,.followed,.marked')).toHaveCount(0);
      expect(await list.evaluate(el => {
        const a = el.getBoundingClientRect();
        return [...document.querySelectorAll('.minimap,.hud-bar,.game-menu-btn,.quick-chat.open,.touch-attack,.combat-buttons button')].filter(other => {
          const b = other.getBoundingClientRect();
          return b.width && a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
        }).map(other => other.className);
      })).toEqual([]);
      if (round === 2) {
        await choose(rat);
        await expect(rat).toHaveClass(/targeted/);
        await shot('2-attacking');
      }
      await move((round === 1 ? -1 : 1) * (layout === 'upright' ? 6 : 8));
      await expect(other).toHaveCount(0);
      if (round === 2) {
        await expect(rat).toHaveClass(/targeted/);
        await shot('2-target-outside');
        await choose(rat);
      }
      await expect(rat).toHaveCount(0);
      await shot(round + '-outside');
      await move(0);
      await expect(rat).toBeVisible();
      await expect(list.locator('.targeted,.followed,.marked')).toHaveCount(0);
      await shot(round + '-back');
      await toggle(false,round + '-closed');
      expect((await menu.screenshot()).equals(before)).toBe(true);
    }
  });
});

test('walking out of sight removes monsters from the open Battle list', async ({page},info) => {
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
  await page.goto('/play.html?tv=1&autologin=0&telemetry=0&proxy=ws://127.0.0.1:18090');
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
  await page.screenshot({path:info.outputPath('controller-target.png')});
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
  await page.screenshot({path:info.outputPath('controller-gone.png')});
});
