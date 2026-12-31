import {expect, test} from '@playwright/test';
import {automapAssets} from './mock-assets.mjs';
import {differentPixels, hideMetricValues} from './lib/pictures.mjs';
import {waitForBounces} from './lib/pressBounce.mjs';

test.setTimeout(240_000);

async function enter(page, width, height, phone = false, fill = false) {
  await page.setViewportSize({width,height});
  if (fill) await page.addInitScript(() => localStorage.setItem('otclient.settings.device.fillWorld','true'));
  const walks = [];
  page.on('websocket', socket => socket.on('framesent', ({payload}) => {
    if (Buffer.isBuffer(payload) && payload[2] >= 0x64 && payload[2] <= 0x6d && payload[2] !== 0x69) walks.push(payload[2]);
  }));
  for (const [file,body] of Object.entries(automapAssets)) await page.route('**/assets/*/' + file,r => r.fulfill({body}));
  await page.goto('/play.html?tv=0&gamepad=0&autologin=0&telemetry=0');
  const press = button => phone ? button.tap() : button.click();
  await page.getByLabel('Account number',{exact:true}).fill('1');
  await page.getByLabel('Password',{exact:true}).fill('mock');
  await press(page.getByRole('button',{name:'Log in'}));
  await press(page.locator('.characters button').first());
  await page.waitForFunction(() => window.jameraWorld?.getTile(100,100,7) && window.jameraPixi?.stage.children.length);
  const small = page.locator('.minimap'), canvas = small.locator('canvas');
  await expect.poll(() => canvas.evaluate(c => c.getContext('2d').getImageData(c.width >> 1,c.height >> 1,1,1).data[0])).toBe(51);
  await expect(page.locator('.game-message-overlay .message')).toHaveCount(0,{timeout:15_000});
  await page.addStyleTag({content:'.game-metrics { visibility:hidden !important }'}); // Its numbers change between two pictures.
  await page.evaluate(() => document.fonts.ready);
  await expect(page.locator('.login-backdrop')).toHaveCount(0); // It fades out over the game.
  await page.waitForFunction(() => !document.querySelector('.hud').getAnimations({subtree:true}).length);
  await waitForBounces(page);
  const box = await canvas.boundingBox();
  const middle = [box.x + box.width/2, box.y + box.height/2];
  let step = 0;
  const shot = name => page.screenshot({path:'test-results/final/small-map-' + (fill ? 'fill-' : '') + width + 'x' + height + '-' + String(++step).padStart(2,'0') + '-' + name + '.png'});
  const at = () => page.evaluate(() => [window.jameraWorld.playerX,window.jameraWorld.playerY]);
  const large = page.getByRole('dialog',{name:'Map',exact:true}), tools = small.locator('.minimap-tools');
  const docked = width >= 900 && !fill;
  const atRest = () => docked ? expect(tools).toBeVisible() : expect(tools).toBeHidden();
  await atRest();
  return {small,canvas,tools,large,box,middle,at,shot,walks,docked,atRest};
}

async function checkTools(small, tools, docked) {
  await expect(tools.locator('button')).toHaveCount(6);
  await expect(tools).toBeInViewport({ratio:.99});
  const map = await (docked ? small.locator('.minimap-picture') : small).boundingBox(), column = await tools.boundingBox();
  if (docked) {
    expect(column.x).toBeGreaterThan(map.x + map.width);
    const panel = await small.boundingBox();
    expect(column.x + column.width).toBeLessThanOrEqual(panel.x + panel.width);
  } else expect(column.x + column.width).toBeCloseTo(map.x,0);
  expect(column.y).toBeCloseTo(map.y,0);
  expect(column.height).toBeCloseTo(map.height,0);
  expect(await tools.evaluate(el => {
    const box = el.getBoundingClientRect();
    return [...document.querySelectorAll('.hud,.status-bar,.game-menu-btn,.battle-list,.game-metrics,.inventory-pane')].filter(other => {
      const b = other.getBoundingClientRect();
      return b.left < box.right && box.left < b.right && b.top < box.bottom && box.top < b.bottom;
    }).map(other => other.className);
  })).toEqual([]);
  expect(await tools.evaluate(el => [...el.children].every((button,i) => {
    const b = button.getBoundingClientRect();
    return button.tabIndex === -1 && button.title && button.title === button.getAttribute('aria-label')
      && (!i || button.previousElementSibling.getBoundingClientRect().bottom <= b.top)
      && document.elementFromPoint(b.x + b.width/2,b.y + b.height/2) === button;
  }))).toBe(true);
}

for (const [width,height,fill] of [[1280,720],[1920,1080],[480,720],[1280,720,true]]) test('the small map follows the mouse at ' + width + 'x' + height + (fill ? ' filled' : ''), async ({page}) => {
  const {small,canvas,tools,large,box,middle,at,shot,walks,docked,atRest} = await enter(page,width,height,false,fill);
  const [x,y] = middle, cross = small.locator('.minimap-cross'), floor = small.locator('.minimap-floor');
  const tool = name => tools.getByRole('button',{name,exact:true});
  const leave = async () => {
    await page.mouse.move(width/2,height/2);
    await atRest();
    await waitForBounces(page); // Where the buttons always show, the last one pressed is still moving.
  };
  await shot('rest');
  await page.mouse.move(x,y);
  await checkTools(small,tools,docked);
  await shot('hover');
  await page.mouse.click(x,y,{button:'right'});
  await expect(page.locator('.marker-editor,.game-message-overlay .answer')).toHaveCount(0);
  await shot('right-click');
  await page.mouse.wheel(0,-300);
  await expect(canvas).toHaveAttribute('width','21');
  await shot('near');
  const tile = box.width/21;
  await page.mouse.move(x + 2*tile,y);
  await page.mouse.down();
  await shot('pressed');
  await page.mouse.up();
  await expect.poll(at).toEqual([102,100]);
  expect(walks).toEqual([0x64]);
  await page.waitForTimeout(500); // The small map follows every 400 ms.
  await shot('walked');

  await page.mouse.move(x,y);
  await page.mouse.down();
  await page.mouse.move(x - 4*tile,y,{steps:5});
  await shot('dragging');
  await page.mouse.up();
  await expect.poll(async () => (await cross.boundingBox()).x).toBeLessThan(x - 3*tile);
  await shot('dragged');
  await page.keyboard.down('Control');
  await page.mouse.wheel(0,-100);
  await page.keyboard.up('Control');
  await expect(floor).toBeVisible();
  await expect(floor).toHaveText('Floor +1');
  await expect(cross).toHaveCSS('opacity','0.5');
  await shot('up');
  await page.mouse.click(x,y);
  await expect(page.locator('.game-message-overlay .answer')).toHaveText('That is on another floor.');
  expect(await at()).toEqual([102,100]);
  await shot('other-floor');
  await page.mouse.move(docked ? box.x + box.width + 6 : box.x - 6,y,{steps:10});
  await tool('Zoom out').hover();
  await page.mouse.down();
  await shot('tool-pressed');
  await page.mouse.up();
  await waitForBounces(page);
  await expect(canvas).toHaveAttribute('width','29');
  await expect(tool('Zoom out')).not.toBeFocused();
  await shot('tool-released');
  await page.keyboard.press('a');
  await expect.poll(at).toEqual([101,100]);
  await expect(floor).toBeHidden();
  await expect(cross).toHaveCSS('opacity','1');
  const mark = await cross.boundingBox();
  expect(Math.abs(mark.x + mark.width/2 - x)).toBeLessThan(1);
  await shot('back-after-step');
  await leave();
  await shot('left');

  await page.mouse.move(x,y);
  await page.mouse.down();
  await page.mouse.move(width/2,y,{steps:5});
  await atRest();
  await expect(cross).toBeHidden();
  await shot('dragged-outside');
  await page.mouse.up();
  await atRest();
  await shot('released-outside');
  await page.mouse.move(x,y);
  await tool('Floor down').click();
  await expect(floor).toHaveText('Floor −1');
  await shot('down');
  await tool('Back to me').click();
  await expect(floor).toBeHidden();
  await expect(cross).toBeVisible();
  await shot('back-to-me');
  await leave();
  await expect(page.locator('.game-message-overlay .answer')).toHaveCount(0);
  const before = await small.screenshot();
  for (const round of [1,2]) {
    await page.mouse.move(x,y);
    await checkTools(small,tools,docked);
    await shot('hover-' + round);
    await tool('Open large map').click();
    await expect(large).toBeVisible();
    await shot('open-' + round);
    await leave();
    await page.keyboard.press('Escape');
    await expect(large).toHaveCount(0);
    await atRest();
    await shot('closed-' + round);
    await expect.poll(async () => differentPixels(page,before,await small.screenshot())).toBeLessThan(20);
  }
  if (width >= 900) {
    if (docked) {
      await expect(small.locator('.close-btn')).toBeHidden();
      await page.locator('.game-menu-btn').click();
      await page.locator('.game-menu-pane').getByRole('button',{name:'Settings',exact:true}).click();
      await page.getByRole('tab',{name:'Display',exact:true}).click();
      const toggle = page.getByRole('switch',{name:'Minimap',exact:true});
      await expect(toggle).toHaveAttribute('aria-checked','true');
      await toggle.click();
      await expect(toggle).toHaveAttribute('aria-checked','false');
      await shot('switched-off');
      await page.getByRole('button',{name:'Close settings'}).click();
    } else {
      await page.mouse.move(x,y);
      await small.getByRole('button',{name:'Close minimap'}).click();
    }
    await expect(small).toBeHidden();
    await expect(tools).toBeHidden();
    await shot('small-map-closed');
  }
  expect(await at()).toEqual([101,100]);
  expect(walks).toEqual([0x64,0x68]);
});

test('Escape closes the large map first, then stops the walk', async ({page}) => {
  const {box,middle,large,at,shot} = await enter(page,1280,720);
  await page.mouse.click(middle[0] + 8*box.width/57,middle[1]);
  await expect.poll(async () => (await at())[0]).toBeGreaterThan(100);
  await page.keyboard.press('m');
  await expect(large).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(large).toHaveCount(0);
  const closed = await at();
  await expect.poll(async () => (await at())[0]).toBeGreaterThan(closed[0]);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(1000);
  const stopped = await at();
  expect(stopped[0]).toBeLessThan(108);
  await shot('stopped');
  await page.waitForTimeout(1200);
  expect(await at()).toEqual(stopped);
});

test.describe('a finger on the small map', () => {
  test.use({hasTouch:true,isMobile:true});
  for (const [width,height] of [[390,844],[844,390]]) test('tap and close twice at ' + width + 'x' + height, async ({page,browserName}) => {
    const {canvas,tools,large,middle,at,shot,walks} = await enter(page,width,height,true);
    const x = middle[0] + 5, y = middle[1];
    const cdp = browserName === 'chromium' && await page.context().newCDPSession(page);
    const touch = (type,dx = 0) => cdp.send('Input.dispatchTouchEvent',{type,touchPoints:type === 'touchEnd' ? [] : [{x:x+dx,y}]});
    const before = await shot('rest');
    const asBefore = async name => {
      await expect.poll(async () => differentPixels(page,before,await page.screenshot({style:hideMetricValues})),{message:name,timeout:10_000}).toBeLessThan(20);
      await shot(name);
    };
    if (cdp) {
      await touch('touchStart');
      await touch('touchMove',-25);
      await shot('dragging');
      await touch('touchEnd');
      await expect(large).toHaveCount(0);
      await asBefore('released');
    }
    for (const round of [1,2]) {
      if (cdp) {
        await touch('touchStart');
        await expect(large).toHaveCount(0);
        await expect(tools).toBeHidden();
        await shot('pressed-' + round);
        await touch('touchEnd');
      } else await canvas.tap();
      await expect(large).toBeVisible();
      await expect(tools).toBeHidden();
      await shot('open-' + round);
      await large.getByRole('button',{name:'Close map'}).tap();
      await expect(large).toHaveCount(0);
      await waitForBounces(page);
      await expect(tools).toBeHidden();
      expect(await at()).toEqual([100,100]);
      expect(walks).toEqual([]);
      await asBefore('closed-' + round);
    }
  });
});
