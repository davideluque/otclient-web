import { expect, test } from '@playwright/test';
import { mockAssets } from './mock-assets.mjs';

// #976, #1127: a tap on a player opens their menu, and so does a finger held on an NPC, or the right mouse button. A tap or a click talks to an NPC.

const OPCODES = {say:0x96, trade:0x7d, follow:0xa2, attack:0xa1, walk:0x64};
const FRIEND = 0x10000002, STACK = 114;

for (const touch of [true, false]) test.describe(touch ? 'touch' : 'mouse', () => {
  test.use(touch ? {viewport:{width:390,height:844},hasTouch:true,isMobile:true} : {viewport:{width:1280,height:720}});

  test('the menu of a player and of an NPC', async ({page}, info) => {
    // The trade below opens the backpack by clicking the worn slot.
    if (!touch) await page.addInitScript(() => localStorage.setItem('otclient.openWindows','["battle","inventory"]'));
    const sent = [];
    let server;
    await page.routeWebSocket(/\/game(\?|$)/, route => {
      server = route.connectToServer();
      // Byte 2 of a frame is its opcode: the mock's 7.6 stream is not encrypted.
      route.onMessage(message => {
        if (Buffer.isBuffer(message)) sent.push(message);
        server.send(message);
      });
    });
    const packets = kind => sent.filter(message => message[2] === OPCODES[kind]);
    for (const [name, body] of Object.entries(mockAssets)) await page.route('**/assets/760/' + name, route => route.fulfill({body}));
    await page.goto('/play.html?tv=0&autologin=0&telemetry=0&proxy=ws://127.0.0.1:18090');
    await page.getByLabel('Account number',{exact:true}).fill('1');
    await page.getByLabel('Password',{exact:true}).fill('1');
    await page.getByRole('button',{name:'Log in'}).click();
    await page.getByRole('button',{name:/Trinity/}).click();
    await page.waitForFunction(() => window.jameraWorld?.getCreature(window.jameraWorld.playerCreatureId) && window.jameraPixi?.stage.children.length > 0);
    const fixture = words => server.send(Buffer.from([4 + words.length, 0, 0x96, 1, words.length, 0, ...Buffer.from(words)]));
    const press = locator => touch ? locator.tap() : locator.click();
    const sheet = page.locator('.action-sheet'), chat = page.locator('.quick-chat');
    const choose = async name => {
      const option = sheet.getByRole('button',{name,exact:true});
      if (touch || name !== 'Trade…') return press(option);
      await option.hover();
      await page.mouse.down();
      await shot('trade-pressed');
      await page.mouse.up();
    };
    const closeInventory = async () => {
      if (touch) await press(page.getByRole('button',{name:'Close inventory'}));
      else await page.keyboard.press('i');
      await expect(page.locator(touch ? '.inventory-page' : '.inventory-pane')).toBeHidden();
    };
    let step = 0;
    const shot = async name => {
      const path = info.outputPath(++step + '-' + name + '.png');
      await page.screenshot({path});
      await info.attach(name, {path, contentType:'image/png'});
    };
    /** The mouse's menu names the key that does the same. */
    const look = touch ? 'Look' : 'Look (Shift)';
    /** Taps or clicks the middle of the tile below this name. */
    const middleOf = async name => {
      const at = await page.waitForFunction(name => {
        const app = window.jameraPixi;
        let plate = null;
        const find = node => { if (node.text === name) plate = node; node.children?.forEach(find); };
        find(app.stage);
        if (!plate) return null;
        const box = app.canvas.getBoundingClientRect(), bounds = plate.getBounds();
        return {x:box.x + bounds.x + bounds.width / 2, y:box.y + bounds.y + bounds.height + 32 * app.stage.scale.x * .6};
      }, name).then(handle => handle.jsonValue());
      return at;
    };
    const at = async name => { const {x, y} = await middleOf(name); await (touch ? page.touchscreen.tap(x, y) : page.mouse.click(x, y)); };
    const cdp = touch ? await page.context().newCDPSession(page) : null;
    const open = async name => {
      const at = await middleOf(name);
      if (!touch) await page.mouse.click(at.x, at.y, {button:'right'});
      else if (name !== 'Sam') await page.touchscreen.tap(at.x, at.y);
      else {
        await cdp.send('Input.dispatchTouchEvent', {type:'touchStart',touchPoints:[{x:at.x,y:at.y}]});
        await expect(sheet).toBeVisible();
        await cdp.send('Input.dispatchTouchEvent', {type:'touchEnd',touchPoints:[]});
      }
      await expect(sheet.locator('.title')).toHaveText(name);
      // The click that a browser adds after a tap chooses nothing.
      await page.waitForTimeout(400);
      await expect(sheet).toBeVisible();
      const box = await sheet.boundingBox(), view = page.viewportSize();
      expect(box.y).toBeGreaterThanOrEqual(0);
      expect(box.y + box.height).toBeLessThanOrEqual(view.height + 1);
      if (touch) expect(at.x < box.x || at.x > box.x + box.width || at.y < box.y || at.y > box.y + box.height, 'the sheet is not under the finger').toBe(true);
      await shot(name);
    };

    await shot('rest');
    await open('Other player');
    await expect(sheet.locator('button')).toHaveText(touch ? ['Follow','Push','Invite to party','Trade…','Message','Attack',look,'Cancel'] : [look,'Follow','Push','Invite to party','Trade…','Message','Attack','Cancel']);
    await choose('Follow');
    await expect.poll(() => packets('follow').map(message => message.readUInt32LE(3))).toContain(FRIEND);

    // A trade begins with the player: then the item is chosen.
    fixture('fixture inventory');
    if (touch) await page.waitForFunction(() => window.jameraWorld.getTile(101,100,7)?.items.some(item => item.id === 113));
    else await expect(page.locator('.inventory-pane .slot.filled')).toHaveCount(1);
    await open('Other player');
    await choose('Trade…');
    await expect(page.locator('.use-with-hint')).toContainText('Choose an item to trade with Other player');
    // Closing the inventory calls it off.
    if (!touch) {
      const hint = await page.locator('.use-with-hint').boundingBox();
      expect(hint.y + hint.height).toBeLessThan((await page.locator('.action-bar').boundingBox()).y);
    }
    await shot('choosing');
    await closeInventory();
    await expect(page.locator('.use-with-hint')).toHaveCount(0);
    await shot('cancelled');
    if (touch) await page.waitForTimeout(250); // The backpack was just used.
    await open('Other player');
    await choose('Trade…');
    await page.waitForTimeout(400);
    await expect(page.locator('.use-with-hint')).toContainText('Choose an item to trade with Other player');
    await shot('choosing-again');
    await press(page.locator(touch ? '.inventory-page .slot.filled' : '.inventory-pane .slot.filled'));
    await press(page.locator(touch ? '.inventory-page .pack .cell.filled' : '.container-pane .cell.filled').first());
    await expect.poll(() => packets('trade').length).toBe(1);
    const [trade] = packets('trade');
    expect([trade.readUInt16LE(8), trade.readUInt32LE(11)]).toEqual([STACK, FRIEND]);
    await expect(page.locator('.use-with-hint')).toHaveCount(0);
    await expect(sheet).toHaveCount(0);
    if (touch) await expect(page.locator('.inventory-page')).toBeHidden();
    else {
      await closeInventory();
      await press(page.locator('.container-pane').getByRole('button',{name:'Close',exact:true}));
    }
    await shot('traded');

    if (!touch) {
      // Secure mode is on for a new character, and no click ever turns it off: the player is not attacked, and one line says why.
      await at('Other player');
      await expect(page.getByText('Turn off Secure mode to attack a player.')).toBeVisible();
      expect(packets('attack').filter(message => message.readUInt32LE(3) !== 0)).toHaveLength(0);
      expect(sent.filter(message => message[2] === 0xa0 && message[5] === 0)).toHaveLength(0);
      await expect(sheet).toHaveCount(0);
    }

    // Straight to the private tab, ready to type; nothing is sent by itself.
    const said = packets('say').length;
    await open('Other player');
    await choose('Message');
    await expect(chat).toBeVisible();
    await expect(chat.locator('.quick-chat-tabs button.active')).toHaveText('Other player');
    await expect(chat.getByRole('textbox',{name:'Chat message'})).toBeFocused();
    expect(packets('say').length).toBe(said);
    await press(page.getByRole('button',{name:touch ? 'Close chat' : 'Fold chat',exact:true}));

    // Sam stands three tiles away, too far to hear.
    fixture('fixture npc');
    await open('Sam');
    await expect(sheet.locator('button')).toHaveText(touch ? ['Talk','Follow','Push',look,'Cancel'] : [look,'Talk','Follow','Push','Cancel']);
    await choose('Talk');
    await expect(page.getByText('Move closer to talk to Sam.')).toBeVisible();
    expect(packets('say').length).toBe(said);
    await page.keyboard.press('ArrowRight');
    await page.waitForFunction(() => window.jameraWorld.playerX === 101);
    await page.waitForTimeout(400); // Until the step has been drawn.
    await at('Sam'); // Near enough now, and without the menu.
    await expect(chat.locator('.quick-chat-tabs button.active')).toHaveText('NPCs');
    await expect(chat).toContainText('Hello, Trinity!');
    if (!touch) {
      // Esc closes the chat first, and ends the talk with the next press.
      const words = () => packets('say').map(message => message.toString('latin1', 6));
      await page.keyboard.press('Escape');
      await expect(chat.locator('input')).toBeHidden();
      expect(words()).not.toContain('bye');
      await page.keyboard.press('Escape');
      await expect.poll(words).toContain('bye');
    }
    expect(packets('attack').filter(message => message.readUInt32LE(3) !== 0)).toHaveLength(0);
    expect(packets('walk')).toHaveLength(0);
  });
});
