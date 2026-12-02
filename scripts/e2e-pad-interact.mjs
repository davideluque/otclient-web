import { expect, test } from '@playwright/test';
import { walkthrough } from './controller-walkthrough.mjs';
import { fakeController, press, select, tap } from './controller-flow.mjs';
import { mockAssets } from './mock-assets.mjs';

async function enter(page,width,height,fixture,checkpoint) {
  await page.setViewportSize({width,height});
  await page.addInitScript(fakeController);
  for (const [name,body] of Object.entries(mockAssets)) await page.route('**/assets/760/' + name, r => r.fulfill({body}));
  await page.goto('/jamera.html?' + (width === 390 ? 'tv=0&gamepad=1' : 'tv=1') + '&autologin=0&telemetry=0&proxy=ws://127.0.0.1:18090');
  await expect.poll(() => page.evaluate(() => window.padPolls)).toBeGreaterThan(0);
  await tap(page,9);
  await page.getByLabel('Account number').fill('1');
  await page.getByLabel('Password',{exact:true}).fill('1');
  await page.getByRole('button',{name:'Log in'}).click();
  await page.getByRole('button',{name:/Trinity/}).click();
  checkpoint?.('Open chat and await the world fixture');
  await page.locator('.game-menu-btn').click();
  await page.getByRole('button',{name:'Chat',exact:true}).click();
  await page.locator('.full-chat-input-row input').fill(fixture);
  await page.locator('.full-chat-input-row button').click();
  await page.locator('.full-chat-close').click();
  await page.waitForFunction(() => window.jameraWorld?.getTile(101,100,7)?.items.some(i => i.id === 108));
  await neutral(page);
}

async function neutral(page) {
  await page.evaluate(() => {
    window.testPad.axes[2] = window.testPad.axes[3] = 0;
    return new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
  });
}
async function face(page,direction) {
  await neutral(page);
  await page.evaluate(dir => {
    window.testPad.axes[2] = [0,1,0,-1][dir];
    window.testPad.axes[3] = [-1,0,1,0][dir];
  },direction);
  await page.waitForFunction(dir => window.jameraWorld.getCreature(window.jameraWorld.playerCreatureId).direction === dir,direction);
}
async function shortInteract(page,button = 11) {
  // Release after a single sampled press; overloaded software WebGL can take
  // longer than the hold threshold over tap()'s three animation frames.
  await page.evaluate(button => new Promise(done => {
    const r3 = window.testPad.buttons[button];
    r3.value = 1; r3.pressed = true;
    requestAnimationFrame(() => {
      r3.value = 0; r3.pressed = false;
      requestAnimationFrame(done);
    });
  }),button);
}
async function sheet(page) {
  await press(page,11);
  try { await expect(page.locator('.action-sheet')).toBeVisible(); }
  finally { await press(page,11,false); }
  return page.locator('.action-sheet');
}
async function geometry(page,x,y) {
  await expect.poll(() => page.evaluate(([x,y]) => {
    const root = window.jameraPixi.stage.children[0];
    const frame = root.getChildByLabel('Controller interaction tile');
    if (!frame?.visible) return false;
    const bounds = frame.getBounds();
    const tileMin = root.toGlobal({x:x*32,y:y*32});
    const tileMax = root.toGlobal({x:(x+1)*32,y:(y+1)*32});
    const prompt = document.querySelector('.controller-world-action').getBoundingClientRect();
    return Math.abs((bounds.minX+bounds.maxX)/2 - (tileMin.x+tileMax.x)/2) < 2 &&
      Math.abs((bounds.minY+bounds.maxY)/2 - (tileMin.y+tileMax.y)/2) < 2 &&
      bounds.width > 16 && bounds.height > 16 && prompt.width > 0 && prompt.left >= innerWidth*.05-2 &&
      prompt.right <= innerWidth*.95+2 && prompt.bottom <= innerHeight*.95+2;
  },[x,y])).toBe(true);
}
for (const [width, height] of [[1280,720], [390,844]]) {
  test('default interaction outline stays hidden at ' + width, async ({page}, info) => {
    await enter(page, width, height, 'fixture world use');
    await face(page, 1);
    await expect(page.locator('.controller-world-action')).toHaveText('R3 · Use');
    await page.screenshot({path: info.outputPath('door-' + width + '.png')});
    const visible = () => page.evaluate(() => window.jameraPixi.stage.children[0]
      .getChildByLabel('Controller interaction tile').visible);
    expect(await visible()).toBe(false);
    await page.evaluate(() => {
      const outline = window.jameraPixi.stage.children[0].getChildByLabel('Controller interaction flash');
      window.tileFlashes = [];
      let visible = false;
      function frame() {
        if (outline.visible && !visible) window.tileFlashes.push([outline.x / 32, outline.y / 32]);
        visible = outline.visible;
        requestAnimationFrame(frame);
      }
      requestAnimationFrame(frame);
    });
    await shortInteract(page);
    await page.waitForFunction(() => window.jameraWorld.getTile(101,100,7).items.some(item => item.id === 109));
    await expect.poll(() => page.evaluate(() => window.tileFlashes)).toEqual([[101,100]]);
    await expect.poll(() => page.evaluate(() => window.jameraPixi.stage.children[0]
      .getChildByLabel('Controller interaction flash').visible)).toBe(false);
    expect(await visible()).toBe(false);
  });
}

for (const [width,height] of [[1280,720],[1920,1080]]) {
  walkthrough('controller uses the facing tile and underfoot corpse at ' + width, {tag:'@controller-walkthrough'}, async ({page,checkpoint}) => {
    checkpoint('Login and select the character');
    await enter(page,width,height,'fixture world use',checkpoint);
    checkpoint('Face the door and enable the interaction outline');
    const prompt = page.locator('.controller-world-action');
    await face(page,1);
    await expect(prompt).toHaveText('R3 · Use');
    await page.locator('.game-menu-btn').click();
    await page.getByRole('button',{name:'Settings',exact:true}).click();
    await page.getByRole('tab',{name:'Controller',exact:true}).click();
    const highlight = page.getByRole('switch',{name:'Highlight the tile I can interact with'});
    await expect(highlight).toHaveAttribute('aria-checked','false');
    await highlight.click();
    await expect(highlight).toHaveAttribute('aria-checked','true');
    await page.getByRole('button',{name:'Close settings'}).click();
    await geometry(page,101,100);
    await press(page,4);
    await expect(prompt).toBeHidden();
    await press(page,4,false);
    await expect(prompt).toHaveText('R3 · Use');
    checkpoint('Use the door and await the changed tile');
    await shortInteract(page);
    await page.waitForFunction(() => window.jameraWorld.getTile(101,100,7).items.some(i => i.id === 109));
    checkpoint('Face and use the lever and await the changed tile');
    await face(page,2);
    await expect(prompt).toHaveText('R3 · Use');
    await shortInteract(page);
    await page.waitForFunction(() => window.jameraWorld.getTile(100,101,7).items.some(i => i.id === 112));
    checkpoint('Face north and await the underfoot prompt');
    await face(page,0); // Another player is north. The corpse underfoot wins.
    await expect(prompt).toHaveText('R3 · Open');
    checkpoint('Hold R3 and check the tile actions');
    const actions = await sheet(page);
    await expect(actions.getByRole('button',{name:'Attack'})).toHaveCount(0);
    await expect(actions.getByRole('button',{name:'Open',exact:true})).toBeVisible();
    checkpoint('Dismiss tile actions and open and leave the corpse');
    await tap(page,1);
    await expect(actions).toHaveCount(0);
    await neutral(page);
    await shortInteract(page);
    await expect(page.locator('.container-pane .name')).toHaveText('Training corpse');
    await expect(page.locator('.container-pane [data-pad-focused]')).toBeVisible();
    await neutral(page);
    await shortInteract(page,1);
    await expect(page.locator('.container-pane [data-pad-focused]')).toHaveCount(0);
    expect(await page.evaluate(() => window.mockReplies.messages.some(m => m.endsWith('Target 268435458')))).toBe(false);
    checkpoint('Face and use the stairs and await the floor change');
    await face(page,3);
    await expect(prompt).toHaveText('R3 · Use');
    await shortInteract(page);
    await page.waitForFunction(() => window.jameraWorld.playerZ === 6);
    await page.waitForFunction(() => {
      const world = window.jameraWorld;
      return world.getCreature(world.playerCreatureId)?.z === 6 && world.getTile(100,100,6)?.creatures.some(c => c.id === world.playerCreatureId);
    });
    expect(await page.evaluate(() => [window.jameraWorld.playerX,window.jameraWorld.playerY])).toEqual([100,100]);
  });
}

test('controller picks up an available ground item from tile actions', async ({page}) => {
  await enter(page,1280,720,'fixture world pickup');
  await face(page,0);
  await page.waitForTimeout(420); // Past the 300 ms prompt delay, even on an otherwise idle tile.
  await expect(page.locator('.controller-world-action')).toBeHidden();
  expect(await page.evaluate(() => window.jameraPixi.stage.children[0].getChildByLabel('Controller interaction tile').visible)).toBe(false);
  const actions = await sheet(page);
  await expect(actions.getByRole('button',{name:'Pick up'})).toBeVisible();
  await expect(actions.getByRole('button',{name:'Use',exact:true})).toHaveCount(0);
  await expect(actions.getByRole('button',{name:'Attack',exact:true})).toHaveCount(0);
  await expect(actions.getByRole('button',{name:'Look',exact:true})).toBeFocused();
  // Emulate a busy test runner that receives a browser reply after the D-pad repeat delay.
  const delayedDriver = { async evaluate(fn, value) {
    const result = await page.evaluate(fn, value);
    await new Promise(resolve => setTimeout(resolve, 500));
    return result;
  } };
  await tap(delayedDriver,13);
  await expect(actions.getByRole('button',{name:'Pick up',exact:true})).toBeFocused();
  await select(page,'.action-sheet-backdrop','Pick up');
  await page.waitForFunction(() => !window.jameraWorld.getTile(100,100,7).items.some(i => i.id === 113));
});

for (const released of [false, true]) {
  test('a late turn during a '+(released ? 'released south glide' : 'held south step')+' keeps R3 on the lever', async ({page}) => {
    let northReply, southReply, deliver, used;
    await page.routeWebSocket('**/game', socket => {
      const server = socket.connectToServer();
      deliver = message => socket.send(message);
      server.onMessage(message => {
        if (message[2] === 0x6b && message[9] === 0x63) northReply = message;
        else if (message[2] === 0x67) southReply = message;
        else socket.send(message);
      });
      socket.onMessage(message => {
        if (message[2] === 0x82) {
          used = [message.readUInt16LE(3),message.readUInt16LE(5),message[7],message.readUInt16LE(8)];
        }
        server.send(message);
      });
    });
    await page.clock.install({time:new Date('2030-01-01T00:00:00Z')});
    await page.addInitScript(()=>localStorage.setItem('jamera.controller.highlightTile','true'));
    await enter(page,900,600,'fixture world use');
    await expect(page.locator('.controller-world-action')).toHaveText('R3 · Use');
    await page.clock.pauseAt(new Date('2030-01-01T01:00:00Z'));
    await page.evaluate(() => {
      const world = window.jameraWorld;
      const paint = world.onChange;
      world.onChange = () => {
        const north = world.getCreature(world.playerCreatureId).direction === 0;
        paint();
        if (!north) return;
        // The real turn and its renderer update complete before the next pad sample.
        queueMicrotask(() => {
          const outline = window.jameraPixi.stage.children[0].getChildByLabel('Controller interaction tile');
          window.lateTurn = {facing:world.getCreature(world.playerCreatureId).direction,
            marked:[outline.visible,outline.x/32,outline.y/32],
            guide:document.querySelector('.controller-world-action').textContent};
        });
      };
      window.testPad.axes[3] = -1;
    });
    await page.clock.runFor(32);
    await expect.poll(()=>!!northReply).toBe(true);
    await page.evaluate(()=>{window.testPad.axes[3]=0; window.testPad.axes[1]=1;});
    await page.clock.runFor(80);
    await expect.poll(()=>!!southReply).toBe(true);
    if (released) {
      await page.evaluate(()=>{window.testPad.axes[1]=0;});
      await page.clock.runFor(32);
    }
    deliver(northReply);
    await expect.poll(()=>page.evaluate(()=>!!window.lateTurn)).toBe(true);
    const turn = await page.evaluate(()=>window.lateTurn);
    await page.evaluate(()=>{const r3=window.testPad.buttons[11]; r3.pressed=true; r3.value=1;});
    await page.clock.runFor(16);
    await page.evaluate(()=>{const r3=window.testPad.buttons[11]; r3.pressed=false; r3.value=0;});
    await page.clock.runFor(16);
    await expect.poll(()=>used).toEqual([100,101,7,111]);
    expect(turn).toEqual({facing:2, marked:[true,100,101], guide:''});
    await page.evaluate(()=>{window.testPad.axes[1]=0;});
    deliver(southReply);
    await expect.poll(()=>page.evaluate(()=>[window.jameraWorld.playerX,window.jameraWorld.playerY])).toEqual([100,101]);
  });
}
