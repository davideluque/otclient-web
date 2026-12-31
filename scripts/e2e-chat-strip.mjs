import { expectThreeLines } from './lib/chat.mjs';
import { expect, test } from '@playwright/test';
import { mockAssets } from './mock-assets.mjs';
import { saveHotkeys } from './controller-flow.mjs';

const playing = 'Hotkeys on · Enter to chat', writing = 'Chat on · Esc for hotkeys';

async function enter(page) {
  await page.getByLabel('Account number',{exact:true}).fill('1');
  await page.getByLabel('Password',{exact:true}).fill('mock');
  await page.getByRole('button',{name:'Log in'}).click();
  await page.getByRole('button',{name:/Trinity/}).click();
  await page.waitForFunction(() => window.jameraWorld?.tileRevision && window.jameraPixi?.stage.children.length);
  await expect(page.locator('.login-backdrop')).toHaveCount(0);
  await page.evaluate(() => document.fonts.ready);
}

async function start(page, width, height) {
  await page.setViewportSize({width,height});
  for (const [file,body] of Object.entries(mockAssets)) await page.route('**/assets/760/' + file, route => route.fulfill({body}));
  await page.goto('/play.html?tv=0&autologin=0&telemetry=0');
  await enter(page);
}

test('the keys walk, write and walk again, and F1 still casts while writing', async ({page}) => {
  await page.addInitScript(saveHotkeys, {words:['exura', ...Array(23).fill('')]});
  await start(page,1280,720);
  const strip = page.locator('.quick-chat.strip'), sign = strip.locator('.strip-mode'), field = strip.locator('input');
  const position = () => page.evaluate(() => [window.jameraWorld.playerX,window.jameraWorld.playerY]);
  const [x,y] = await position();
  await expect(sign).toBeVisible();
  await expect(sign).toHaveText(playing);
  // Step west first. Another player stands just north of the starting tile.
  await page.keyboard.press('a');
  await expect.poll(position).toEqual([x-1,y]);
  const place = await field.boundingBox();
  await page.keyboard.press('Enter');
  await expect(sign).toHaveText(writing);
  expect(await field.boundingBox()).toEqual(place); // It does not jump under the text.
  await page.keyboard.type('wasd 123456');
  await page.keyboard.press('F1');
  const messages = strip.locator('.quick-chat-messages');
  await expect(messages).toContainText('exura');
  await expect(field).toBeFocused();
  await expect(field).toHaveValue('wasd 123456');
  await page.keyboard.press('Enter');
  await expect(messages).toContainText('wasd 123456');
  await expect(field).not.toBeFocused();
  await expect(sign).toHaveText(playing);
  await page.keyboard.press('w');
  await expect.poll(position).toEqual([x-1,y-1]);

  await page.keyboard.press('Shift+Enter');
  for (const line of ['first line','second line']) {
    await page.keyboard.type(line);
    await page.keyboard.press('Enter');
    await expect(messages).toContainText(line);
    await expect(field).toBeFocused();
    await expect(sign).toHaveText(writing);
  }
  await page.keyboard.type('later');
  await page.keyboard.press('Escape');
  await expect(sign).toHaveText(playing);
  await expect(field).toHaveValue('later');
  await sign.click();
  await expect(field).toBeFocused();
  await sign.click();
  await expect(sign).not.toBeFocused();
  await expect(sign).toHaveText(playing);
  await page.keyboard.press('Enter');
  await expect(field).toBeFocused();
  await expect(field).toHaveValue('later');
});

// Both sizes have two columns. At 1440 the space between them takes 64px tiles.
for (const [width,height,column,tile] of [[1920,1080,253,96],[1440,900,232,64]]) {
  test('the chat has its own strip below the last playable row at ' + width, async ({page},info) => {
    // What a key of the game sends: a step, a turn or something said. Byte 2 of a frame is its opcode.
    const sent = [];
    page.on('websocket', socket => socket.on('framesent', ({payload}) => {
      if (Buffer.isBuffer(payload) && (payload[2] >= 0x64 && payload[2] <= 0x72 || payload[2] === 0x96)) sent.push(payload[2]);
    }));
    await start(page,width,height);
    const shot = name => page.screenshot({path:info.outputPath('final',name + '.png')});
    const chat = page.locator('.quick-chat.strip'), log = chat.locator('.quick-chat-messages');
    const field = chat.locator('input'), fold = chat.locator('.quick-chat-close');
    await expect(field).toBeVisible();
    await expect(page.locator('.chat-open-btn:visible,.chat-glance-stack:visible')).toHaveCount(0);
    const clear = async () => {
      const area = await chat.evaluate(el => {
        const box = el.getBoundingClientRect(), app = window.jameraPixi, canvas = app.canvas.getBoundingClientRect();
        const over = [];
        // Start beside the rounded corners, where the edge can be grabbed.
        for (let y = box.top + 1; y < box.bottom; y += 12) for (let x = box.left + 4; x < box.right; x += 24) {
          if (!el.contains(document.elementFromPoint(x,y))) over.push([x,y]);
        }
        for (const part of document.querySelectorAll('.side,.action-bar,.battle-list,.combat-buttons,.game-message-overlay,.loot-row,.body-row')) {
          const r = part.getBoundingClientRect();
          if (r.left < box.right && r.right > box.left && r.top < box.bottom && r.bottom > box.top) over.push(part.className);
        }
        const bar = document.querySelector('.action-bar').getBoundingClientRect();
        const px = key => parseFloat(document.documentElement.style.getPropertyValue(key));
        return {over, top:box.top, end:canvas.bottom, x:px('--player-x'), middle:px('--player-y'), tile:32 * app.stage.scale.x,
          edges:[canvas.left,canvas.right,bar.left,bar.right,box.left,box.right],
          gaps:[canvas.top,bar.top - canvas.bottom,box.top - bar.bottom,innerHeight - box.bottom]};
      });
      expect(area.over).toEqual([]);
      expect(area.gaps).toEqual([12,12,12,12]);
      const left = column + 24, right = width - left;
      expect(area.edges).toEqual([left,right,left,right,left,right]);
      expect([area.x,area.middle,area.tile]).toEqual([width / 2,(12 + area.end) / 2,tile]);
      return area;
    };
    const first = await clear();
    await expectThreeLines(log);
    await shot('01-rest');

    // Empty grass two columns left of the player. The last row may only be partly visible.
    const x = first.x - 2 * first.tile, y = first.end - 2;
    const target = await page.evaluate(dy => [window.jameraWorld.playerX - 2,window.jameraWorld.playerY + dy],
      Math.floor((y - first.middle) / first.tile + .5));
    await page.mouse.click(x,y);
    await expect.poll(() => page.evaluate(() => [window.jameraWorld.playerX,window.jameraWorld.playerY]),{timeout:12000}).toEqual(target);
    if (width > 15 * first.tile) {
      expect(await page.evaluate(() => document.elementFromPoint(10,300) === window.jameraPixi.canvas)).toBe(false);
    }

    const pull = async distance => {
      const edge = await chat.locator('.strip-edge').boundingBox();
      await page.mouse.move(edge.x + edge.width / 2,edge.y + 2);
      await page.mouse.down();
      await shot(distance === 80 ? '02-pressed' : '04-pressed-again');
      await page.mouse.move(edge.x + edge.width / 2,edge.y + 2 - distance,{steps:5});
      await page.mouse.up();
    };
    await page.evaluate(() => {
      for (let i=0; i<40; i++) window.jameraChat.manager.handleMessage({senderName:'Player',messageType:'say',text:'Line ' + i,timestamp:Date.now()});
    });
    await pull(80);
    await shot('03-pulled');
    expect(await log.evaluate(el => el.scrollHeight - el.scrollTop - el.clientHeight)).toBeLessThanOrEqual(2);
    await log.evaluate(el => { el.scrollTop = 100; });
    await pull(40);
    expect(await log.evaluate(el => el.scrollTop)).toBeCloseTo(100,0);
    const pulled = await clear();
    expect(first.top - pulled.top).toBeCloseTo(120,0);
    await shot('05-pulled-again');
    // Give the crowded list the same place as the one that opened at login.
    await page.getByRole('button',{name:'Close battle list'}).click();
    await page.evaluate(async () => {
      const {createBattleList} = await import('/src/lib/battleList.ts');
      const list = createBattleList({onSelect() {}});
      list.el.classList.add('crowd');
      list.setEntries(Array.from({length:24},(_,id) => ({id:id+1,name:'Rat',healthPercent:100,targeted:false})));
    });
    const battle = page.locator('.side-right .battle-list.crowd');
    await expect(battle.locator('.battle-title')).toHaveText('Battle · 24',{useInnerText:true});
    const list = await battle.boundingBox(), keys = await page.locator('.action-bar').boundingBox();
    expect(list.x).toBeGreaterThanOrEqual(keys.x + keys.width);
    expect(list.y + list.height).toBeLessThanOrEqual(height - 12);
    expect(await battle.locator('.entries').evaluate(el => { el.scrollTop = 100; return el.scrollTop; })).toBeGreaterThan(0);
    await fold.click();
    await expect(field).toBeHidden();
    expect((await clear()).top).toBeGreaterThan(first.top);
    await shot('06-folded');
    await page.reload();
    await enter(page);
    await expect(fold).toHaveAccessibleName('Unfold chat');
    const sign = chat.locator('.strip-mode');
    await expect(sign).toBeVisible();
    await expect(sign).toHaveText(playing);
    await page.keyboard.press('Enter');
    await expect(field).toBeFocused();
    await expect(sign).toHaveText(writing);
    // Letters and digits are words here, never steps or spells.
    const did = sent.length;
    await page.keyboard.type('wasd 123456 qezc');
    await expect(field).toHaveValue('wasd 123456 qezc');
    await page.waitForTimeout(400);
    expect(sent.slice(did)).toEqual([]);
    await field.fill('Hello there');
    await page.keyboard.press('Enter');
    await expect(field).toBeHidden();
    await expect(sign).toBeVisible();
    await expect(sign).toHaveText(playing);
    await expect(chat.locator('.strip-last')).toContainText('Hello there');
    await sign.click();
    await expect(field).toBeFocused();
    await expect(sign).toHaveText(writing);
    await page.keyboard.press('Escape');
    await expect(field).toBeHidden();
    await expect(sign).toHaveText(playing);
    await fold.click();
    expect((await clear()).top).toBe(pulled.top);
    await shot('07-unfolded');

    const earlier = chat.getByRole('button',{name:'Earlier tabs'}), more = chat.getByRole('button',{name:'More tabs'});
    await page.evaluate(() => {
      const {manager} = window.jameraChat;
      for (let i=0; i<36; i++) manager.openPrivateChannel('Player ' + i);
      manager.handleMessage({senderName:'Player 35',messageType:'privateFrom',text:'Hello',timestamp:Date.now()});
    });
    await expect(earlier).toBeHidden();
    await expect(more).toHaveClass(/dot/);
    await more.click();
    await expect(earlier).toBeVisible();
    await page.evaluate(() => {
      const {manager} = window.jameraChat;
      manager.openPrivateChannel('Player 35',true);
      manager.handleMessage({senderName:'Player 0',messageType:'privateFrom',text:'Hi',timestamp:Date.now()});
    });
    await expect(more).toBeHidden();
    await expect(earlier).toHaveClass(/dot/);
    await expect(chat.locator('.quick-chat-tabs .active')).toBeInViewport({ratio:.99});
    await earlier.click();
    await expect(more).toBeVisible();
    const tabs = chat.locator('.quick-chat-tabs');
    const left = () => tabs.evaluate(el => el.scrollLeft);
    const before = await left();
    await tabs.hover();
    await page.mouse.wheel(0,200);
    await expect.poll(left).toBeGreaterThan(before);
  });
}

test('a short window starts folded and stays open when opened by hand', async ({page}) => {
  await start(page,1100,620);
  await page.getByRole('button',{name:'Unfold chat'}).click();
  await page.setViewportSize({width:1100,height:600});
  await expect(page.locator('.quick-chat input')).toBeVisible();
  await page.reload();
  await enter(page);
  await expect(page.locator('.quick-chat input')).toBeVisible();
});
