import { expect, test } from '@playwright/test';
import { mockAssets } from './mock-assets.mjs';
import { waitForBounces } from './lib/pressBounce.mjs';

const menu = page => page.locator('.game-menu-btn');
const pane = page => page.locator('.game-menu-pane.open');
const dialog = page => page.locator('.discover');
const entry = (page, name) => pane(page).getByRole('button', {name, exact:true});
const offer = 'can discover-v1';
const arch = {id:'arch', kind:'sign', town:'Ribbon Wood', x:23, y:19, z:7, weight:1,
  level:3, been:true, title:'The crooked arch', nudge:'Look for a blue stone.'};
const list = (points = [arch], next = null, total = points.length) =>
  'd1 page ' + JSON.stringify({rev:'b', next, total, langs:['en','es'], points});
const story = (fields = {}) => 'd1 reveal ' + JSON.stringify({id:arch.id, level:3, been:true,
  title:arch.title, story:'The stone sang.', part:1, parts:1, ...fields});
const reply = (page, ...texts) => page.evaluate(texts => texts.forEach(window.reply), texts);
/** The page opens on what is still to discover; the places here are visited ones. */
const found = (page, press = 'click') => dialog(page).getByRole('button', {name:/^Discovered/})[press]();
const sent = page => page.evaluate(() => window.sent);

async function play(page) {
  const assets = {...mockAssets, 'manifest.json':JSON.stringify({files:{dat:'Tibia.dat',spr:'Tibia.spr',otb:'items.otb'}})};
  for (const [file, body] of Object.entries(assets)) {
    await page.route('**/assets/860/' + file, route => route.fulfill({body}));
  }
  await page.goto('/play.html?tv=0&autologin=0&telemetry=0&version=860&server=local');
  await page.getByLabel('Account name', {exact:true}).fill('mockaccount');
  await page.getByLabel('Password', {exact:true}).fill('mock');
  await page.getByRole('button', {name:'Log in'}).click();
  await page.evaluate(async () => {
    const {GameClient} = await import('/src/lib/net/common/GameClient.ts');
    const {InputPacket} = await import('/src/lib/net/common/InputPacket.ts');
    const {OutputPacket} = await import('/src/lib/net/common/OutputPacket.ts');
    // Observe the first get too. The mock supplies loot, we supply Discover at the same dispatcher.
    const send = GameClient.prototype.send;
    window.sent = [];
    GameClient.prototype.send = function(packet, player) {
      const input = new InputPacket(packet.toArrayBuffer());
      const op = input.getU8();
      if (op === 0x32 && input.getU8() === 70) window.sent.push(input.getString());
      else if ((op >= 0x64 && op <= 0x6d) || [0x8f,0x96,0xa1,0xbe].includes(op)) window.sent.push([...packet.toUint8Array()]);
      return send.call(this, packet, player);
    };
    window.inject = write => {
      const out = new OutputPacket();
      write(out);
      window.jameraClient.getDispatcher().dispatch(new InputPacket(out.toArrayBuffer()));
    };
    window.reply = text => window.inject(out => {
      out.addU8(0x32); out.addU8(70); out.addString(text);
    });
  });
  await page.locator('.characters .login-row').first().click();
  await page.waitForFunction(() => window.jameraWorld?.tileRevision && window.jameraPixi?.stage.children.length);
  await page.evaluate(() => document.fonts.ready);
  expect(await sent(page)).toEqual(['get']);
}

async function open(page, touch = false) {
  const press = touch ? 'tap' : 'click';
  await menu(page)[press]();
  await entry(page, 'Discover')[press]();
  await expect(dialog(page)).toBeVisible();
}

test('Discover keeps focus through place and language changes during combat', async ({page}) => {
  await play(page);
  await page.keyboard.press('Space');
  const attack = [0xa1,1,0,0,64]; // Nearest mock monster.
  expect(await sent(page)).toEqual(['get',attack]);
  await reply(page, 'end', offer, offer);
  await menu(page).click();
  const buttons = pane(page).locator('button:visible');
  const order = await buttons.allTextContents();
  await entry(page, 'Discover').click();
  await reply(page, list());
  await found(page);
  const hook = dialog(page).locator('.hook');
  const inside = () => dialog(page).evaluate(el => el.contains(document.activeElement));
  await hook.press('Enter');
  await reply(page, story({story:'The green stone. '.repeat(130)}));
  await expect(dialog(page).locator('.story')).toBeVisible();
  expect.soft(await inside(), 'story focus').toBe(true);
  for (const key of ['ArrowUp','ArrowDown','ArrowLeft','ArrowRight','w','a','s','d','1','6','Enter']) {
    await page.keyboard.press(key);
  }
  await dialog(page).getByText('Español').click();
  await reply(page, list([{...arch,lang:'es',nudge:'Busca una piedra azul.'}]));
  expect.soft(await inside(), 'language focus').toBe(true);
  await page.keyboard.press('Escape');
  await expect(dialog(page)).toHaveCount(0);
  expect(await sent(page)).toEqual(['get',attack,'d1 list -','d1 hint arch 3','d1 list - es']);
  await menu(page).click();
  await expect(buttons).toHaveText(order);
  await entry(page, 'Discover').click();
  await reply(page, list());
  await page.keyboard.press('Tab');
  await expect(dialog(page).locator('.gp-close')).toBeFocused();
  const chat = page.locator('.quick-chat input');
  for (let i=0; i<10; i++) {
    await page.keyboard.press('Shift+Tab');
    if (await chat.evaluate(el => el === document.activeElement)) break;
  }
  expect.soft(await inside(), 'Tab stays in Discover').toBe(true);
  await page.keyboard.press('w');
  expect.soft(await chat.inputValue(), 'movement keys never enter chat').toBe('');
  await page.keyboard.press('Escape');
  expect(await dialog(page).count(), 'one Escape closes Discover').toBe(0);
});

test('Alt+Q loots beside a body once Discover is closed, like after every window', async ({page},info) => {
  await play(page);
  const shot = name => page.screenshot({path:info.outputPath(name + '.png')});
  const loot = page.locator('.side-worn .combat-buttons .loot-nearby');
  await expect(loot).toHaveCount(1);
  await expect(loot).toBeHidden();
  await shot('01-rest');
  await page.evaluate(() => window.jameraClient.send(window.jameraClient.getProtocol().chat.buildSay('fixture body')));
  await expect(loot).toBeVisible();
  await shot('02-beside-body');
  await reply(page, offer);
  await open(page);
  await reply(page, list());
  const packets = async () => (await sent(page)).filter(p => p[0] === 0x8f);
  await page.keyboard.press('Alt+KeyQ');
  expect(await packets()).toEqual([]);
  await shot('03-discover');
  await page.keyboard.press('Escape');
  await expect(dialog(page)).toHaveCount(0);
  await loot.click({trial:true});
  await shot('04-closed');
  const before = (await packets()).length;
  await page.keyboard.press('Alt+KeyQ');
  expect((await packets()).slice(before)).toEqual([[0x8f,2]]);
  await page.keyboard.down('ArrowRight');
  await page.waitForFunction(() => window.jameraWorld.playerX >= 102);
  await page.keyboard.up('ArrowRight');
  await expect(loot).toBeHidden();
  await shot('05-away');
});

test.describe('touch', () => {
  test.use({hasTouch:true, isMobile:true, viewport:{width:390,height:844}});

  test('the story scrolls and turns with the phone without sending taps to the world', async ({page}) => {
    await play(page);
    await reply(page, offer);
    const cdp = await page.context().newCDPSession(page);
    const finger = (type, ...touchPoints) => cdp.send('Input.dispatchTouchEvent',{type,touchPoints});
    const word = 'a'.repeat(60);
    const text = (word + ' ').repeat(40);
    const content = dialog(page).locator('.gp-list');
    async function scroll() {
      const b = await content.boundingBox();
      const x = b.x + b.width/2, y = b.y + b.height*.8;
      const top = await content.evaluate(el => el.scrollTop);
      await finger('touchStart',{x,y});
      for (let i=1;i<=8;i++) await finger('touchMove',{x,y:y-b.height*i/16});
      await finger('touchEnd');
      await expect.poll(() => content.evaluate(el => el.scrollTop)).toBeGreaterThan(top);
      // It rolls on for a moment, and a tap would only stop it.
      let last = -1;
      await expect.poll(async () => last === (last = await content.evaluate(el => el.scrollTop)), {intervals:[150]}).toBe(true);
      return {x,y};
    }
    for (const [width,height] of [[320,568],[568,320],[390,844],[844,390]]) {
      await page.setViewportSize({width,height});
      await waitForBounces(page);
      const home = await menu(page).boundingBox();
      await open(page, true);
      const places = Array.from({length:6}, (_,i) => ({...arch,id:i ? 'stone'+i : arch.id,town:word,nudge:word}));
      await reply(page, list(places));
      await found(page, 'tap');
      await waitForBounces(page);
      await scroll();
      await dialog(page).locator('.hook').first().tap();
      await reply(page, story({story:text}));
      await expect(dialog(page).locator('.story')).toBeVisible();
      await waitForBounces(page);
      expect.soft(await content.evaluate(el => el.scrollWidth <= el.clientWidth), String(width)).toBe(true);
      const {x,y} = await scroll();
      await page.touchscreen.tap(2, height/2);
      await expect(dialog(page)).toBeVisible();
      await finger('touchStart',{x:x-15,y,id:1},{x:x+15,y,id:2});
      await finger('touchMove',{x:x-70,y,id:1},{x:x+70,y,id:2});
      await finger('touchEnd');
      await finger('touchStart',{x,y});
      await page.waitForTimeout(650);
      await finger('touchEnd');
      await page.setViewportSize({width:height,height:width});
      await waitForBounces(page);
      await expect(dialog(page).locator('.story')).toHaveText(text);
      await expect(dialog(page).locator('.gp-close')).toBeInViewport({ratio:1});
      await page.setViewportSize({width,height});
      await dialog(page).locator('.gp-close').tap();
      await expect(dialog(page)).toHaveCount(0);
      await waitForBounces(page);
      expect.soft(await menu(page).boundingBox()).toEqual(home);
    }
    expect(await sent(page)).toEqual(['get',...Array(4).fill(['d1 list -','d1 hint arch 3']).flat()]);
  });
});

test('a newly visited mystery stays in view among 300 places', async ({page}) => {
  await play(page);
  await reply(page, offer);
  await open(page);
  const word = 'a'.repeat(60);
  const points = Array.from({length:300}, (_,i) => ({
    ...arch,id:String(i),title:'Stone ' + i,nudge:(word + ' ').repeat(3),warnings:[word],
  }));
  points[229] = {...arch,id:'229',been:false,title:undefined,level:1,kind:'something',nudge:undefined};
  const pages = () => Array.from({length:50}, (_,i) => list(points.slice(i*6,i*6+6), i===49 ? null : 'p'+i, 300));
  const content = dialog(page).locator('.gp-list');
  const redraw = async texts => {
    await reply(page,...texts.slice(0,-1));
    return content.evaluate((el,last) => {
      const t = performance.now();
      window.reply(last);
      void el.scrollHeight; // Include layout.
      return performance.now()-t;
    },texts.at(-1));
  };
  const listMs = await redraw(pages());
  await expect(content.locator('.place')).toHaveCount(1);
  await found(page);
  await expect(content.locator('.place')).toHaveCount(299);
  const hook = content.locator('.hook').nth(229); // The one to discover is not among them.
  await waitForBounces(page);
  await hook.evaluate(el => el.scrollIntoView({block:'center'}));
  await hook.click();
  const parts = Array.from({length:30}, (_,i) =>
    story({id:'230',title:'Stone 230',story:String(i%10).repeat(3400),part:i+1,parts:30}));
  const storyMs = await redraw(parts.reverse());
  console.log('Discover redraw including layout (ms)', {listMs, storyMs});
  expect(await content.locator('.story').evaluate(el => el.textContent.length)).toBe(102000);
  expect(await content.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  await hook.click();
  await waitForBounces(page);
  await expect(hook).toBeInViewport();

  await dialog(page).getByRole('button', {name:/^To discover/}).click();
  await content.getByText('Give me a hint').click();
  await reply(page, 'd1 reveal ' + JSON.stringify({id:'229', level:2, been:true, nudge:arch.nudge}));
  expect((await sent(page)).at(-1)).toBe('d1 list -');
  points[229] = {...arch,id:'229'};
  await reply(page,...pages());
  await waitForBounces(page);
  const visit = content.getByText(arch.title);
  await expect(visit).toHaveCount(1);
  await expect(visit).toBeInViewport();
});

test('Discover releases the menu and old story across reconnect, death and logout', async ({page}) => {
  let socket;
  await page.routeWebSocket(/\/game(\?|$)/, route => {
    socket = route;
    route.connectToServer();
  });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await play(page);
  const characters = page.locator('.characters .login-row');
  const fresh = async n => {
    await page.waitForFunction(count => window.sent.filter(p => p === 'get').length >= count, n, {timeout:8000});
    await expect(dialog(page)).toHaveCount(0);
    await expect(menu(page)).toHaveCount(1);
    await menu(page).click();
    await expect(pane(page)).toBeVisible();
    await expect(entry(page, 'Discover')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await reply(page, 'end', offer);
    await open(page);
    await expect(dialog(page).locator('.place')).toHaveCount(0);
  };
  await fresh(1);
  await socket.close();
  await fresh(2);
  await reply(page, list());
  await found(page);
  await dialog(page).locator('.hook').click();
  await reply(page, story({parts:2,story:'Old beginning'}));
  await socket.close();
  await fresh(3);
  await reply(page, list());
  await found(page);
  await dialog(page).locator('.hook').click();
  await reply(page, story({parts:2,part:2,story:'ending.'}));
  await expect(dialog(page).locator('.story')).toHaveCount(0);
  await page.evaluate(() => {
    Object.defineProperty(document,'hidden',{value:true,configurable:true});
    document.dispatchEvent(new Event('visibilitychange'));
    window.dispatchEvent(new PageTransitionEvent('pagehide',{persisted:true}));
    document.dispatchEvent(new Event('freeze'));
    document.dispatchEvent(new Event('resume'));
    delete document.hidden;
    window.dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true}));
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await reply(page, story({parts:2,story:'New '}));
  await expect(dialog(page).locator('.story')).toHaveText('New ending.');
  await socket.close();
  await fresh(4);
  await reply(page, list());
  await page.evaluate(() => window.inject(out => out.addU8(0x28)));
  const proceed = page.locator('.death-dialog .ok');
  await expect(proceed).toBeFocused();
  await proceed.click(); // Straight back into the game with the same character.
  await expect(dialog(page)).toHaveCount(0);
  await fresh(5);
  await reply(page, list());
  await page.keyboard.press('Tab');
  await expect(dialog(page).locator('.gp-close')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(dialog(page)).toHaveCount(0);
  await expect(pane(page)).toHaveCount(0);
  await menu(page).click();
  await entry(page, 'Log out').click();
  await expect(characters.first()).toBeVisible();
  await expect(menu(page)).toHaveCount(0);
  await expect(dialog(page)).toHaveCount(0);
  await page.getByRole('button',{name:'Back to login'}).click();
  await page.getByLabel('Account name',{exact:true}).fill('secondmock');
  await page.getByLabel('Password',{exact:true}).fill('mock');
  await page.getByRole('button',{name:'Log in'}).click();
  await characters.first().click();
  await fresh(6);
  await reply(page, list([]));
  await expect(dialog(page)).toContainText('Nothing to discover here yet.');
  // Simulate the client-visible part of a takeover, removal without reappearance.
  await page.evaluate(() => window.inject(out => {
    const w = window.jameraWorld;
    out.addU8(0x6c); out.addPosition(w.playerX,w.playerY,w.playerZ); out.addU8(1);
  }));
  await expect(characters.first()).toBeVisible();
  await expect(dialog(page)).toHaveCount(0);
  await expect(menu(page)).toHaveCount(0);
  expect((await sent(page)).filter(p => p === 'get')).toHaveLength(6);
  expect(errors).toEqual([]);
});
