import { expect, test } from '@playwright/test';
import { walkthrough } from './controller-walkthrough.mjs';
import { fakeController, openMenu, press, select, tap } from './controller-flow.mjs';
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
  await openMenu(page);
  await page.getByRole('button',{name:'Chat',exact:true}).click();
  await page.locator('.full-chat-input-row input').fill(fixture);
  await page.locator('.full-chat-input-row button').click();
  await page.locator('.full-chat-close').click();
  await page.waitForFunction(id => window.jameraWorld?.getTile(101,100,7)?.items.some(i => i.id === id),
    fixture === 'fixture world read' ? 115 : 108);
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
    const bounds = frame?.visible ? frame.getBounds() : null;
    const tileMin = root.toGlobal({x:x*32,y:y*32});
    const tileMax = root.toGlobal({x:(x+1)*32,y:(y+1)*32});
    const prompt = document.querySelector('.controller-world-action')?.getBoundingClientRect();
    if (bounds && prompt &&
      Math.abs((bounds.minX+bounds.maxX)/2 - (tileMin.x+tileMax.x)/2) < 2 &&
      Math.abs((bounds.minY+bounds.maxY)/2 - (tileMin.y+tileMax.y)/2) < 2 &&
      bounds.width > 16 && bounds.height > 16 && prompt.width > 0 && prompt.left >= innerWidth*.05-2 &&
      prompt.right <= innerWidth*.95+2 && prompt.bottom <= innerHeight*.95+2) return null;

    // expect.poll prints its last sample when the five-second geometry check fails.
    const active = document.activeElement;
    return {
      expectedTile: { x, y, left:tileMin.x, top:tileMin.y, right:tileMax.x, bottom:tileMax.y },
      outline: bounds ? { left:bounds.minX, top:bounds.minY, right:bounds.maxX, bottom:bounds.maxY } : null,
      outlineVisible: !!frame?.visible,
      prompt: prompt ? { left:prompt.left, top:prompt.top, right:prompt.right, bottom:prompt.bottom } : null,
      viewport: { width:innerWidth, height:innerHeight },
      highlightEnabled: localStorage.getItem('jamera.controller.highlightTile') === 'true',
      settingsOpen: !!document.querySelector('.settings-pane.open'),
      focus: { tag:active?.tagName, inSettings:!!active?.closest('.settings-pane'), onMenu:!!active?.closest('.game-menu-btn') },
    };
  },[x,y])).toBeNull();
}
for (const [width, height] of [[1280,720], [390,844]]) {
  test('default interaction outline stays hidden at ' + width, async ({page}, info) => {
    await enter(page, width, height, 'fixture world use');
    await face(page, 1);
    await expect(page.locator('.controller-world-action')).toHaveText('R3 · Open');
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
    await expect(prompt).toHaveText('R3 · Open');
    await openMenu(page);
    await page.getByRole('button',{name:'Settings',exact:true}).click();
    await page.getByRole('tab',{name:'Controller',exact:true}).click();
    const highlight = page.getByRole('switch',{name:'Outline what I can use'});
    await expect(highlight).toHaveAttribute('aria-checked','false');
    await highlight.click();
    await expect(highlight).toHaveAttribute('aria-checked','true');
    await tap(page,1);
    await geometry(page,101,100);
    await press(page,4);
    await expect(prompt).toBeHidden();
    await press(page,4,false);
    await expect(prompt).toHaveText('R3 · Open');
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
    // A corpse also names the hold that loots it (#699).
    await expect(prompt).toHaveText(/^R3 · Open\s+Hold R3 · Loot all$/);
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
    await expect(prompt).toHaveText('R3 · Climb');
    await shortInteract(page);
    await page.waitForFunction(() => window.jameraWorld.playerZ === 6);
    await page.waitForFunction(() => {
      const world = window.jameraWorld;
      return world.getCreature(world.playerCreatureId)?.z === 6 && world.getTile(100,100,6)?.creatures.some(c => c.id === world.playerCreatureId);
    });
    expect(await page.evaluate(() => [window.jameraWorld.playerX,window.jameraWorld.playerY])).toEqual([100,100]);
  });
}

test('controller reads a sign with Look and eats berries from an empty bush one press at a time', async ({page}) => {
  await enter(page,1280,720,'fixture world read');
  const prompt = page.locator('.controller-world-action');
  await face(page,1);
  await expect(prompt).toHaveText('R3 · Read');
  await shortInteract(page);
  await expect(page.locator('.game-message-overlay .message.reading')).toContainText('You read: Welcome to the mock town.');
  await face(page,2);
  await expect(prompt).toHaveText('R3 · Eat');
  for (const left of [2,1,0]) {
    await shortInteract(page);
    await page.waitForFunction(left => {
      const berries = window.jameraWorld.getTile(100,101,7).items.find(i => i.id === 117);
      return left ? berries?.count === left : !berries;
    },left);
    // The next press is a new press, not a double press of the last one.
    await page.waitForTimeout(650);
  }
  // Only the empty bush is left: a guess, so R3 looks instead of using it.
  await expect(prompt).toHaveText('R3 · Look');
  expect(await page.evaluate(() => window.jameraWorld.getTile(100,101,7).items.map(i => i.id))).toContain(116);
});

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

test('no button keeps a focus ring after a menu closes', async ({page}) => {
  await enter(page,1280,720,'fixture world use');
  // Buttons on the game screen, not in a menu, that draw a ring.
  const ringed = () => page.evaluate(() => [...document.querySelectorAll('button')]
    .filter(button => button.getClientRects().length && getComputedStyle(button).outlineStyle !== 'none')
    .map(button => button.className || button.textContent));
  await tap(page,9);
  await expect(page.locator('.game-menu-pane.open')).toBeVisible();
  await select(page,'.game-menu-pane','Settings');
  await expect(page.locator('.settings-pane.open')).toBeVisible();
  await tap(page,9);
  await expect(page.locator('.settings-pane.open')).toHaveCount(0);
  await expect(page.locator('.game-menu-pane.open')).toHaveCount(0);
  await expect.poll(ringed).toEqual([]);
  // The closed menu keeps no button that could take the focus.
  expect(await page.locator('.game-menu-pane button').evaluateAll(buttons => buttons.filter(button => { button.focus(); return document.activeElement === button; }).length)).toBe(0);
  // Nor does any other button on the game screen show a ring, if one is there, after a remote or a mouse chose it.
  const checked = await page.evaluate(() => [...document.querySelectorAll('button')].flatMap(button => {
    button.focus();
    return document.activeElement === button ? [[button.className, getComputedStyle(button).outlineStyle]] : [];
  }));
  expect(checked.filter(([,outline]) => outline !== 'none')).toEqual([]);
  // In a menu the selected entry is marked, once: by its own border, not also by a ring.
  await tap(page,9);
  await expect(page.locator('.game-menu-pane.open')).toBeVisible();
  await tap(page,13);
  expect(await page.evaluate(() => {
    const style = getComputedStyle(document.activeElement);
    return [style.borderColor, style.outlineStyle];
  })).toEqual(['rgb(108, 178, 255)','none']);
});
