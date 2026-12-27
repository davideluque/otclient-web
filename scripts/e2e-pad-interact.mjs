import { expect, test } from '@playwright/test';
import { walkthrough } from './controller-walkthrough.mjs';
import { boxesInHold, fakeController, openMenu, press, select, tap } from './controller-flow.mjs';
import { mockAssets } from './mock-assets.mjs';

async function enter(page,width,height,fixture,checkpoint) {
  await page.setViewportSize({width,height});
  await page.addInitScript(fakeController);
  for (const [name,body] of Object.entries(mockAssets)) await page.route('**/assets/760/' + name, r => r.fulfill({body}));
  await page.goto('/jamera.html?' + (width < 900 ? 'tv=0&gamepad=1' : 'tv=1') + '&autologin=0&telemetry=0&proxy=ws://127.0.0.1:18090');
  await expect.poll(() => page.evaluate(() => window.padPolls)).toBeGreaterThan(0);
  await tap(page,9);
  await page.getByLabel('Account number',{exact:true}).fill('1');
  await page.getByLabel('Password',{exact:true}).fill('1');
  await page.getByRole('button',{name:'Log in'}).click();
  await page.getByRole('button',{name:/Trinity/}).click();
  checkpoint?.('Open chat and await the world fixture');
  await openMenu(page);
  await page.getByRole('button',{name:'Chat',exact:true}).click();
  await page.locator('.full-chat-input-row input').fill(fixture);
  await page.locator('.full-chat-input-row button').click();
  await page.keyboard.press('Escape');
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
const line = page => page.locator('.controller-r3 .action').first();
for (const [width, height] of [[1280,720], [390,844]]) {
  test('R3 marks the tile it tried only for a moment, and its line never moves, at ' + width, async ({page}, info) => {
    await enter(page, width, height, 'fixture world use');
    await face(page, 1);
    await expect(line(page)).toHaveText('R3 · Open');
    const place = await page.locator('.controller-r3').boundingBox();
    await page.screenshot({path: info.outputPath('door-' + width + '.png')});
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
    await face(page, 2);
    await expect(line(page)).toHaveText('R3 · Use');
    const now = await page.locator('.controller-r3').boundingBox();
    expect([now.x, now.y, now.height]).toEqual([place.x, place.y, place.height]);
  });
}

for (const [width,height] of [[1280,720],[1920,1080]]) {
  walkthrough('controller uses the facing tile and underfoot corpse at ' + width, {tag:'@controller-walkthrough'}, async ({page,checkpoint}) => {
    checkpoint('Login and select the character');
    await enter(page,width,height,'fixture world use',checkpoint);
    checkpoint('Face the door');
    const prompt = line(page);
    await face(page,1);
    await expect(prompt).toHaveText('R3 · Open');
    // With L1 held R3 does the same, so its line stays.
    await press(page,4);
    await expect(page.locator('.controller-hud ul.on')).toHaveAttribute('data-set','1');
    await expect(prompt).toHaveText('R3 · Open');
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
    await expect(page.locator('.controller-r3')).toHaveText(/^R3 · Open\s*Hold: more$/);
    checkpoint('Hold R3 and check the tile actions');
    const actions = await sheet(page);
    await expect(actions.getByRole('button',{name:'Attack'})).toHaveCount(0);
    await expect(actions.getByRole('button',{name:'Open',exact:true})).toBeVisible();
    checkpoint('Dismiss tile actions and open and leave the corpse');
    await tap(page,1);
    await expect(actions).toHaveCount(0);
    await neutral(page);
    await shortInteract(page);
    await expect(page.locator('.loot-row .loot-name')).toHaveText('Training corpse');
    await neutral(page);
    await shortInteract(page,1);
    await expect(page.locator('.loot-row')).toBeHidden();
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
  const prompt = line(page);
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
  await expect(page.locator('.controller-r3')).toHaveText('Hold R3 · Pick up'); // A press alone does nothing here.
  const actions = await sheet(page);
  await expect(actions.getByRole('button',{name:'Pick up'})).toBeVisible();
  await expect(actions.getByRole('button',{name:'Use',exact:true})).toHaveCount(0);
  await expect(actions.getByRole('button',{name:'Attack',exact:true})).toHaveCount(0);
  await expect(actions.getByRole('button',{name:'Pick up',exact:true})).toBeFocused();
  // Emulate a busy test runner that receives a browser reply after the D-pad repeat delay.
  const delayedDriver = { async evaluate(fn, value) {
    const result = await page.evaluate(fn, value);
    await new Promise(resolve => setTimeout(resolve, 500));
    return result;
  } };
  await tap(delayedDriver,13);
  await expect(actions.getByRole('button',{name:'Move',exact:true})).toBeFocused();
  await tap(delayedDriver,12);
  await expect(actions.getByRole('button',{name:'Pick up',exact:true})).toBeFocused();
  await select(page,'.action-sheet-backdrop','Pick up');
  await page.waitForFunction(() => !window.jameraWorld.getTile(100,100,7).items.some(i => i.id === 113));
});

test('Move asks where a ground item goes, and square puts it in the backpack', async ({page}) => {
  await enter(page,1280,720,'fixture world pickup');
  await face(page,0);
  await expect(page.locator('.controller-r3')).toHaveText('Hold R3 · Pick up');
  await sheet(page);
  await select(page,'.action-sheet-backdrop','Move');
  const aim = page.locator('.use-with-aim');
  await expect(aim).toContainText('where?');
  await expect(aim).not.toContainText('Move here');
  await tap(page,15);
  await expect(aim).toContainText('Move here');
  if (process.env.SHOT) await page.screenshot({path:process.env.SHOT});
  await tap(page,1);
  await expect(aim).toHaveCount(0);
  await sheet(page);
  await select(page,'.action-sheet-backdrop','Move');
  await tap(page,2);
  await expect(aim).toHaveCount(0);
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
  })).toEqual(['rgb(240, 214, 138)','none']);
});

/** Holds a button until its ring shows and lets go in that same frame; says what the ring stood on. */
const letGoAtRing = (page, button) => page.evaluate(button => new Promise((done, failed) => {
  const b = window.testPad.buttons[button], since = performance.now();
  b.value = 1; b.pressed = true;
  requestAnimationFrame(function look() {
    const ring = document.querySelector('.hold-ring');
    if (!ring && performance.now() - since < 10000) { requestAnimationFrame(look); return; }
    const badge = ring && ring.parentElement, a = ring && ring.getBoundingClientRect(), b2 = badge && badge.getBoundingClientRect();
    const around = ring && ['x','y','width','height'].every(side => Math.abs(a[side] - b2[side]) < .6);
    const hint = ring && badge.textContent + '|' + badge.parentElement.textContent + (around ? '' : ' (the ring is elsewhere)');
    b.value = 0; b.pressed = false;
    if (!ring) failed(Error('no ring'));
    else requestAnimationFrame(() => requestAnimationFrame(() => done(hint)));
  });
}), button);

test('a ring shows a hold; letting go early does neither the hold nor the tap (#832)', async ({page}, info) => {
  await page.addInitScript(() => localStorage.setItem('jamera.pad.holdMs', '1000')); // Time to let go, also on a slow machine.
  await enter(page,1920,1080,'fixture world use');
  await face(page,1);
  await expect(line(page)).toHaveText('R3 · Open');
  const door = () => page.evaluate(() => window.jameraWorld.getTile(101,100,7).items.map(i => i.id).join());
  const closed = await door();
  expect(await letGoAtRing(page,11)).toContain('R3|');
  await expect(page.locator('.hold-ring')).toHaveCount(0);
  await expect(page.locator('.action-sheet')).toHaveCount(0);
  expect(await door()).toBe(closed);
  // L3 has no hint on the screen: one shows while it is held.
  expect(await letGoAtRing(page,10)).toBe('L3|L3Stop attacking');
  await expect(page.locator('.controller-hud-hold')).toHaveCount(0);
  // The ring lies on the frame of the button at the other sizes too (#950).
  for (const size of ['small','large']) {
    await page.evaluate(size => { document.documentElement.dataset.uiSize = size; }, size);
    expect(await letGoAtRing(page,11)).not.toContain('elsewhere');
    expect(await letGoAtRing(page,10)).toBe('L3|L3Stop attacking');
  }
  await page.evaluate(() => { delete document.documentElement.dataset.uiSize; });
  // A tap and a full hold right after it still work.
  await expect(line(page)).toHaveText('R3 · Open');
  await shortInteract(page);
  await expect.poll(door).not.toBe(closed);
  const actions = await sheet(page);
  await expect(actions).toBeVisible();
  await page.screenshot({path:info.outputPath('after-hold.png')});
});

for (const [width,height,size] of [[1280,720,'large'],[1920,1080,'medium']]) {
  test('R3 and the held touchpad both say their whole text beside each other, also with a long name, at ' + width + ' ' + size + ' (#950)', async ({page}, info) => {
    await page.addInitScript(() => { localStorage.setItem('jamera.pad.holdMs', '1000'); localStorage.setItem('jamera.controller.attackTip', 'seen'); localStorage.setItem('jamera.controller.spellSetsTip', 'seen'); });
    await enter(page,width,height,'fixture world use');
    await page.evaluate(size => {
      document.documentElement.dataset.uiSize = size;
      const w = window.jameraWorld, me = w.getCreature(w.playerCreatureId);
      w.creatures.set(0x40000100,{...me,id:0x40000100,name:'Priestess of the Burning Flame',x:w.playerX + 1,y:w.playerY - 1,health:80,direction:2,skull:undefined,shield:undefined,fromX:undefined,fromY:undefined,lastMoveAt:undefined});
      w.creatureRevision++;
      w.onChange();
    },size);
    await expect(line(page)).toHaveText('R3 · Attack: Priestess of the Burning Flame');
    const whole = async () => {
      const {before,during,hint,cut} = await boxesInHold(page,17,['.controller-r3','.controller-hud','.controller-hud-notes']), [r3,hotkeys,notes] = during;
      expect(cut).toEqual([]);
      expect(r3).toEqual(before[0]);
      expect(hint.x).toBeGreaterThan(r3.x + r3.width);
      expect(Math.abs(hint.y - r3.y)).toBeLessThan(1);
      expect(hint.x + hint.width).toBeLessThan(hotkeys.x);
      expect(notes.y + notes.height).toBeLessThanOrEqual(hint.y);
      return r3;
    };
    const alone = await whole();
    // A tip or another note stands above that line and takes nothing from it.
    await page.evaluate(() => { const tip = document.querySelector('.controller-hud-tip'); tip.textContent = 'Press L3 to attack the nearest monster.'; tip.hidden = false; });
    expect(await whole()).toEqual(alone);
    await page.screenshot({path:info.outputPath('long-name-' + width + '.png')});
  });
}

for (const [width,height,size] of [[1280,720,'small'],[1280,720,'large'],[1920,1080,'medium'],[390,844,'medium'],[580,900,'medium'],[640,360,'medium']]) {
  const upright = width < height;
  test('the touchpad says what holding it does beside the line of R3, which stays where it is, at ' + width + ' ' + size + ' (#950)', async ({page}, info) => {
    await page.addInitScript(() => localStorage.setItem('jamera.pad.holdMs', '1000'));
    await enter(page,width,height,'fixture world use');
    await page.evaluate(size => { document.documentElement.dataset.uiSize = size; }, size);
    await face(page,1);
    await expect(line(page)).toHaveText('R3 · Open');
    await page.screenshot({path:info.outputPath('no-hold-' + width + '-' + size + '.png')});
    const apart = (a, b) => a.x + a.width <= b.x + 1 || b.x + b.width <= a.x + 1 || a.y + a.height <= b.y + 1 || b.y + b.height <= a.y + 1;
    const parts = ['.controller-r3','.controller-corner','.chat-glance-stack','.controller-hud ul'];
    const {before,during,hint,ring,text,cut} = await boxesInHold(page,17,parts), [r3,corner,...others] = during;
    expect(text).toMatch(/^Touchpad./);
    expect(cut).toEqual([]);
    expect(r3).toEqual(before[0]);
    if (upright) expect(hint.y + hint.height).toBeLessThanOrEqual(r3.y);
    else {
      expect(hint.x).toBeGreaterThan(r3.x + r3.width);
      expect(Math.abs(hint.y - r3.y)).toBeLessThan(1);
    }
    for (const other of others) if (other) expect(apart(corner,other)).toBe(true);
    // The whole ring is inside the frame, which is 2 pixels wide and cuts off what lies on it.
    expect(ring.y).toBeGreaterThanOrEqual(hint.y + 1.9);
    expect(ring.y + ring.height).toBeLessThanOrEqual(hint.y + hint.height - 1.9);
    await expect(page.locator('.controller-hud-hold')).toHaveCount(0);
    expect(await page.locator('.controller-r3').boundingBox()).toEqual(before[0]);
    // L3 is held as well: upright these are three lines.
    const both = await boxesInHold(page,[10,17],parts);
    expect(both.during[0]).toEqual(before[0]);
    for (const other of both.during.slice(2)) if (other) expect(apart(both.during[1],other)).toBe(true);
    // Where R3 has nothing to say, the held button stands in its place.
    await expect(page.locator('.controller-hud-hold')).toHaveCount(0);
    await page.evaluate(() => { document.querySelector('.controller-r3').hidden = true; });
    const alone = await boxesInHold(page,17,['.controller-r3']);
    expect(alone.during).toEqual([null]);
    expect(Math.abs(alone.hint.x - r3.x)).toBeLessThan(1);
    expect(Math.abs(alone.hint.y - r3.y)).toBeLessThan(1);
  });
}
