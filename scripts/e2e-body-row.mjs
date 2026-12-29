import { expect, test } from '@playwright/test';
import { fakeController, tap, saveHotkeys } from './controller-flow.mjs';
import { mockAssets } from './mock-assets.mjs';

// #969: on a phone an open body is one low row that covers no button and lies under none. All of it over a slow connection.

const FOOD = 107, STACK = 114, DELAY_MS = 150, MOVE = 0x78, CLOSE = 0x87;
const ways = { upright: [[390,844],[360,640]], sideways: [[844,390],[640,360]] };

for (const [way, sizes] of Object.entries(ways)) test.describe(way, () => {
  test.use({viewport:{width:sizes[0][0],height:sizes[0][1]},hasTouch:true,isMobile:true});

  test('loot two bodies with a finger from the row, and close it', async ({page}, info) => {
    const sent = [];
    let server, delay = 0;
    await page.routeWebSocket(/\/game(\?|$)/, route => {
      server = route.connectToServer();
      const late = send => message => { if (delay) setTimeout(send, delay, message); else send(message); };
      const up = late(message => server.send(message)), down = late(message => route.send(message));
      // Byte 2 of a frame is its opcode: the mock's 7.6 stream is not encrypted.
      route.onMessage(message => { if (Buffer.isBuffer(message)) sent.push(message); up(message); });
      server.onMessage(down);
    });
    const of = opcode => sent.filter(message => message[2] === opcode);
    for (const [name, body] of Object.entries(mockAssets)) await page.route('**/assets/760/' + name, route => route.fulfill({body}));
    // A hotkey in another set: the button that turns the sets is there.
    await page.addInitScript(saveHotkeys, {words:['exura','exori','utevo lux','','','',...Array(17).fill(''),'exura vita']});
    await page.addInitScript(fakeController);
    await page.addInitScript(() => { window.testPad.connected = false; });
    await page.goto('/play.html?autologin=0&telemetry=0&proxy=ws://127.0.0.1:18090');
    await page.getByLabel('Account number',{exact:true}).fill('1');
    await page.getByLabel('Password',{exact:true}).fill('1');
    await page.getByRole('button',{name:'Log in'}).tap();
    await page.getByRole('button',{name:/Trinity/}).tap();
    await page.waitForFunction(() => window.jameraWorld?.getCreature(window.jameraWorld.playerCreatureId) && window.jameraPixi?.stage.children.length > 0);
    const say = words => server.send(Buffer.from([4 + words.length, 0, 0x96, 1, words.length, 0, ...Buffer.from(words)]));
    const bodyOn = (x, y) => page.waitForFunction(([x, y]) => window.jameraWorld.getTile(x,y,7)?.items.some(item => item.id === 118), [x, y]);
    /** The middle of a tile this many steps from the player, found through the name above them. */
    const tileAt = (dx, dy) => page.waitForFunction(([dx, dy]) => {
      const app = window.jameraPixi;
      let plate = null;
      const find = node => { if (node.text === 'Trinity') plate = node; node.children?.forEach(find); };
      find(app.stage);
      if (!plate) return null;
      const box = app.canvas.getBoundingClientRect(), bounds = plate.getBounds(), size = 32 * app.stage.scale.x;
      return {x:box.x + bounds.x + bounds.width / 2 + dx * size, y:box.y + bounds.y + bounds.height + size * (.6 + dy)};
    }, [dx, dy]).then(handle => handle.jsonValue());
    const touches = await page.context().newCDPSession(page);
    const touch = (type, ...touchPoints) => touches.send('Input.dispatchTouchEvent', {type, touchPoints});
    const row = page.locator('.body-row'), cells = row.locator('.cell'), names = row.locator('.name'), hint = row.locator('.hint');
    const chat = page.locator('.quick-chat'), lines = page.locator('.chat-glance-stack');
    const resize = async ([width, height]) => {
      await page.setViewportSize({width,height});
      await page.evaluate(() => new Promise(done => { let frames = 4; requestAnimationFrame(function next() { if (--frames) requestAnimationFrame(next); else done(); }); }));
    };
    /** Nothing the finger needs lies over the row or under it, and each thing in it is large enough. */
    const measured = async what => {
      const problems = await page.evaluate(() => {
        const found = [], row = document.querySelector('.body-row'), box = row.getBoundingClientRect();
        const parts = {joystick:'.joystick',attack:'.touch-attack',set:'.touch-set',menu:'.game-menu-btn',chat:'.chat-open-btn',bag:'.menu-quick-btn.backpack',own:'.menu-quick-btn.inventory',battle:'.battle-list',map:'.minimap',bars:'.hud',talk:'.quick-chat.open'};
        const all = [...Object.entries(parts).map(([name, one]) => [name, document.querySelector(one)]), ...[...document.querySelectorAll('.touch-hotkeys ul.on li')].map((el, at) => ['hotkey ' + at, el])];
        for (const [name, el] of all) {
          const other = el?.getBoundingClientRect();
          if (!other?.width) { if (!/talk|battle/.test(name) && !(name === 'joystick' && document.querySelector('.quick-chat.landscape.open'))) found.push(name + ' is missing'); continue; }
          if (other.left < box.right && box.left < other.right && other.top < box.bottom && box.top < other.bottom) found.push('the row and ' + name + ' overlap');
        }
        if (box.left < 0 || box.top < 0 || box.right > innerWidth || box.bottom > innerHeight) found.push('the row sticks out');
        for (const button of row.querySelectorAll('button')) {
          const {width, height} = button.getBoundingClientRect();
          if (Math.min(width, height) < 44) found.push(button.className + ' is too small');
        }
        const close = row.querySelector('.close').getBoundingClientRect();
        if (!row.contains(document.elementFromPoint(close.x + close.width / 2, close.y + close.height / 2))) found.push('something lies over the row');
        const send = document.querySelector('.quick-chat.open [aria-label="Send message"]')?.getBoundingClientRect(), chat = document.querySelector('.quick-chat.open')?.getBoundingClientRect();
        if (send && send.bottom > chat.bottom + 1) found.push('the text field sticks out of the chat');
        return found;
      });
      expect(problems, what).toEqual([]);
      const path = info.outputPath(what.replaceAll(' ','-') + '.png');
      await page.screenshot({path});
      await info.attach(what, {path, contentType:'image/png'});
    };

    if (await chat.isVisible()) await page.locator('.chat-open-btn').tap();
    say('fixture loot tile');
    await bodyOn(100,100);
    delay = DELAY_MS;
    const sheet = page.locator('.action-sheet');
    /** Through the menu: the item list of the mock does not say that a tap uses a body. */
    const open = async (dx, dy) => {
      await touch('touchStart', await tileAt(dx, dy));
      await expect(sheet).toBeVisible();
      await touch('touchEnd');
      await page.waitForTimeout(400); // Lifting the finger chooses nothing.
      await sheet.getByRole('button',{name:'Open',exact:true}).tap();
    };
    await open(0,0);
    await expect(cells).toHaveCount(3);
    await expect(hint).toContainText('Tap to take');
    await expect(page.locator('.container-pane .window')).toHaveCount(0);
    await expect(lines).toBeHidden();
    for (const size of [...sizes].reverse()) {
      await resize(size);
      await measured('one body ' + size.join('x'));
      await page.locator('.chat-open-btn').tap();
      await expect(chat).toBeVisible();
      await measured('beside the chat ' + size.join('x'));
      if (way === 'upright') await page.locator('.chat-open-btn').tap(); else await chat.getByRole('button',{name:'Close chat'}).tap();
      await expect(chat).toBeHidden();
    }

    // A controller has a row of its own, so the one for the finger makes way, and comes back with the finger.
    await page.evaluate(() => {
      window.testPad.connected = true;
      window.dispatchEvent(Object.assign(new Event('gamepadconnected'), {gamepad:window.testPad}));
    });
    await expect(async () => {
      await tap(page, 6);
      await expect(page.locator('html')).toHaveClass(/pad-input/, {timeout:500});
    }).toPass();
    await expect(row).toBeHidden();
    await expect(page.locator('html')).not.toHaveClass(/body-open/);
    await touch('touchStart', {x:20,y:20});
    await touch('touchCancel'); // Only a touch: a tap would walk.
    await expect(row).toBeVisible();
    await expect(cells).toHaveCount(3);

    // The next body, while the first one stays open.
    say('fixture kill');
    await bodyOn(101,101);
    await open(1,1);
    await expect(names).toHaveCount(2);
    await expect(cells).toHaveCount(5);
    await resize(sizes[1]);
    await measured('two bodies ' + sizes[1].join('x'));
    if (way === 'sideways') {
      // Less room now than when they were opened: the rest is a swipe away, and a swipe takes nothing.
      await expect(hint).toHaveText('3 of 5 ›');
      const {x, y, width} = await row.locator('.bodies').boundingBox(), from = x + width - 10;
      await touch('touchStart', {x:from,y:y + 45});
      for (let i = 1; i <= 10; i++) { await touch('touchMove', {x:from - (width - 20) / 10 * i,y:y + 45}); await page.waitForTimeout(16); }
      await touch('touchEnd');
      await expect(hint).toHaveText('‹ 5 of 5');
      expect(of(MOVE)).toHaveLength(0);
    }
    await resize(sizes[0]);

    // Two taps before the first answer: both go, each once. Then the empty body leaves the row by itself.
    const second = row.locator('.window').nth(1).locator('.cell');
    // In one go: on a slow machine the first answer would come between them, and move the second item up.
    await second.evaluateAll(cells => cells.slice(0, 2).forEach(cell => cell.click()));
    await expect(names).toHaveCount(1);
    expect(of(MOVE).map(message => [message.readUInt16LE(8), message[16]])).toEqual([[STACK,5],[FOOD,1]]);
    expect(of(CLOSE).at(-1)[3]).toBe(1);

    const close = await row.getByRole('button',{name:'Close',exact:true}).boundingBox();
    await page.touchscreen.tap(close.x + close.width / 2, close.y + close.height / 2);
    await expect(row).toBeHidden();
    expect(of(CLOSE).at(-1)[3]).toBe(0);
    if (way === 'upright') await expect(lines).toBeVisible();
  });
});
