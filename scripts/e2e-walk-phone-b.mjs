/* global document, window */
import {expect, test} from '@playwright/test';
import {mockAssets} from './mock-assets.mjs';

test.use({hasTouch:true, isMobile:true});

async function play(page) {
  for (const [file,body] of Object.entries(mockAssets)) await page.route('**/assets/760/' + file, route => route.fulfill({body}));
  await page.goto('/play.html?autologin=0&telemetry=0&proxy=ws://127.0.0.1:18090');
  await page.getByLabel('Account number',{exact:true}).fill('1');
  await page.getByLabel('Password',{exact:true}).fill('mock');
  await page.getByRole('button',{name:'Log in'}).tap();
  await page.getByRole('button',{name:/Trinity/}).tap();
  await page.waitForFunction(() => window.jameraWorld?.playerCreatureId && !document.querySelector('.login-backdrop'));
  await page.evaluate(() => document.fonts.ready);
}

function inside(box, room) {
  expect(box.x).toBeGreaterThanOrEqual(room.x - 1);
  expect(box.y).toBeGreaterThanOrEqual(room.y - 1);
  expect(box.x + box.width).toBeLessThanOrEqual(room.x + room.width + 1);
  expect(box.y + box.height).toBeLessThanOrEqual(room.y + room.height + 1);
}

// Check siblings against their actual window, including buttons in a scrolling row.
async function separate(parent, selector) {
  const room = await parent.boundingBox(), boxes = [];
  for (const item of await parent.locator(selector).all()) {
    const box = await item.boundingBox();
    expect(box, selector).toBeTruthy();
    inside(box, room);
    for (const other of boxes) {
      expect(box.x >= other.x + other.width || other.x >= box.x + box.width ||
        box.y >= other.y + other.height || other.y >= box.y + box.height, selector).toBe(true);
    }
    boxes.push(box);
  }
  expect(boxes.length, selector).toBeGreaterThan(0);
}

async function uncut(items) {
  expect(await items.evaluateAll(nodes => nodes.filter(el => el.scrollWidth > el.clientWidth + 1 ||
    el.scrollHeight > el.clientHeight + 1).map(el => el.textContent))).toEqual([]);
}

for (const [width,height] of [[390,844],[390,664],[844,390],[667,375]]) {
  test('phone walk B at ' + width + 'x' + height, async ({page},info) => {
    test.setTimeout(180_000);
    await page.setViewportSize({width,height});
    await play(page);
    const upright = height > width, screen = {x:0,y:0,width,height};
    const cdp = await page.context().newCDPSession(page);
    const touch = (type, point) => cdp.send('Input.dispatchTouchEvent',{type,touchPoints:point ? [point] : []});
    let step = 0;
    const shot = name => page.screenshot({path:info.outputPath(String(++step).padStart(2,'0') + '-' + name + '.png')});
    async function press(item, name) {
      const box = await item.boundingBox();
      inside(box, screen);
      await touch('touchStart',{x:box.x + box.width/2,y:box.y + box.height/2});
      await shot(name + '-pressed');
      await touch('touchEnd');
    }
    async function swipe(list, name, horizontal = false, back = false) {
      const box = await list.boundingBox();
      const point = t => ({x:box.x + box.width*(horizontal ? t : .25), y:box.y + box.height*(horizontal ? .5 : t)});
      await touch('touchStart',point(back ? .1 : .9));
      for (let i = 1; i <= 10; i++) {
        await touch('touchMove',point(back ? .1 + .08*i : .9 - .08*i));
        await page.waitForTimeout(16);
      }
      await shot(name + '-drag');
      await touch('touchEnd');
      await shot(name);
    }
    const menu = page.locator('.game-menu-btn'), chatButton = page.locator('.chat-open-btn');
    const quick = page.locator('.quick-chat'), full = page.locator('.full-chat'), settings = page.locator('.settings-pane');
    const shop = page.locator('.shop-pane');
    async function closed(name) {
      await expect(page.locator('.game-menu-pane.open,.settings-pane.open,.full-chat.open,.quick-chat.open,.shop-pane:not([hidden])')).toHaveCount(0);
      await expect(chatButton).toHaveAttribute('aria-pressed','false');
      await expect(page.locator('.joystick')).toBeVisible();
      await separate(page.locator('body'),'.game-menu-btn,.chat-open-btn,.menu-quick-btn');
      await shot(name);
    }
    async function fromMenu(name) {
      await press(menu,'menu');
      const item = page.locator('.game-menu-pane').getByRole('button',{name,exact:true});
      await expect(item).toBeVisible();
      await shot('menu');
      await item.tap();
    }

    await shot('start');
    if (await quick.isVisible()) await chatButton.tap();
    await closed('rest');
    const restingMenu = await menu.screenshot();
    await fromMenu('Settings');
    const help = settings.locator('.settings-help'), list = settings.locator('.settings-list');
    await expect(help).toContainText('Full attack hits harder');
    await shot('settings');
    await settings.getByRole('tab',{name:'Display'}).tap();
    await expect(help).toContainText('Shown under the bars');
    await shot('display');
    const space = await help.boundingBox(), place = await list.boundingBox();
    for (let i = 0; i < 10 && await list.evaluate(el => el.scrollTop + el.clientHeight < el.scrollHeight - 1); i++) {
      await swipe(list,'settings-scroll');
    }
    const first = await list.locator('.selected').boundingBox();
    expect(first.y + first.height).toBeLessThanOrEqual(place.y);
    await expect(help).toBeEmpty();
    expect(await help.boundingBox()).toEqual(space);
    expect(await list.boundingBox()).toEqual(place);
    await shot('explanation-cleared');
    const next = list.locator('.settings-row',{hasText:'Keep chat in view'});
    inside(await next.boundingBox(),place);
    await press(next.locator('.gp-label'),'setting');
    await expect(next).toHaveClass(/selected/);
    await expect(help).toContainText('messages fade');
    expect(await help.boundingBox()).toEqual(space);
    await separate(settings,'.gp-head,.settings-tabs,.settings-list,.settings-help');
    await uncut(help);
    await shot('explained');
    const closeSettings = settings.locator('.gp-close');
    await closeSettings.tap();
    await closed('settings-closed');
    expect((await menu.screenshot()).equals(restingMenu)).toBe(true);
    await fromMenu('Settings');
    await expect(help).toContainText('Full attack hits harder');
    await shot('settings-again');
    await closeSettings.tap();
    await closed('settings-closed-again');

    await press(chatButton,'chat');
    const tabs = quick.locator('.quick-chat-tabs'), active = tabs.locator('.active');
    await expect(tabs).toContainText('Help');
    await expect(active).toHaveText('Default');
    inside(await active.boundingBox(),await tabs.boundingBox());
    await separate(quick,'.quick-chat-head,.quick-chat-messages,.quick-chat-input-row');
    await separate(quick.locator('.quick-chat-head'),'.quick-chat-tabs,.quick-chat-head-actions button:visible');
    await shot('chat');
    if (!upright) {
      await expect(tabs).toHaveClass(/more-right/);
      await expect(tabs).not.toHaveClass(/more-left/);
      await expect(tabs).not.toHaveCSS('mask-image','none');
      // Tap the part of Server Log in view without Playwright scrolling it first.
      const log = await tabs.getByText('Server Log').boundingBox(), row = await tabs.boundingBox();
      await page.touchscreen.tap(log.x + 8,log.y + log.height/2);
      await expect(active).toHaveText('Server Log');
      inside(await active.boundingBox(),row);
      await uncut(active);
      await shot('server-log');
      for (let i = 0; i < 6 && await tabs.evaluate(el => el.scrollLeft + el.clientWidth < el.scrollWidth - 1); i++) {
        await swipe(tabs,'channels-left',true);
      }
      await expect(tabs).toHaveClass(/more-left/);
      await expect(tabs).not.toHaveClass(/more-right/);
      await tabs.getByText('Help').tap();
      await expect(active).toHaveText('Help');
      inside(await active.boundingBox(),row);
      await shot('help');
      await swipe(tabs,'channels-right',true,true);
      await quick.locator('.quick-chat-close').tap();
      await closed('chat-closed');
      await chatButton.tap();
      await expect(active).toHaveText('Help');
      inside(await active.boundingBox(),row);
      await shot('chat-again');
    }
    await quick.locator('.quick-chat-channels').tap();
    const picker = full.locator('.chat-channel-list');
    await expect(picker.locator('button')).toHaveText(['Game-Chat','Trade','RL-Chat','Help']);
    await shot('channels');
    await picker.getByText('RL-Chat').tap();
    const rows = full.locator('.full-chat-tabs'), chosen = rows.locator('[aria-pressed=true]');
    await expect(chosen).toHaveText('RL-Chat');
    await shot('joined');
    await separate(full.locator('.gp-tabs'),'.full-chat-tabs,:scope > button:visible');
    await separate(full.locator('.full-chat-card'),'.gp-tabs,.full-chat-messages,.full-chat-input-row');
    if (upright) {
      const area = await rows.boundingBox();
      expect(area.height).toBeGreaterThan(96);
      expect(area.height).toBeLessThanOrEqual(height*.34 + 1);
      await separate(rows,'button');
      await uncut(rows.locator('span'));
      await expect(rows).not.toHaveClass(/more-above|more-below/);
      // Private conversations from the mock fill the remaining rows.
      for (const name of ['Green Dragon','Golden Dragon','Silver Dragon','Copper Dragon']) {
        await full.locator('.full-chat-new').tap();
        await full.getByLabel('Name of the player').fill(name);
        await shot('new-channel');
        await full.locator('.full-chat-private button').tap();
        await expect(chosen).toHaveText(name);
        inside(await chosen.boundingBox(),await rows.boundingBox());
        await shot('private-channel');
      }
      await expect(rows).toHaveClass(/more-above/);
      await expect(rows).not.toHaveCSS('mask-image','none');
      await swipe(rows,'earlier-channels',false,true);
      await expect(rows).toHaveClass(/more-below/);
    }
    await rows.getByText('Default').tap();
    await expect(chosen).toHaveText('Default');
    inside(await chosen.boundingBox(),await rows.boundingBox());
    await shot('default');
    await full.locator('.full-chat-close').tap();
    if (upright) {
      await expect(quick).toBeVisible();
      await shot('small-again');
      await chatButton.tap();
    }
    await closed('channels-closed');
    if (upright) {
      await fromMenu('Chat');
      await expect(chosen).toHaveText('Default');
      await shot('full-chat-again');
      await full.locator('.full-chat-close').tap();
      await closed('full-chat-closed-again');
    }

    await chatButton.tap();
    await expect(active).toHaveText('Default');
    async function say(text) {
      await quick.getByLabel('Chat message').fill(text);
      await shot('say-' + text.replace(' ','-'));
      await press(quick.getByRole('button',{name:'Send message'}),'send');
    }
    await say('fixture npc');
    await expect.poll(() => page.evaluate(() => window.jameraChat.manager.talk.near)).toContain('Sam');
    await say('hi');
    await expect(active).toHaveText('NPCs');
    await expect(quick.locator('.quick-chat-messages')).toContainText('trade');
    await shot('greeting');
    const chosenItem = shop.locator('.row[aria-selected=true] .label');
    async function checkShop(name) {
      await shot(name);
      inside(await shop.boundingBox(),screen);
      await expect(shop.locator('.gp-title')).toHaveText('Sam');
      await expect(shop.locator('.capacity')).toBeVisible();
      await separate(shop,'.gp-head,.gp-tabs,.gp-list,.total');
      await separate(shop.locator('.gp-head'),'.gp-title,.money,.capacity,.gp-close');
      await separate(shop.locator('.total'),'.summary > *,.confirm');
      await separate(shop.locator('.gp-list'),'.row');
      const positions = [];
      for (const row of await shop.locator('.row').all()) {
        await separate(row,'.gp-item,.label,.price,.owned,.weight:visible,.gp-stepper');
        const label = await row.locator('.label').boundingBox();
        expect(label.width).toBeGreaterThanOrEqual(120);
        const price = await row.locator('.price').boundingBox(), count = row.locator('.owned'), owned = await count.count() ? await count.boundingBox() : null; // Only when selling.
        positions.push([price.x,price.y,owned?.x,owned?.y]);
      }
      expect(positions[0][0]).toBe(positions[1][0]);
      expect(positions[0][2]).toBe(positions[1][2]);
      if (await shop.locator('.confirm').isEnabled()) await separate(shop.locator('.gp-stepper'),'button,output');
      await uncut(shop.locator('.gp-title,.gp-amount,.gp-label,.price,.owned,.sum,output'));
      return positions;
    }
    await say('trade');
    await expect(shop.locator('.money')).toHaveText('Gold 50');
    await expect(shop.locator('.price')).toHaveText(['4 gold','3 gold']);
    const buying = await checkShop('buy');
    await shop.getByText('Bread',{exact:true}).tap();
    await expect(chosenItem).toHaveText('Bread');
    expect(await checkShop('bread')).toEqual(buying);
    await press(shop.getByLabel('More'),'more');
    await expect(shop.locator('output')).toHaveText('2');
    await shot('buy-two');
    await shop.locator('.confirm').tap();
    await expect(shop.locator('.money')).toHaveText('Gold 44');
    await shot('bought');
    await shop.locator('[data-shop-side=sell]').tap();
    await expect(shop.locator('.owned')).toHaveText(['×4','×0']);
    await expect(shop.locator('.price')).toHaveText(['1 gold','2 gold']);
    const selling = await checkShop('sell');
    await shop.getByText('Bag',{exact:true}).tap();
    await expect(shop.locator('.confirm')).toBeDisabled();
    await expect(shop.locator('.gp-stepper')).toHaveCount(0);
    expect(await checkShop('none-to-sell')).toEqual(selling);
    await shop.getByText('Bread',{exact:true}).tap();
    await shot('bread-again');
    await shop.getByLabel('More').tap();
    expect(await checkShop('sell-two')).toEqual(selling);
    await shop.locator('.confirm').tap();
    await expect(shop.locator('.money')).toHaveText('Gold 46');
    await expect(shop.locator('.owned').first()).toHaveText('×2');
    await shot('sold');
    await shop.locator('.gp-close').tap();
    await expect(shop).toBeHidden();
    await shot('shop-closed');
    await say('trade');
    await expect(chosenItem).toHaveText('Bag');
    await expect(shop.locator('[data-shop-side=buy]')).toHaveAttribute('aria-pressed','true');
    await checkShop('shop-again');
    await shop.locator('.gp-close').tap();
    await expect(shop).toBeHidden();
    await shot('shop-closed-again');
    await chatButton.tap();
    await closed('finished');
  });
}
