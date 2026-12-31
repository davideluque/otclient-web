import { expect, test } from '@playwright/test';
import { dragAssets } from './mock-assets.mjs';

// #1131: what only shows something never stands between the player and a tile. Above all the lines of the closed chat.

const STACK = 114, OPCODES = {walk:0x64, move:0x78, step:0x65};
/** What one can press. Everything else over the game only shows something. */
const PRESSABLE = '.minimap,.game-menu-btn,.menu-quick-btn,.chat-open-btn,.chat-glance-msg > *,.touch-hotkeys li,.touch-hotkeys button,.action-bar button,.inventory-page,.inventory-pane,.container-pane,.joystick,.combat-pad,.combat-buttons button';

for (const touch of [false, true]) test.describe(touch ? 'touch' : 'mouse', () => {
  test.use(touch ? {viewport:{width:844,height:390},hasTouch:true,isMobile:true} : {viewport:{width:1280,height:720}});

  test(touch ? 'the tiles below the chat lines' : 'tiles at the lower edge of the game', async ({page},info) => {
    const shot = name => page.screenshot({path:info.outputPath(name + '.png')});
    const sent = [];
    let server, game;
    await page.routeWebSocket(/\/game(\?|$)/, route => {
      game = route;
      server = route.connectToServer();
      // Byte 2 of a frame is its opcode: the mock's 7.6 stream is not encrypted.
      route.onMessage(message => {
        if (Buffer.isBuffer(message)) sent.push(message);
        server.send(message);
      });
    });
    const packets = kind => sent.filter(message => message[2] === OPCODES[kind]);
    const walks = () => sent.filter(message => message[2] >= 0x64 && message[2] <= 0x6d && message[2] !== 0x69).length;
    const frame = (...bytes) => Buffer.from([bytes.length & 255, bytes.length >> 8, ...bytes]);
    const text = (type, words) => game.send(frame(0xb4, type, words.length, 0, ...Buffer.from(words)));
    await page.addInitScript(() => localStorage.setItem('otclient.chat.fades', 'off'));
    for (const [name, body] of Object.entries(dragAssets)) await page.route('**/assets/760/' + name, route => route.fulfill({body}));
    await page.goto('/play.html?tv=0&autologin=0&telemetry=0&proxy=ws://127.0.0.1:18090');
    await page.getByLabel('Account number',{exact:true}).fill('1');
    await page.getByLabel('Password',{exact:true}).fill('1');
    await page.getByRole('button',{name:'Log in'}).click();
    await page.getByRole('button',{name:/Trinity/}).click();
    await page.waitForFunction(() => window.jameraWorld?.getCreature(window.jameraWorld.playerCreatureId) && window.jameraPixi?.stage.children.length > 0);
    const words = 'fixture inventory';
    server.send(frame(0x96, 1, words.length, 0, ...Buffer.from(words)));
    const lines = page.locator('.chat-glance-stack'), chat = page.locator('.quick-chat'), button = page.locator('.chat-open-btn'), sheet = page.locator('.action-sheet');
    for (const n of [1,2,3,4,5]) text(0x14, 'Line ' + n + ' of what stands over the tiles there');
    if (touch) await expect(lines).toContainText('Line 5');
    else await expect(chat).toBeVisible();

    /** The middle of a tile that lies below the lines, beside their words, and where that is on the map. */
    const below = () => page.waitForFunction(() => {
      const app = window.jameraPixi, world = window.jameraWorld;
      if (!app.stage.children.length) return null;
      const box = app.canvas.getBoundingClientRect(), size = 32 * app.stage.scale.x, style = document.documentElement.style;
      const at = {x:parseFloat(style.getPropertyValue('--player-x')), y:parseFloat(style.getPropertyValue('--player-y'))};
      const row = document.querySelector('.quick-chat.strip') ? {left:box.left, right:box.right, top:box.bottom - size, bottom:box.bottom}
        : document.querySelector('.chat-glance-stack').getBoundingClientRect(), covers = document.querySelector('.chat-open-btn').getBoundingClientRect();
      // The middle if there is one, else a little off it: the lines are only a few pixels high on a phone.
      for (const off of [0, -.3, .3]) for (let dy = 5; dy > -5; dy--) for (let dx = -2; dx > -8; dx--) {
        const x = at.x + dx * size, y = at.y + (dy + off) * size;
        const inside = r => x > r.left + 2 && x < r.right - 2 && y > r.top + 2 && y < r.bottom - 2;
        if (inside(row) && !inside(covers) && !document.elementFromPoint(x,y)?.closest('.chat-glance-msg,.action-bar') && world.getTile(world.playerX + dx, world.playerY + dy, world.playerZ)) return {x, y, tile:[world.playerX + dx, world.playerY + dy]};
      }
      return null;
    }).then(handle => handle.jsonValue());
    /** The walk is over when the player and the picture stand still. */
    const still = async () => {
      for (let last = '';;) {
        await page.waitForTimeout(400);
        const now = JSON.stringify(await below());
        if (now === last) return JSON.parse(now);
        last = now;
      }
    };

    // Everything that can stand there at once: what one looked at, a short message, and the signs of what is wrong with one.
    text(0x16, 'You see something that takes a whole line.');
    text(0x17, 'Sorry, not possible.');
    game.send(frame(0xa2, 0xff));
    await expect(page.locator('.look-text .message')).toBeVisible();
    await expect(page.locator('.status-bar .chip.on').first()).toBeVisible();
    // On wide screens the readout can also stand outside the canvas scanned below.
    const metrics = page.locator('.game-metrics');
    await expect(metrics).toBeVisible();
    expect(await metrics.evaluate(el => [el, ...el.querySelectorAll('*')].every(part => getComputedStyle(part).pointerEvents === 'none'))).toBe(true);
    const between = await page.evaluate(([pressable,touch]) => {
      const found = new Set(), canvas = window.jameraPixi.canvas;
      const world = canvas.getBoundingClientRect();
      const ring = document.querySelector('html:not(.tv-layout) .touch-hotkeys');
      const rect = ring?.getBoundingClientRect(), wide = ring && parseFloat(getComputedStyle(ring,'::before').width);
      for (let y = world.top + 4; y < world.bottom; y += 8) for (let x = world.left + 4; x < world.right; x += 8) {
        const top = document.elementFromPoint(x, y);
        // The gaps inside the phone ring swallow taps too.
        if (touch && top === ring && rect && Math.hypot(2*(rect.right-x)/wide-1,2*(y-rect.top)/rect.height-1) <= 1.02) continue;
        if (top !== canvas && !top?.closest(pressable)) found.add(top?.className || top?.tagName);
      }
      return [...found];
    }, [PRESSABLE,touch]);
    expect(between, 'lies between the player and a tile').toEqual([]);
    await shot('01-overlays');

    let at = await still();
    if (!touch) {
      // A thing out of the bag onto such a tile.
      await expect(page.locator('.side-right .inventory-pane .slot.filled[data-place="3"]')).toBeVisible();
      const pile = page.locator('.side-left .container-pane .cell.filled').first();
      await expect(pile).toHaveText('40');
      await pile.hover();
      await page.mouse.down();
      await page.mouse.move(at.x, at.y, {steps:6});
      await shot('02-drag');
      await page.mouse.up();
      await expect.poll(() => packets('move').map(m => [m.readUInt16LE(8), m.readUInt16LE(11), m.readUInt16LE(13)])).toEqual([[STACK, ...at.tile]]);
      await expect(chat).toBeVisible({visible:!touch});
      await page.keyboard.press('Escape');
      await page.keyboard.press('Escape');
      await expect(page.locator('.side-left .container-pane .window')).toBeVisible();
      await expect(page.locator('.side-right .inventory-pane')).toBeVisible();
      await shot('03-dropped');
    }

    const steps = walks();
    if (touch) await page.touchscreen.tap(at.x, at.y); else await page.mouse.click(at.x, at.y);
    await expect.poll(walks).toBeGreaterThan(steps);
    await expect(chat).toBeVisible({visible:!touch});

    at = await still();
    if (touch) {
      const cdp = await page.context().newCDPSession(page);
      await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:at.x,y:at.y}]});
      await expect(sheet).toBeVisible();
      await shot('04-held');
      await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
      await sheet.getByRole('button',{name:'Cancel',exact:true}).tap();

      // Beside the button and lifted on it: that is no tap on the tile below the button.
      const box = await button.boundingBox(), x = box.x + box.width / 2, before = walks();
      await expect(sheet).toBeHidden();
      await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y:box.y - 4}]});
      await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x,y:box.y + 5}]});
      await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
      await page.waitForTimeout(600);
      expect(walks()).toBe(before);
    } else {
      await page.mouse.click(at.x, at.y, {button:'right'});
      await expect(sheet).toBeVisible();
      await shot('04-menu');
      await page.keyboard.press('Escape');
    }
    await expect(sheet).toBeHidden();
    await expect(chat).toBeVisible({visible:!touch});
    await shot('05-closed');

    if (!touch) {
      // The wheel did nothing there and still does nothing.
      const before = sent.filter(message => message[2] !== 0x1e).length;
      await page.mouse.move(at.x, at.y);
      await page.mouse.wheel(0, 300);
      await page.waitForTimeout(200);
      expect(sent.filter(message => message[2] !== 0x1e)).toHaveLength(before);
      expect(await page.evaluate(() => [scrollX, scrollY])).toEqual([0,0]);
    }

    if (touch) {
      await button.tap();
      await expect(chat).toBeVisible();
      // Upright the lines stand below the world, over no tile. A thumb lands there by accident.
      await button.tap();
      await page.setViewportSize({width:390,height:844});
      await expect(chat).toBeVisible(); // It opens there by itself.
      await button.tap();
      await expect(chat).toBeHidden();
      const box = await lines.boundingBox();
      await page.touchscreen.tap(box.x + box.width - 4, box.y + 20);
      await page.waitForTimeout(400);
      await expect(chat).toBeHidden(); // Only the button and the words open it.
    } else {
      await page.keyboard.press('Enter');
      await expect(chat.locator('input')).toBeFocused();
      await page.keyboard.press('Escape');
      await expect(chat.locator('input')).not.toBeFocused();
      await expect(chat).toBeVisible();

      // Open equipment becomes the inventory page in a phone-sized window.
      await page.locator('.side-left .container-pane').getByRole('button',{name:'Close',exact:true}).click();
      await page.locator('.game-menu-btn').click();
      await page.locator('.game-menu-pane').getByRole('button',{name:'Inventory',exact:true}).click();
      await expect(page.locator('.inventory-pane')).toBeHidden();
      await page.setViewportSize({width:844,height:390});
      await expect(page.locator('html')).not.toHaveClass(/tv-layout/);
      await expect(page.locator('.touch-attack')).toBeHidden();
      await expect.poll(() => page.locator('.touch-hotkeys').evaluate(el => {
        const {left,top,width,height} = el.getBoundingClientRect();
        return document.elementFromPoint(left+width/2,top+height/2) === window.jameraPixi.canvas;
      })).toBe(true);
      await shot('06-small');
    }
  });
});
