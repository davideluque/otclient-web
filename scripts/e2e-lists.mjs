import {expect, test} from '@playwright/test';
import {mockAssets} from './mock-assets.mjs';
import {fakeController, select, tap, tapStick} from './controller-flow.mjs';

async function enterGame(page, tv) {
  if (tv) await page.addInitScript(fakeController);
  for (const [filename, body] of Object.entries(mockAssets)) {
    await page.route('**/assets/760/' + filename, route => route.fulfill({body}));
  }
  await page.goto('/play.html?tv='+(tv?'1':'0')+'&autologin=0&telemetry=0&proxy=ws://127.0.0.1:18090');
  if (tv) { await expect.poll(() => page.evaluate(() => window.padPolls)).toBeGreaterThan(0); await tap(page,9); }
  await page.getByLabel('Account number',{exact:true}).fill('1');
  await page.getByLabel('Password',{exact:true}).fill('mock');
  await page.getByRole('button',{name:'Log in'}).click();
  await page.getByRole('button',{name:/Trinity/}).click();
  await expect(page.locator('.game-menu-btn')).toBeAttached(); // A pad hides it: Options opens the menu.
}
/** No scrollbar anywhere on the page, and nothing that scrolls sideways. */
const bars = page => page.evaluate(() => [...document.querySelectorAll('body *')].filter(el => {
  const style = getComputedStyle(el);
  // A finger moves the tabs of the small chat sideways, and they have no scrollbar.
  if (!el.getClientRects().length || el.matches('textarea,input,.quick-chat-tabs')) return false;
  // Headless Chromium hides every scrollbar, so look at the rule that hides it. The TV knows only this one.
  return /auto|scroll/.test(style.overflowY) && el.scrollHeight > el.clientHeight + 1
      && getComputedStyle(el, '::-webkit-scrollbar').display !== 'none'
    || /auto|scroll/.test(style.overflowX) && el.scrollWidth > el.clientWidth + 1;
}).map(el => el.className));
for (const [width, height] of [[1280,720], [1920,1080]]) {
  test('every list is usable with the controller alone, without scrollbars, at ' + width, async ({page}, info) => {
    test.setTimeout(300_000);
    await page.setViewportSize({width,height});
    await enterGame(page,true);
    await expect(page.locator('.controller-hud')).toBeVisible();
    const open = async name => { await tap(page,9); if (['Skills','Outfit','Look at yourself'].includes(name)) await select(page,'.game-menu-pane.open','Character'); await select(page,'.game-menu-pane.open',name); };
    const shot = async name => {
      await page.evaluate(() => document.fonts.ready);
      expect(await bars(page)).toEqual([]);
      await page.screenshot({path:info.outputPath(name+'-'+width+'.png')});
    };
    const inside = async selector => {
      const box = await page.locator(selector).boundingBox();
      expect(box.x).toBeGreaterThanOrEqual(width*.05-1);
      expect(box.y).toBeGreaterThanOrEqual(height*.05-1);
      expect(box.x+box.width).toBeLessThanOrEqual(width*.95+1);
      expect(box.y+box.height).toBeLessThanOrEqual(height*.95+1);
    };
    await open('Skills'); await open('Battle');
    await expect(page.locator('.battle-list .entry').first()).toBeVisible();
    await inside('.skill-pane');
    const skills = await page.locator('.skill-pane').boundingBox(), spells = await page.locator('.controller-hud').boundingBox();
    expect(skills.x+skills.width).toBeLessThan(spells.x);
    expect(skills.x + skills.width).toBeLessThan(width/2 - 45*width/1280); // At the left, clear of the character's own tile.
    // Nothing scrolls this pane on a TV, so all of it must fit.
    expect(await page.locator('.skill-scroll').evaluate(el => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(1);
    await shot('skills-battle');
    await open('Skills'); await open('Battle');

    await open('Changelog');
    const log = page.locator('.changelog-list');
    await inside('.changelog-card');
    await expect(log).toHaveClass(/more-below/);
    await tapStick(page,13);
    await expect.poll(() => log.evaluate(el => el.scrollTop)).toBeGreaterThan(20);
    const before = await log.evaluate(el => el.scrollTop);
    await page.evaluate(() => { window.testPad.axes[3] = 1; });
    await expect.poll(() => log.evaluate(el => el.scrollTop)).toBeGreaterThan(before + 20);
    await page.evaluate(() => { window.testPad.axes[3] = 0; });
    await expect(log).toHaveClass(/more-above/);
    await shot('changelog');
    await tap(page,1);
    await expect(page.locator('.changelog-pane')).toBeHidden();

    await open('VIP');
    await inside('.vip-list .card');
    await shot('vip');
    await tap(page,1);
    await expect(page.locator('.vip-list')).toBeHidden();

    await open('Outfit');
    await expect(page.locator('dialog.outfit-dialog')).toBeVisible();
    await inside('dialog.outfit-dialog');
    await expect(page.locator('.tv-button-guide')).toBeHidden();
    await expect(page.locator('.outfit-dialog .gp-hints')).toHaveText('□Random○Back✕OK');
    await shot('outfit');
    await tap(page,1);

    await open('Chat');
    await inside('.full-chat-card');
    await shot('chat');
    await select(page,'.full-chat','Channels');
    await expect(page.locator('.chat-channel-picker')).toBeVisible();
    await shot('channels');
    await tap(page,1);
    await expect(page.locator('.chat-channel-picker')).toBeHidden();
    await tap(page,1);
    await expect(page.locator('.full-chat')).toBeHidden();

    // A long book. (The mock server's own letter and trade belong to tv-layout-check.)
    await page.evaluate(async () => {
      const {createTextWindow} = await import('/src/lib/textWindow.ts');
      createTextWindow().show({title:'Book', text:Array.from({length:60},(_,i) => 'Line ' + (i+1)).join('\n')});
    });
    const book = page.locator('.text-window.open .content');
    await inside('.text-window.open .card');
    await tapStick(page,13);
    await expect.poll(() => book.evaluate(el => el.scrollTop)).toBeGreaterThan(20);
    await expect(book).toHaveClass(/more-above.*more-below|more-below.*more-above/);
    await shot('book');
    await tap(page,1);
    await expect(page.locator('.text-window.open')).toHaveCount(0);
  });
}

for (const [width, height] of [[1280,800], [390,844]]) {
  test('lists scroll with a wheel or finger and show no scrollbar at ' + width, async ({page}, info) => {
    await page.setViewportSize({width,height});
    await enterGame(page,false);
    const open = async name => { const menu = page.locator('.game-menu-pane'); await page.locator('.game-menu-btn').click(); if (['Skills','Outfit','Look at yourself'].includes(name)) await menu.getByRole('button',{name:'Character'}).click(); await menu.getByRole('button',{name,exact:true}).click(); };
    await open('Skills');
    // On a computer the column scrolls, with everything in it.
    const skills = page.locator(width === 1280 ? '.side-left .side-scroll' : '.skill-scroll');
    if (width === 1280) await skills.evaluate(el => { el.style.maxHeight = '120px'; }); // All of it fits there.
    await skills.hover();
    await page.mouse.wheel(0,80);
    await expect.poll(() => skills.evaluate(el => el.scrollTop)).toBeGreaterThan(0);
    expect(await bars(page)).toEqual([]);
    await page.screenshot({path:info.outputPath('skills-'+width+'x'+height+'.png')});
    await page.getByRole('button',{name:'Close skills'}).click();
    await open('Changelog');
    await page.locator('.changelog-list').hover();
    await page.mouse.wheel(0,300);
    await expect.poll(() => page.locator('.changelog-list').evaluate(el => el.scrollTop)).toBeGreaterThan(0);
    await page.keyboard.press('Escape');
    await open('Hotkeys');
    if (width === 1280) await page.getByRole('tab',{name:'Ring',exact:true}).click();
    // In a low window only the middle scrolls: the way out is whole from the start and stays where it is.
    const way = page.locator('.pad-hotkeys > .gp-touch'), middle = page.locator('.pad-hotkeys .pad-page');
    const whole = async () => {
      const button = await way.boundingBox(), panel = await page.locator('.pad-hotkeys').boundingBox();
      expect(button.y).toBeGreaterThan(panel.y);
      expect(button.y + button.height).toBeLessThanOrEqual(panel.y + panel.height);
      const rest = await middle.boundingBox(); // On a phone the button stands beside the title.
      expect(button.y + button.height <= rest.y + 1 || button.y >= rest.y + rest.height - 1).toBe(true);
      return button.y;
    };
    await whole();
    await page.setViewportSize({width,height:560});
    // The chat below finds its new place two frames after the window, and the panel stands above it.
    await page.evaluate(() => new Promise(done => { let left = 6; const frame = () => --left ? requestAnimationFrame(frame) : done(); frame(); }));
    const before = await whole();
    await expect(middle).toHaveClass(/more-below/);
    await middle.hover();
    await page.mouse.wheel(0,2000);
    await expect(middle).not.toHaveClass(/more-below/);
    expect(await whole()).toBeCloseTo(before,0);
    await page.screenshot({path:info.outputPath('hotkeys-low-'+width+'.png')});
    await page.setViewportSize({width,height});
    await page.locator('.pad-hotkeys .pad-card').getByRole('button',{name:/^(Change|Choose)…$/}).click();
    if (width === 1280) await page.locator('.pad-choices').evaluate(el => { el.style.maxHeight = '120px'; }); // All of it fits there.
    await expect(page.locator('.pad-choices')).toHaveClass(/more-below/);
    expect(await bars(page)).toEqual([]);
    await page.screenshot({path:info.outputPath('hotkeys-'+width+'x'+height+'.png')});
  });
}

for (const [width, height, tv] of [[1280,720,true], [390,844,false], [844,390,false]]) {
  test('long names and messages and many conversations stay usable at ' + width, async ({page}, info) => {
    await page.setViewportSize({width,height});
    await enterGame(page,tv);
    await page.evaluate(async () => {
      const [{createFullChatView}, {ChatManager}, {createVipList}] = await Promise.all(
        ['/src/lib/chat/FullChatView.ts','/src/lib/chat/ChatManager.ts','/src/lib/vipList.ts'].map(path => import(path)));
      // The first text in this font would reflow the tabs once more when it arrives.
      await Promise.all([500,700].map(weight => document.fonts.load(weight + ' 16px "Alegreya Sans"')));
      const manager = new ChatManager();
      for (let i=0;i<30;i++) manager.openPrivateChannel('Somebody Else ' + i, i === 29);
      window.testChat = createFullChatView(manager, {chat:{}}, () => {});
      window.testChat.open();
      for (let i=0;i<30;i++) manager.recordOwnPrivateMessage('Somebody Else 29', 'https://game.example/' + 'x'.repeat(300));
      window.testVip = createVipList({onAdd() {}, onRemove(guid) { window.removedVip = guid; }});
      window.testVip.setEntries(Array.from({length:20},(_,i) => ({guid:i+1, name:String.fromCharCode(65+i).repeat(30), online:false})));
    });
    const chat = page.locator('.full-chat.open');
    await expect(chat.locator('.full-chat-messages .msg').last()).toBeInViewport();
    await expect(chat.locator('.full-chat-tabs [aria-pressed=true]')).toBeInViewport({ratio:.9});
    await expect(chat.locator('.full-chat-input-row input')).toBeInViewport({ratio:1});
    expect(await chat.locator('.full-chat-messages').evaluate(el => [el.clientHeight > 90, el.scrollWidth - el.clientWidth])).toEqual([true,0]);
    expect(await bars(page)).toEqual([]);
    await page.screenshot({path:info.outputPath('chat-many-'+width+'x'+height+'.png')});
    const tabs = chat.locator('.full-chat-tabs');
    expect(await tabs.evaluate(el => {
      const tab = el.querySelector('button'), row = tab.offsetHeight + parseFloat(getComputedStyle(tab).marginBottom);
      return el.clientHeight / row;
    })).toBeCloseTo(height > width ? 5 : 2,1); // Whole rows, and more of them upright, where there is room.
    await tabs.hover();
    await page.mouse.wheel(0,-5000);
    await expect(tabs.getByRole('button',{name:'Default'})).toBeInViewport({ratio:.9});
    await page.evaluate(() => { window.testChat.close(); window.testVip.open(); });
    const vip = page.locator('.vip-list.open');
    const row = vip.locator('.row').first();
    await expect(row.locator('.remove')).toBeInViewport({ratio:1});
    expect(await vip.locator('.rows').evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0);
    await page.screenshot({path:info.outputPath('vip-long-'+width+'x'+height+'.png')});
    if (!tv) return;
    // Whatever moves the list, the button that is pressed is one that can be seen.
    for (let i=0;i<8;i++) await tapStick(page,13);
    await page.evaluate(() => { window.testPad.axes[3] = 1; });
    await page.waitForTimeout(400);
    await page.evaluate(() => { window.testPad.axes[3] = 0; });
    await expect(vip.locator('.remove:focus')).toBeInViewport({ratio:.9});
    const name = await vip.locator('.remove:focus').getAttribute('aria-label');
    await tap(page,0);
    expect(await page.evaluate(() => window.removedVip)).toBe(name.charCodeAt('Remove '.length) - 64);
  });
}

// Phones keep working (#859): the trade window is as wide as a phone allows, and still shows all three columns of both offers.
for (const [width, height] of [[375,667], [320,568], [1280,720]]) {
  test('a trade shows every item of both offers at ' + width, async ({page}, info) => {
    await page.setViewportSize({width,height});
    await enterGame(page,false);
    await page.evaluate(async () => {
      const [{bindTrade}, {GameProtocol}, {PacketDispatcher}, {InputPacket}, {OutputPacket}] = await Promise.all(
        ['/src/lib/jamera/tradeBinding.ts','/src/lib/net/7.6/GameProtocol.ts','/src/lib/net/common/PacketDispatcher.ts',
          '/src/lib/net/common/InputPacket.ts','/src/lib/net/common/OutputPacket.ts'].map(path => import(path)));
      const protocol = new GameProtocol(), dispatcher = new PacketDispatcher();
      bindTrade({getProtocol:() => protocol, getDispatcher:() => dispatcher, send() {}});
      const offer = (opcode, name) => {
        const out = new OutputPacket();
        out.addU8(opcode); out.addString(name); out.addU8(6);
        for (let i=0;i<6;i++) out.addU16(3031);
        dispatcher.dispatch(new InputPacket(out.toArrayBuffer()));
      };
      offer(protocol.serverOpcodes.TradeRequest,'Trinity');
      offer(protocol.serverOpcodes.TradeRequestAck,'Somebody with a very long name');
    });
    const pane = page.locator('.trade-pane');
    await expect(pane.locator('.trade-item')).toHaveCount(12);
    // Every item lies inside its own offer, and the offers inside the window.
    expect(await pane.evaluate(el => [...el.querySelectorAll('.trade-item')].filter(item => {
      const grid = item.closest('.trade-grid').getBoundingClientRect(), box = item.getBoundingClientRect(), frame = el.getBoundingClientRect();
      return box.left < grid.left - .5 || box.right > grid.right + .5 || grid.right > frame.right + .5 || box.width < 30;
    }).length)).toBe(0);
    await expect(pane).toBeInViewport({ratio:1});
    await page.screenshot({path:info.outputPath('trade-'+width+'x'+height+'.png')});
  });
}

for (const [width, height] of [[1280,720], [390,844]]) {
  test('reading older chat stays on the same line when the history is full at ' + width, async ({page}) => {
    await page.setViewportSize({width,height});
    await enterGame(page,false);
    await page.evaluate(async () => {
      const [{createFullChatView}, {ChatManager}] = await Promise.all(
        ['/src/lib/chat/FullChatView.ts','/src/lib/chat/ChatManager.ts'].map(path => import(path)));
      const manager = new ChatManager();
      window.say = text => manager.handleMessage({senderName:'Ann', messageType:'say', text, timestamp:1});
      for (let i=0;i<200;i++) window.say('line ' + i + (i % 3 ? '' : ' ' + 'long '.repeat(30))); // The history holds 200.
      createFullChatView(manager, {chat:{}}, () => {}).open();
    });
    const list = page.locator('.full-chat.open .full-chat-messages');
    /** The first line in view, and how far its top is above the list's. */
    const reading = () => list.evaluate(el => {
      const line = [...el.children].find(row => row.offsetTop + row.offsetHeight > el.scrollTop);
      return [line.textContent, Math.round(el.scrollTop - line.offsetTop)];
    });
    await list.evaluate(el => { el.scrollTop = el.scrollHeight / 2 + 7; });
    const before = await reading();
    await page.evaluate(() => { for (let i=0;i<7;i++) window.say('new ' + i + ' long '.repeat(i * 9)); });
    await expect(list.locator('.msg').last()).toContainText('new 6');
    expect(await reading()).toEqual(before);
    // At the newest line the list follows what comes in.
    await list.evaluate(el => { el.scrollTop = el.scrollHeight; });
    await page.evaluate(() => window.say('the last word'));
    await expect(list.locator('.msg').last()).toBeInViewport();
  });
}
