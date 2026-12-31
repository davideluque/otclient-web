import { expect, test } from '@playwright/test';
import { mockAssets } from './mock-assets.mjs';
import { openMenu } from './controller-flow.mjs';
import {choose as chooseSetting} from './lib/settings.mjs';

async function enter(page) {
  await page.getByLabel('Account number',{exact:true}).fill('1');
  await page.getByLabel('Password',{exact:true}).fill('mock');
  await page.getByRole('button',{name:'Log in'}).click();
  await page.locator('[data-role=characters] button').click();
  await page.waitForFunction(() => window.jameraWorld?.tileRevision && window.jameraPixi?.stage.children.length);
  await expect(page.locator('.login-backdrop')).toHaveCount(0);
  await page.evaluate(() => document.fonts.ready);
}

async function start(page,width,height) {
  await page.setViewportSize({width,height});
  for (const [file,body] of Object.entries(mockAssets)) await page.route('**/assets/760/' + file,r => r.fulfill({body}));
  await page.goto('/play.html?tv=0&autologin=0&telemetry=0');
  await enter(page);
}

async function menu(page, name) {
  await openMenu(page);
  await page.locator('.game-menu-pane').getByRole('button',{name,exact:true}).click();
}

async function choose(page, from, to) {
  await menu(page,'Settings');
  await page.getByRole('tab',{name:'Display'}).click();
  const world = page.getByRole('group',{name:'World',exact:true});
  await expect(world.locator('[aria-pressed=true]')).toHaveText(from);
  await chooseSetting(world,to);
  await page.getByRole('button',{name:'Close settings'}).click();
}

const area = page => page.evaluate(() => {
  const app = window.jameraPixi, {left,top,width,height} = app.canvas.getBoundingClientRect();
  return {left,top,width,height,tile:32 * app.stage.scale.x};
});

// Shift-click sends Look with the actual tile, without moving the camera between clicks.
async function clicks(page, looks, {left,top,width,height,tile}) {
  const [x,y,z] = await page.evaluate(() => {
    const world = window.jameraWorld;
    return [world.playerX,world.playerY,world.playerZ];
  });
  await page.keyboard.down('Shift');
  for (const px of [left + 1,left + width / 2,left + width - 2]) {
    for (const py of [top + 1,top + Math.floor(height / 2),top + height - 2]) {
      const expected = [x + Math.floor(.5 + (px - left - width / 2) / tile),y + Math.floor(.5 + (py - top - height / 2) / tile),z];
      const drawn = await page.evaluate(([px,py]) => {
        const app = window.jameraPixi, box = app.canvas.getBoundingClientRect();
        const point = app.stage.children[0].toLocal({x:px - box.left,y:py - box.top});
        return [Math.floor(point.x / 32),Math.floor(point.y / 32)];
      },[px,py]);
      expect(drawn).toEqual(expected.slice(0,2));
      const before = looks.length;
      await page.mouse.click(px,py);
      await expect.poll(() => looks.slice(before),{message:'Look at ' + [px,py]}).toEqual([expected]);
    }
  }
  await page.keyboard.up('Shift');
}

const standard = 'Standard', fill = 'Fill the screen';
// At 1440 the two columns leave too little room for 13 squares of 96 pixels.
for (const [width,height,tile,normal] of [[1280,720,1280/15,64],[1440,900,96,64],[1920,1080,128,96],[3440,1440,180,128]]) {
  test('fill the screen and switch back at ' + width, async ({page},info) => {
    const shot = name => page.screenshot({path:info.outputPath(name + '.png')});
    const looks = [];
    page.on('websocket', socket => socket.on('framesent', ({payload}) => {
      if (Buffer.isBuffer(payload) && payload[2] === 0x8c) looks.push([payload.readUInt16LE(3),payload.readUInt16LE(5),payload[7]]);
    }));
    await start(page,width,height);
    const first = await area(page);
    const side = await page.locator('.side-left').boundingBox(), gap = side.y;
    const bar = await page.locator('.action-bar').boundingBox(), chat = await page.locator('.quick-chat.strip').boundingBox();
    const across = Math.min(15*normal,width - 2*side.width - 4*gap);
    expect(first).toEqual({left:(width-across)/2,top:gap,width:across,height:bar.y - 2*gap,tile:normal});
    expect(bar.y + bar.height + gap).toBe(chat.y);
    await shot('standard');
    await choose(page,standard,fill);
    const filled = {left:(width-15*tile)/2,top:0,width:15*tile,height,tile};
    expect(await area(page)).toEqual(filled);
    await shot('filled');
    await clicks(page,looks,filled);
    await page.reload();
    await enter(page);
    expect(await area(page)).toEqual(filled);
    await shot('reloaded');
    await choose(page,fill,standard);
    expect(await area(page)).toEqual(first);
    await shot('restored');
    await clicks(page,looks,first);
  });
}

for (const [width,height] of [[1280,720],[1440,900],[1920,1080],[3440,1440]]) {
  test('chat, bags and server text stay clear at ' + width, async ({page},info) => {
    await start(page,width,height);
    await page.evaluate(() => window.jameraClient.send(window.jameraClient.getProtocol().chat.buildSay('fixture container')));
    for (const choice of [standard,fill]) {
      if (choice === fill) {
        await choose(page,standard,fill);
        await page.getByRole('button',{name:'Open chat',exact:true}).click();
      }
      const panels = ['.quick-chat.open','.container-pane .window','.inventory-pane','.battle-list','.game-menu-btn','.minimap',choice === fill ? 'body > .combat-buttons' : '.side-worn .combat-buttons','.action-bar'];
      for (const part of panels) await expect(page.locator(part)).toBeVisible();
      await expect(page.locator('.quick-chat.open input')).toBeVisible();
      await page.mouse.move(0,0);
      await page.screenshot({path:info.outputPath((choice === fill ? 'fill-' : 'standard-') + width + 'x' + height + '.png')});
      // Identical server messages within two seconds are intentionally shown just once.
      const text = choice === fill ? 'The gates will close soon. Return to town.' : 'The gates will open soon. Return to town.';
      await page.evaluate(async text => {
        const {InputPacket} = await import('/src/lib/net/common/InputPacket.ts');
        const bytes = new Uint8Array([0xb4,0x12,text.length,0,...Array.from(text,c => c.charCodeAt(0))]);
        window.jameraClient.getDispatcher().dispatch(new InputPacket(bytes.buffer));
      },text);
      const warning = '.game-message-overlay .warning';
      await expect(page.locator(warning)).toHaveText(text);
      await expect(page.locator(warning)).toBeVisible();
      await expect(page.locator(warning)).toBeInViewport({ratio:1});
      const overlaps = await page.evaluate(selectors => {
        const boxes = selectors.map(selector => [selector,document.querySelector(selector).getBoundingClientRect()]);
        const app = window.jameraPixi, world = window.jameraWorld;
        const tile = 32 * app.stage.scale.x, {left,top,width,height} = app.canvas.getBoundingClientRect();
        const x = left + width/2, y = top + height/2;
        boxes.push(['player',{left:x-tile/2,right:x+tile/2,top:y-tile,bottom:y+tile/2}]);
        const find = node => node.text === world.getCreature(world.playerCreatureId).name ? node : node.children?.map(find).find(Boolean);
        const name = find(app.stage).getBounds();
        boxes.push(['name',{left:left+name.x,right:left+name.x+name.width,top:top+name.y,bottom:top+name.y+name.height}]);
        return boxes.flatMap(([label,a],i) => boxes.slice(i+1).filter(([,b]) =>
          a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom).map(([other]) => [label,other]));
      },[...panels,warning]);
      expect(overlaps,choice).toEqual([]);
      await page.screenshot({path:info.outputPath(choice + '-warning.png')});
      await page.locator(warning).click();
    }
  });
}
