import {expect, test} from '@playwright/test';
import {carriedAssets} from './mock-assets.mjs';
import {differentPixels} from './lib/pictures.mjs';

// #969. Run one phone at a time. INVENTORY_SHOTS gets one folder per size.
test.describe.configure({mode:'serial'});
test.use({hasTouch:true,isMobile:true});

const button = (where, name) => where.getByRole('button',{name,exact:true});
const sizes = [[430,932],[390,844],[360,640],[320,568],[844,390],[667,375],[640,360]];

for (const [width,height] of sizes) test('sort on one page at ' + width + 'x' + height, async ({page},info) => {
  test.setTimeout(120_000);
  await page.setViewportSize({width,height});
  const sent = [];
  let server, slow = false, release;
  await page.routeWebSocket(/\/game(\?|$)/, route => {
    server = route.connectToServer();
    route.onMessage(message => {
      if (Buffer.isBuffer(message)) sent.push(message);
      server.send(message);
    });
    server.onMessage(message => {
      if (slow && message[2] === 0x6e) release = () => route.send(message);
      else route.send(message);
    });
  });
  const packets = op => sent.filter(message => message[2] === op);
  const fixture = words => server.send(Buffer.from([4 + words.length,0,0x96,1,words.length,0,...Buffer.from(words)]));
  for (const [name,body] of Object.entries(carriedAssets)) await page.route('**/assets/760/' + name, r => r.fulfill({body}));
  await page.goto('/play.html?tv=0&autologin=0&telemetry=0&proxy=ws://127.0.0.1:18090');
  await page.getByLabel('Account number',{exact:true}).fill('1');
  await page.getByLabel('Password',{exact:true}).fill('1');
  await button(page,'Log in').tap();
  await page.getByRole('button',{name:/Trinity/}).tap();
  await page.waitForFunction(() => window.jameraWorld?.playerCreatureId && window.jameraPixi?.stage.children.length && !document.querySelector('.login-backdrop'));
  await page.evaluate(() => document.fonts.ready);
  const chat = page.locator('.quick-chat'), bag = page.locator('.menu-quick-btn.inventory'), inventory = page.locator('.inventory-page');
  const pack = inventory.locator('.pack'), items = pack.locator('.cell.filled'), other = inventory.locator('.other');
  const worn = inventory.locator('.worn'), boots = worn.locator('[data-place="8"]');
  const hint = page.locator('.use-with-hint'), close = inventory.locator('.close'), drop = inventory.locator('.drop');
  const row = page.locator('.body-row'), sheet = page.locator('.action-sheet');
  const cdp = await page.context().newCDPSession(page);
  const touch = (type, ...touchPoints) => cdp.send('Input.dispatchTouchEvent',{type,touchPoints});
  const down = async locator => {
    await locator.scrollIntoViewIfNeeded();
    const {x,y,width,height} = await locator.boundingBox();
    await touch('touchStart',{x:x+width/2,y:y+height/2});
  };
  const path = process.env.INVENTORY_SHOTS ?? info.outputPath('inventory');
  let step = 0;
  async function shot(name) {
    const image = await page.screenshot({path:path + '/' + width + 'x' + height + '/' + String(++step).padStart(2,'0') + '-' + name + '.png'});
    if (await inventory.isVisible()) {
      const bad = await inventory.evaluate(el => {
        const problems = [], page = el.getBoundingClientRect(), middle = el.querySelector('.gp-list').getBoundingClientRect();
        const inside = (a,b) => a.left >= b.left && a.right <= b.right && a.top >= b.top && a.bottom <= b.bottom;
        const overlaps = (a,b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
        if (!inside(page,{left:0,top:document.querySelector('.hud').getBoundingClientRect().bottom,right:innerWidth,bottom:innerHeight})) problems.push('page outside game or over bars');
        if (el.scrollWidth > el.clientWidth || el.scrollHeight > el.clientHeight) problems.push('the page itself scrolls');
        const controls = [];
        for (const part of el.querySelectorAll('button,input,.cell,.slot')) {
          const box = part.getBoundingClientRect(), name = part.className || part.tagName;
          if (part.matches('.cell,.slot')) {
            if (Math.min(box.width,box.height) < 40 || Math.max(box.width,box.height) > 48) problems.push('cell size ' + name);
          } else if (Math.min(box.width,box.height) < 44) problems.push('button size ' + name);
          const scrolls = !!part.closest('.gp-list');
          if (!scrolls && (!inside(box,page) || overlaps(box,middle))) problems.push('outside or over the list ' + name);
          for (const other of controls) if (scrolls === other.scrolls && overlaps(box,other.box)) problems.push(name + ' over ' + other.name);
          controls.push({box,name,scrolls});
          if (parseFloat(getComputedStyle(part).fontSize) < 11) problems.push('small text ' + name);
        }
        for (const up of el.querySelectorAll('.up')) {
          if (!inside(up.getBoundingClientRect(),up.parentElement.getBoundingClientRect())) problems.push('clipped Up');
        }
        if (!inside(middle,page)) problems.push('list outside the page');
        const title = el.querySelector('.gp-title');
        if (title.scrollWidth > title.clientWidth) problems.push('cut title');
        for (const button of el.querySelectorAll('button')) {
          if (button.scrollWidth > button.clientWidth || button.scrollHeight > button.clientHeight) problems.push('cut button ' + button.className);
        }
        if (!document.querySelector('.action-sheet')) {
          const close = el.querySelector('.close'), rect = close.getBoundingClientRect();
          if (!close.contains(document.elementFromPoint(rect.x + rect.width/2,rect.y + rect.height/2))) problems.push('covered close button');
        }
        for (const line of document.querySelectorAll('.game-message-overlay .message')) {
          const box = line.getBoundingClientRect();
          if (innerWidth > innerHeight) {
            if (overlaps(box,page)) problems.push('message over the page');
          } else if (!line.hidden) {
            const bar = el.querySelector('.bar').getBoundingClientRect();
            if (!el.contains(line) || !inside(box,page) || box.top < middle.bottom || box.bottom > bar.top ||
                box.left !== middle.left || box.right !== middle.right) problems.push('message outside its row');
            const range = document.createRange();
            for (const word of line.textContent.matchAll(/\S+/g)) {
              range.setStart(line.firstChild,word.index);
              range.setEnd(line.firstChild,word.index + word[0].length);
              if (range.getClientRects().length !== 1) problems.push('broken word ' + word[0]);
            }
          }
        }
        const cells = kind => [...el.querySelectorAll(kind + ' .grid')].map(grid => grid.getBoundingClientRect())[0];
        if (cells('.body') && cells('.body').left - cells('.worn').right < 7) problems.push('the body sticks to the equipment');
        if (el.querySelectorAll('.combat-buttons button').length !== 5) problems.push('combat buttons');
        if (el.querySelectorAll('.fight[aria-pressed=true]').length !== 1) problems.push('fight mode');
        if (el.querySelectorAll('.selected').length > 1) problems.push('two selections');
        if (document.activeElement.matches('input:not([type=range]),textarea')) problems.push('keyboard');
        return problems;
      });
      expect(bad,name).toEqual([]);
    }
    return image;
  }
  const actionBoxes = () => inventory.locator('.actions button').evaluateAll(all => all.map(b => b.getBoundingClientRect().toJSON()));
  const tile = dx => page.evaluate(dx => {
    const root = document.documentElement.style, px = name => parseFloat(root.getPropertyValue(name));
    return {x:px('--player-x') + dx*px('--world-tile'),y:px('--player-y')};
  },dx);
  const open = async () => {
    await bag.tap();
    await expect(items).toHaveCount(3);
  };
  if (await chat.isVisible()) await page.locator('.chat-open-btn').tap();
  fixture('fixture inventory page');
  await page.waitForFunction(() => window.jameraWorld.getTile(101,100,7)?.items.some(item => item.id === 113));
  await page.waitForTimeout(1000);
  // Only the world stands still for the comparison. The windows hear every packet.
  await page.evaluate(() => window.jameraPixi.ticker.stop());
  const before = await shot('rest');
  for (const round of [1,2]) {
    slow = true;
    await down(bag);
    await shot('bag-pressed');
    await touch('touchEnd');
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => resolve())));
    expect(await inventory.isVisible()).toBe(true);
    await expect(pack.locator('.cell')).toHaveCount(20);
    const reserved = await pack.boundingBox();
    await expect(items).toHaveCount(0);
    await shot('opening');
    await expect.poll(() => !!release).toBe(true);
    slow = false;
    release();
    release = null;
    await expect(items).toHaveCount(3);
    expect(await pack.boundingBox()).toEqual(reserved);
    if (width === 320 && height === 568) {
      await expect(inventory.locator('.selected')).toHaveCount(0);
      for (let i = 0; i < 7; i++) await expect(pack.locator('.cell').nth(i)).toBeInViewport({ratio:1});
    }
    if (width > height) {
      await expect(inventory.locator('.selected')).toHaveCount(0);
      await expect(worn).toBeInViewport({ratio:1});
      await expect(boots).toBeInViewport({ratio:1});
    }
    await shot('open');
    const boxes = await actionBoxes();
    if (width === 320 && height === 568 && round === 2) {
      // With a single item selected this is the last whole row. A pile needs one row more.
      await items.nth(1).tap();
      await expect(items.nth(1)).toHaveClass(/selected/);
      await expect(items.first()).toBeInViewport({ratio:1});
      await expect(pack.locator('.cell').nth(7)).not.toBeInViewport({ratio:1});
      expect(await actionBoxes()).toEqual(boxes);
    }
    await items.first().tap();
    await expect(inventory.locator('output')).toHaveText('87 of 87');
    await expect(items.first()).toHaveClass(/selected/);
    await expect(items.first()).toBeInViewport({ratio:1});
    expect(await actionBoxes()).toEqual(boxes);
    await shot('pile');
    await items.nth(1).tap();
    await expect(items.nth(1)).toHaveClass(/selected/);
    await expect(items.nth(1)).toBeInViewport({ratio:1});
    await expect(inventory.locator('input')).toHaveCount(0);
    expect(await actionBoxes()).toEqual(boxes);
    await shot('another');
    await pack.locator('.cell').nth(3).tap();
    await expect(inventory.locator('.selected')).toHaveCount(0);
    if (width > height) await expect(worn).toBeInViewport({ratio:1});
    expect(await actionBoxes()).toEqual(boxes);
    await shot('empty');
    await down(close);
    await shot('close-pressed');
    await touch('touchEnd');
    await expect(inventory).toHaveCount(0);
    await expect(page.locator('.touch-hotkeys [data-pressed=true],button:active,.container-pane .window,.inventory-pane:visible')).toHaveCount(0);
    await page.waitForTimeout(300);
    expect(await differentPixels(page,before,await shot('closed-' + round))).toBeLessThan(20);
  }
  await page.evaluate(() => window.jameraPixi.ticker.start());
  await open();
  if (width === 320 && height === 568) {
    await page.setViewportSize({width:568,height:320});
    // Three rows fit. Scroll to the boots in the fourth.
    await expect(inventory.locator('.selected')).toHaveCount(0);
    await expect(worn.locator('[data-place="7"]')).toBeInViewport({ratio:1});
    await boots.scrollIntoViewIfNeeded();
    await expect(boots).toBeInViewport({ratio:1});
    await page.setViewportSize({width,height});
  }
  await shot('backpack');
  await down(items.first());
  const pressed = await items.first().boundingBox();
  await shot('pile-pressed');
  await expect(sheet).toContainText('Only a part…');
  expect(await items.first().boundingBox()).toEqual(pressed);
  await shot('pile-held');
  await touch('touchEnd');
  await expect(items.first()).toBeInViewport({ratio:1});
  await shot('pile-menu');
  await sheet.locator('.cancel').tap();
  await shot('pile-menu-closed');
  await items.nth(1).tap();
  const use = inventory.locator('.use');
  await shot('usable');
  await use.tap();
  await expect(hint).toBeVisible();
  await expect(inventory).toBeHidden();
  await shot('use-target');
  await hint.locator('button').tap();
  await expect(items.nth(1)).toHaveClass(/selected/);
  await shot('use-cancelled');
  await page.waitForTimeout(250);
  await items.nth(2).tap();
  await expect(other.locator('.name')).toHaveText('bag');
  await expect(items.nth(2)).toHaveClass(/selected/);
  const id = await other.getAttribute('data-container-id');
  await shot('second');
  await page.waitForTimeout(250);
  await other.locator('.filled').last().tap();
  await expect(other.locator('.name')).toHaveText('inner bag');
  await expect(other).toHaveAttribute('data-container-id',id);
  await shot('inside');
  await button(other,'Up').tap();
  await expect(other.locator('.name')).toHaveText('bag');
  await shot('back-up');
  await items.first().tap();
  const slider = inventory.locator('input'), box = await slider.boundingBox();
  await page.touchscreen.tap(box.x + 8 + (box.width - 16)*24/86,box.y + box.height/2);
  // Room for a thumb to choose a part. On the smallest phone sideways there are only the two buttons.
  expect(box.width).toBeGreaterThan(110);
  await shot('slider');
  const diff = 25 - Number(await slider.inputValue());
  expect(Math.abs(diff)).toBeLessThanOrEqual(3);
  for (let n = 0; n < Math.abs(diff); n++) {
    await button(inventory,diff > 0 ? 'One more' : 'One less').tap();
    await shot('one-step');
  }
  await expect(inventory.locator('output')).toHaveText('25 of 87');
  await page.setViewportSize({width:height,height:width});
  await expect(other).toHaveAttribute('data-container-id',id);
  await expect(items.first()).toHaveClass(/selected/);
  await expect(inventory.locator('output')).toHaveText('25 of 87');
  await shot('turned');
  await page.setViewportSize({width,height});
  await expect(drop).toContainText('Drop 25');
  await expect(inventory.locator('.selected')).toBeInViewport({ratio:.99});
  await shot('turned-back');
  await inventory.locator('.more').tap();
  await expect(sheet).toBeVisible();
  await expect(sheet).not.toContainText('Only a part');
  await shot('more');
  await sheet.locator('.cancel').tap();
  await shot('more-closed');
  await down(items.first());
  await expect(sheet).toBeVisible();
  await touch('touchEnd');
  await expect(sheet).not.toContainText('Only a part');
  await expect(inventory.locator('output')).toHaveText('25 of 87');
  await shot('held-25');
  await button(sheet,'Drop').tap();
  await expect(items.first().locator('.count')).toHaveText('62');
  expect(packets(0x78).at(-1)[16]).toBe(25);
  await expect(inventory.locator('.selected')).toHaveCount(0);
  await shot('dropped-25');
  const aim = async () => {
    await items.first().tap();
    await shot('choose-drop');
    await down(drop);
    await shot('drop-pressed');
    await expect(hint).toBeVisible();
    await expect(inventory).toBeHidden();
    await shot('aiming');
    await touch('touchEnd');
    await shot('released');
    // The finger lifts over whatever the game has there. None of it hears that.
    await expect(hint).toBeVisible();
    await expect(page.locator('body > .combat-buttons .secure')).toHaveAttribute('aria-pressed','true');
    await expect(page.locator('body > .combat-buttons .chase')).toHaveAttribute('aria-pressed','false');
  };
  await aim();
  const at = await tile(1);
  await page.touchscreen.tap(at.x,at.y);
  await page.waitForFunction(() => window.jameraWorld.getTile(101,100,7).items.some(item => item.id === 114 && item.count === 62));
  await expect(inventory).toHaveCount(0);
  await expect(hint).toBeHidden();
  await shot('dropped-east');
  fixture('fixture inventory page');
  await page.waitForTimeout(350);
  await open();
  await aim();
  await hint.locator('button').tap();
  await expect(items.first()).toHaveClass(/selected/);
  await expect(inventory.locator('output')).toHaveText('87 of 87');
  await shot('cancelled');
  fixture('fixture attack');
  await expect(inventory).toHaveClass(/attacked/);
  await expect(inventory.locator('.gp-title')).toHaveText('Attacked!');
  await expect(inventory.locator('.gp-title')).toBeInViewport({ratio:1});
  await shot('attacked');
  await expect(inventory.locator('.gp-title')).toHaveText('Inventory',{timeout:6000});
  await expect(inventory).not.toHaveClass(/attacked/);
  await shot('calm');
  await close.tap();
  await shot('game-again');
  for (const way of ['escape','back']) {
    await page.waitForTimeout(250);
    await open();
    await shot('before-' + way);
    if (way === 'back') await page.goBack(); else await page.keyboard.press('Escape');
    await expect(inventory).toHaveCount(0);
    await shot(way);
  }

  const game = page.url();
  const length = await page.evaluate(() => {
    history.pushState({inventory:true},'');
    return history.length;
  });
  await page.waitForTimeout(250);
  await open();
  expect(await page.evaluate(() => history.length)).toBe(length);
  await down(items.first());
  await expect(sheet).toContainText('Only a part…');
  await touch('touchEnd');
  await button(sheet,'Only a part…').tap();
  await expect(sheet.locator('.amount')).toBeVisible();
  await shot('part');
  await page.goBack();
  await expect(sheet).toHaveCount(0);
  await expect(inventory).toHaveCount(0);
  expect(await page.evaluate(() => history.state?.inventory)).toBeFalsy();
  await expect(page).toHaveURL(game);
  await shot('back-from-part');

  await open();
  await page.waitForTimeout(250);
  await close.evaluate(button => {
    button.click();
    document.querySelector('.menu-quick-btn.inventory').click();
  });
  await expect(items).toHaveCount(3);
  await expect(inventory).toBeVisible();
  await shot('quick-reopen');
  await items.first().tap();
  await inventory.locator('.more').tap();
  await expect(sheet).toBeVisible();
  await page.goBack();
  await expect(sheet).toHaveCount(0);
  await expect(inventory).toHaveCount(0);
  await expect(page).toHaveURL(game);
  await expect(page.locator('.hud')).toBeVisible();

  await page.waitForTimeout(250);
  await open();
  await down(items.last());
  await expect(sheet).toBeVisible();
  await touch('touchEnd');
  await sheet.locator('.cancel').tap();
  await down(drop);
  await expect(hint).toBeVisible();
  await touch('touchEnd');
  const east = await tile(1);
  await page.touchscreen.tap(east.x,east.y);
  await page.waitForFunction(() => window.jameraWorld.getTile(101,100,7).items.some(item => item.id === 106));
  await expect(inventory).toHaveCount(0);
  await page.touchscreen.tap(east.x,east.y);
  // The game stays in view. The page has the same bag, and the backpack.
  const small = page.locator('.container-pane.small .window');
  await expect(small.locator('.name')).toHaveText('bag');
  await expect(inventory).toHaveCount(0);
  await shot('floor-bag');
  await page.waitForTimeout(250); // The server takes no second use so soon.
  await bag.tap();
  await expect(other.locator('.name')).toHaveText('bag');
  await expect(items).toHaveCount(2);
  await expect(small).toHaveCount(0);
  await shot('floor-bag-on-page');
  const leaveBag = async () => server.send(Buffer.from([2,0,0x87,Number(await other.getAttribute('data-container-id'))]));
  await leaveBag();
  await expect(other).toHaveCount(0);
  await expect(inventory).toBeVisible();
  await close.tap();
  await expect(inventory).toHaveCount(0);
  await shot('floor-bag-gone');

  await page.locator('.chat-open-btn').tap();
  await expect(chat).toBeVisible();
  await shot('chat');
  await page.waitForTimeout(250);
  await bag.tap();
  await expect(items).toHaveCount(2);
  fixture('fixture depot');
  await expect(other.locator('.name')).toHaveText('Depot');
  await expect(chat).toBeHidden();
  await expect(page.locator('.battle-list')).toBeHidden();
  await shot('depot-over-chat');
  await leaveBag();
  await expect(other).toHaveCount(0);
  await expect(inventory).toBeVisible();
  await close.tap();
  await expect(chat).toBeVisible();
  await shot('chat-again');
  if (width > height) await button(chat,'Close chat').tap(); else await page.locator('.chat-open-btn').tap();
  fixture('fixture loot tile');
  await page.waitForFunction(() => window.jameraWorld.getTile(100,100,7).items.some(item => item.id === 118));
  await shot('body-on-floor');
  await touch('touchStart',await tile(0));
  await expect(sheet).toBeVisible();
  await shot('body-held');
  await touch('touchEnd');
  await shot('body-menu');
  await button(sheet,'Open').tap();
  await expect(row.locator('.filled')).toHaveCount(3);
  await expect(inventory).toHaveCount(0);
  await shot('body-row');
  await bag.tap();
  await expect(inventory.locator('.body .filled')).toHaveCount(3);
  await shot('body-on-page');
  await inventory.locator('.body .filled').first().tap();
  await expect(inventory.locator('.body .filled')).toHaveCount(2);
  if (width < height) {
    const message = inventory.locator('.game-message-overlay .loot');
    await expect(message).toHaveText('Backpack received 5 of 114');
    await expect(message).toBeVisible();
    expect(await message.evaluate(line => {
      const range = document.createRange();
      range.selectNodeContents(line);
      return range.getClientRects().length;
    })).toBe(1);
  }
  await shot('taken');
  const body = inventory.locator('.body');
  await down(body.locator('.filled').last());
  await expect(sheet).toBeVisible();
  await touch('touchEnd');
  await button(sheet,'Open').tap();
  await expect(button(body,'Up')).toBeVisible();
  await shot('inside-body');
  await button(body,'Up').tap();
  await expect(body.locator('.filled')).toHaveCount(2);
  fixture('fixture depot');
  await expect(other.locator('.name')).toHaveText('Depot');
  await shot('body-and-depot');
  if (width > height && width < 700) {
    const middle = inventory.locator('.gp-list');
    await expect.poll(() => middle.evaluate(el => el.scrollLeft)).toBeGreaterThan(0);
    // On a picture: in a full bag there is hardly anything else to put the finger on.
    const {x,y} = await middle.evaluate(el => {
      const list = el.getBoundingClientRect();
      for (const picture of el.querySelectorAll('.filled canvas')) {
        const box = picture.getBoundingClientRect(), x = box.x + box.width/2, y = box.y + box.height/2;
        if (x > list.left && x < list.right && y > list.top && y < list.bottom) return {x,y};
      }
    });
    await touch('touchStart',{x,y});
    await shot('swipe-start');
    for (let i = 1; i <= 8; i++) await touch('touchMove',{x:x+i*30,y});
    await shot('swiping');
    await touch('touchEnd');
    await expect(inventory.locator('.worn')).toBeInViewport({ratio:.99});
    await shot('equipment');
  }
  await close.tap();
  await expect(row.locator('.filled')).toHaveCount(2);
  await expect(row).toBeVisible();
  await shot('row-again');
});
