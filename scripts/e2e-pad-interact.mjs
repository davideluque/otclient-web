import { expect, test } from '@playwright/test';
import { walkthrough } from './controller-walkthrough.mjs';
import { boxesInHold, fakeController, holdForTile, openMenu, press, select, tap } from './controller-flow.mjs';
import { dragAssets, mockAssets } from './mock-assets.mjs';
import { installClock } from './test-clock.mjs';
import { differentPixels, hideMetricValues } from './lib/pictures.mjs';

async function enter(page,width,height,fixture,checkpoint,tv = width >= 900) {
  await page.setViewportSize({width,height});
  await page.addInitScript(fakeController);
  for (const [name,body] of Object.entries(fixture === 'fixture loose' ? dragAssets : mockAssets)) await page.route('**/assets/760/' + name, r => r.fulfill({body}));
  await page.goto('/play.html?' + (tv ? 'tv=1' : 'tv=0&gamepad=1') + '&autologin=0&telemetry=0&proxy=ws://127.0.0.1:18090');
  await expect.poll(() => page.evaluate(() => window.padPolls)).toBeGreaterThan(0);
  await tap(page,9);
  await page.getByLabel('Account number',{exact:true}).fill('1');
  await page.getByLabel('Password',{exact:true}).fill('1');
  await page.getByRole('button',{name:'Log in'}).click();
  await page.getByRole('button',{name:/Trinity/}).click();
  checkpoint?.('Open chat and await the world fixture');
  await openMenu(page);
  await page.getByRole('button',{name:'Chat',exact:true}).click();
  if (await page.locator('.quick-chat-expand').isVisible()) await page.locator('.quick-chat-expand').click(); // Without a controller it opens small.
  await page.locator('.full-chat-input-row input').fill(fixture);
  await page.locator('.full-chat-input-row button').click();
  await page.keyboard.press('Escape');
  if (fixture === 'fixture loose') {
    await page.waitForFunction(() => window.jameraWorld?.getTile(102,100,7)?.items.some(i => i.id === 113));
    return neutral(page);
  }
  const item = fixture === 'fixture world read' ? 115 : fixture === 'fixture world food' ? 117 : fixture === 'fixture world dog' ? 109 : 108;
  await page.waitForFunction(id => window.jameraWorld?.getTile(...(id === 117 ? [100,101,7] : [101,100,7]))?.items.some(i => i.id === id), item);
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
  await holdForTile(page);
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

const pictures = page => page.evaluate(() => {
  const root = window.jameraPixi.stage.children[0];
  return root.getChildrenByLabel('Controller button', true).filter(child => child.alpha).map(picture => {
    const at = picture.parent === root ? [Math.floor(picture.x / 32), Math.floor((picture.y + 9) / 32)].join()
      : picture.parent.children.find(child => child.text).text;
    return picture.children.find(child => child.text).text + ' at ' + at;
  }).sort();
});

test('both pictures leave with the mouse and return with the controller', async ({page}) => {
  await enter(page,844,600,'fixture world dog');
  await face(page,0);
  const buttons = ['R2 at Dog', 'R3 at 101,100'];
  await expect.poll(() => pictures(page)).toEqual(buttons);
  await page.mouse.move(100,300);
  await page.mouse.move(300,300,{steps:5});
  await expect.poll(() => pictures(page)).toEqual([]);
  await tap(page,4);
  await expect.poll(() => pictures(page)).toEqual(buttons);
});

for (const [fixture, verb, monster, tile] of [
  ['rats', 'Climb', 'Rat', '99,100'], ['dog', 'Close', 'Dog', '101,100'],
]) test('R3 can ' + verb + ' beside the ' + monster + ' while R2 attacks', async ({page}, info) => {
  await enter(page,1280,720,'fixture world ' + fixture);
  await face(page,0);
  await expect(line(page)).toHaveText('R3 · ' + verb);
  await expect.poll(() => pictures(page)).toEqual(['R2 at ' + monster, 'R3 at ' + tile]);
  await tap(page,7);
  await expect.poll(() => page.evaluate(() => window.mockReplies.messages.filter(m => /Target [1-9]/.test(m)))).toHaveLength(1);
  await expect(line(page)).toHaveText('R3 · ' + verb);
  await info.attach('before ' + verb, {body: await page.screenshot(), contentType: 'image/png'});
  await shortInteract(page);
  if (fixture === 'rats') await page.waitForFunction(() => window.jameraWorld.playerZ === 6);
  else await expect(line(page)).toHaveText('R3 · Open');
  await expect(page.locator('.action-sheet, .battle-pick')).toHaveCount(0);
  await info.attach('after ' + verb, {body: await page.screenshot(), contentType: 'image/png'});
  if (fixture === 'dog') {
    await page.waitForTimeout(650); // A second press on the same thing within 600 ms counts as a slip.
    await shortInteract(page);
    await expect(page.locator('.game-message-overlay .message')).toHaveText('It is locked.');
    await expect(line(page)).toHaveText('R3 · Open');
  }
});

for (const [width,height] of [[1280,720],[1920,1080]]) {
  walkthrough('controller uses the facing tile and climbs to the side at ' + width, {tag:'@controller-walkthrough'}, async ({page,checkpoint}) => {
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
    checkpoint('Face north with the ladder to the west');
    await face(page,0); // The ladder beside us comes before the corpse underfoot.
    await expect(page.locator('.controller-r3')).toHaveText(/^R3 · Climb\s*Hold: (more|Battle list)$/);
    checkpoint('Hold R3 and check the tile actions');
    const actions = await sheet(page);
    await expect(actions.getByRole('button',{name:'Attack'})).toHaveCount(0);
    await expect(actions.getByRole('button',{name:'Open',exact:true})).toBeVisible();
    checkpoint('Dismiss tile actions and open and leave the corpse');
    await select(page,'.action-sheet-backdrop','Open');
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

test('controller reads a sign with Look', async ({page}) => {
  await enter(page,1280,720,'fixture world read');
  const prompt = line(page);
  await face(page,1);
  await expect(prompt).toHaveText('R3 · Read');
  await shortInteract(page);
  await expect(page.locator('.look-text .message')).toContainText('You read: Welcome to the mock town.');
});

test('controller eats berries one press at a time and ignores the empty bush', async ({page}) => {
  await enter(page,1280,720,'fixture world food');
  const prompt = line(page);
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
  await expect(page.locator('.controller-r3')).not.toContainText('R3 · Look');
  await shortInteract(page);
  await expect(page.locator('.controller-world-action')).toHaveText('Nothing to do here');
  expect(await page.evaluate(() => window.jameraWorld.getTile(100,101,7).items.map(i => i.id))).toContain(116);
});

for (const [width,height,tv] of [[1280,720,false],[1920,1080,true]]) {
  walkthrough('pick up and move with R3 at ' + width, {tag:'@controller-walkthrough'}, async ({page,checkpoint}, info) => {
    test.setTimeout(180_000);
    await installClock(page, {time:new Date('2030-01-01T00:00:00Z')});
    // This asset set has no item names. The red item is loose and the pile carries a count.
    const moves = [], at = [102,0,100,0,7], pack = [255,255,3,0,0], south = [102,0,103,0,7];
    let send, refusal;
    await page.routeWebSocket(/\/game(\?|$)/, game => {
      const server = game.connectToServer();
      send = bytes => game.send(Buffer.from([bytes.length,0,...bytes]));
      game.onMessage(frame => {
        if (frame[2] === 0x96 && frame.toString('latin1').endsWith('fixture loose')) {
          // Leave one player in the Battle list until the loose item is picked up.
          send([0x6c,100,0,102,0,7,1, 0x6c,100,0,104,0,7,2, 0x6a,...at,113,0]);
        } else if (frame[2] === 0x78) {
          moves.push([...frame.subarray(3)]);
          if (refusal) return send([0xb4,0x17,refusal.length,0,...Buffer.from(refusal)]);
          if (moves.length === 1) send([0x6c,...at,1, 0x6c,100,0,99,0,7,1]);
          if (moves.length === 2) send([0x6c,...at,1, 0x6a,...south,114,0,37]);
        } else server.send(frame);
      });
    });
    const shot = name => page.screenshot({path:info.outputPath('pickup', name + '.png'), style:hideMetricValues});
    checkpoint('Walk into reach');
    await enter(page,width,height,'fixture loose',checkpoint,tv);
    await tap(page,4);
    await shot('01-rest');
    await tap(page,15);
    await shot('02-walk');
    await expect(page.locator('.controller-r3 .action')).toHaveText(['R3 · Pick up','Hold: Battle list']);
    await expect.poll(() => pictures(page)).toEqual(['R3 at 102,100']);
    const prompt = await page.locator('.controller-r3').boundingBox();
    const keys = await page.locator('.controller-hud ul.on').boundingBox();
    expect(prompt.x + prompt.width).toBeLessThan(keys.x);
    expect(await line(page).evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    await page.clock.pauseAt(new Date('2030-01-01T01:00:00Z'));
    const button = async (index, pressed) => {
      await page.evaluate(([i,down]) => Object.assign(window.testPad.buttons[i], {pressed:down,value:Number(down)}), [index,pressed]);
      await page.clock.runFor(48);
    };
    const click = async index => { await button(index,true); await button(index,false); };
    const itemAt = y => page.evaluate(y => window.jameraWorld.getTile(102,y,7).items.slice(1).map(i => [i.id,i.count]), y);
    const ring = () => page.evaluate(() => {
      const r = window.jameraPixi.stage.children[0].getChildByLabel('Move target');
      return r ? [r.x / 32,r.y / 32] : null;
    });
    checkpoint('Pick up without opening Battle');
    await shot('03-prompt');
    await button(11,true);
    await shot('04-pressed');
    await button(11,false);
    await expect.poll(() => itemAt(100)).toEqual([]);
    expect(moves).toEqual([[...at,113,0,1,...pack,1]]);
    await page.clock.fastForward(700);
    await page.clock.runFor(48);
    expect(await pictures(page)).toEqual([]);
    await expect(page.locator('.battle-pick,.action-sheet,.hold-ring')).toHaveCount(0);
    await shot('05-gone');

    const menu = page.locator('.action-sheet'), aim = page.locator('.use-with-aim');
    async function hold(name) {
      await button(11,true);
      await page.clock.fastForward(240);
      await expect(page.locator('.controller-r3 .hold-ring')).toHaveCount(1);
      await shot(name + '-holding');
      await page.clock.fastForward(300);
      await button(11,false);
      await expect(menu.getByRole('button',{name:'Pick up',exact:true})).toBeFocused();
      await shot(name + '-open');
    }
    checkpoint('Move the whole pile three tiles with a held direction');
    send([0x6a,...at,114,0,37]);
    await expect.poll(() => itemAt(100)).toEqual([[114,37]]);
    await page.clock.runFor(48);
    await expect(page.locator('.controller-r3 .action')).toHaveText(['R3 · Pick up','Hold: more']);
    await shot('06-gold');
    await hold('07');
    await click(13);
    await expect(menu.getByRole('button',{name:'Move',exact:true})).toBeFocused();
    await shot('08-move');
    await click(0);
    await expect(aim).toContainText('Move item where?');
    expect(await ring()).toEqual([102,100]);
    await shot('09-aim');
    await button(13,true);
    for (let i = 1; i <= 3; i++) {
      if (i > 1) {
        await page.clock.fastForward(i === 2 ? 390 : 165);
        await page.clock.runFor(32); // Draw the step before the next repeat.
      }
      expect(await ring()).toEqual([102,100+i]);
      expect(await aim.evaluate(el => {
        const px = key => parseFloat(document.documentElement.style.getPropertyValue(key));
        const target = window.jameraPixi.stage.children[0].getChildByLabel('Move target');
        const size = px('--world-tile'), y = px('--player-y') + (target.y / 32 - window.jameraWorld.playerY) * size;
        const box = el.getBoundingClientRect();
        return box.bottom <= y - size/2 || box.top >= y + size/2;
      })).toBe(true);
      // The bars stay readable.
      const bars = await page.locator('.hud').boundingBox(), box = await aim.boundingBox();
      if (await aim.evaluate(el => el.classList.contains('above'))) expect(box.y).toBeGreaterThanOrEqual(bars.y + bars.height - 1);
      await shot('1' + i + '-down');
    }
    await button(13,false);
    await click(0);
    await expect.poll(() => itemAt(103)).toEqual([[114,37]]);
    expect(await itemAt(100)).toEqual([]);
    expect(moves[1]).toEqual([...at,114,0,1,...south,37]);
    expect(await ring()).toBeNull();
    await expect(aim).toHaveCount(0);
    await page.clock.runFor(48);
    await shot('14-moved');

    checkpoint('Open and cancel twice');
    send([0x6a,...at,113,0]);
    await expect.poll(() => itemAt(100)).toHaveLength(1);
    await page.clock.fastForward(400);
    await page.clock.runFor(48);
    await expect(line(page)).toHaveText('R3 · Pick up');
    const before = await shot('15-before');
    for (const round of ['16','17']) {
      await hold(round);
      await click(1);
      await page.clock.fastForward(400);
      await page.clock.runFor(48);
      await expect(page.locator('.action-sheet,.hold-ring,.use-with-aim')).toHaveCount(0);
      expect(await pictures(page)).toEqual(['R3 at 102,100']);
      expect(await differentPixels(page,before,await shot(round + '-closed'))).toBeLessThan(200);
      await expect(page.locator('.controller-hud [data-pressed=true]')).toHaveCount(0);
      expect(moves).toHaveLength(2);
    }

    checkpoint('Show each server refusal once and leave the item in place');
    for (const [name,text] of [['18-full','You cannot put more objects in this container.'], ['19-heavy','This object is too heavy.']]) {
      refusal = text;
      await click(11);
      await page.clock.fastForward(700);
      await expect(page.locator('.game-message-overlay .message')).toHaveText([text]);
      await expect(page.locator('.controller-world-action')).toBeHidden();
      await shot(name);
    }
    refusal = 'You cannot throw there.';
    await hold('20');
    await click(13);
    await click(0);
    await click(15);
    await click(15);
    await click(15);
    await shot('21-too-far');
    await click(0);
    await expect(page.locator('.game-message-overlay .message')).toHaveText([refusal]);
    await shot('22-refused');
    expect(await itemAt(100)).toHaveLength(1);
    expect(moves.slice(2)).toEqual([[...at,113,0,1,...pack,1], [...at,113,0,1,...pack,1], [...at,113,0,1,105,0,100,0,7,1]]);
  });
}

test('controller picks up an available ground item from tile actions', async ({page}) => {
  await enter(page,1280,720,'fixture world pickup');
  await face(page,0);
  await expect(line(page)).toHaveText('R3 · Climb'); // Holding still reaches the loose item.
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
  await expect(line(page)).toHaveText('R3 · Climb');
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

test('letting go during the ring still uses the door and cancels other holds', async ({page}, info) => {
  await page.addInitScript(() => localStorage.setItem('otclient.pad.holdMs', '1000')); // Time to let go, also on a slow machine.
  await enter(page,1920,1080,'fixture world use');
  await face(page,1);
  await expect(line(page)).toHaveText('R3 · Open');
  const door = () => page.evaluate(() => window.jameraWorld.getTile(101,100,7).items.map(i => i.id).join());
  const closed = await door();
  expect(await letGoAtRing(page,11)).toContain('R3|');
  await expect(page.locator('.hold-ring')).toHaveCount(0);
  await expect(page.locator('.action-sheet')).toHaveCount(0);
  await expect.poll(door).not.toBe(closed);
  // L3 has no hint on the screen: one shows while it is held.
  expect(await letGoAtRing(page,10)).toBe('L3|L3Stop attacking');
  await expect(page.locator('.controller-hud-hold')).toHaveCount(0);
  // The ring lies on the frame of the button at the other sizes too (#950).
  for (const size of ['small','large']) {
    await page.evaluate(size => { document.documentElement.dataset.uiSize = size; }, size);
    expect(await letGoAtRing(page,10)).toBe('L3|L3Stop attacking');
  }
  await page.evaluate(() => { delete document.documentElement.dataset.uiSize; });
  // A tap and a full hold right after it still work.
  await expect(line(page)).toHaveText('R3 · Close');
  await shortInteract(page);
  await expect.poll(door).toBe(closed);
  const actions = await sheet(page);
  await expect(actions).toBeVisible();
  await page.screenshot({path:info.outputPath('after-hold.png')});
});

for (const [width,height,size] of [[1280,720,'large'],[1920,1080,'medium']]) {
  test('R3 and the held touchpad both say their whole text beside each other, also with a long name, at ' + width + ' ' + size + ' (#950)', async ({page}, info) => {
    await page.addInitScript(() => { localStorage.setItem('otclient.pad.holdMs', '1000'); });
    await enter(page,width,height,'fixture world use');
    await page.evaluate(size => {
      document.documentElement.dataset.uiSize = size;
      const w = window.jameraWorld, me = w.getCreature(w.playerCreatureId);
      const npc = {...me, id:0x80000100, name:'Priestess of the Burning Flame', x:w.playerX + 1, y:w.playerY};
      w.creatures.set(npc.id, npc);
      w.getTile(npc.x,npc.y,npc.z).things.push({kind:'creature', creature:npc});
      w.creatureRevision++;
      w.onChange();
    },size);
    await face(page,1);
    await expect(line(page)).toHaveText('R3 · Talk: Priestess of the Burning Flame');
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
    await whole();
    await page.screenshot({path:info.outputPath('long-name-' + width + '.png')});
  });
}

for (const [width,height,size] of [[1280,720,'small'],[1280,720,'large'],[1920,1080,'medium'],[390,844,'medium'],[580,900,'medium'],[640,360,'medium']]) {
  const upright = width < height;
  test('the touchpad says what holding it does beside the line of R3, which stays where it is, at ' + width + ' ' + size + ' (#950)', async ({page}, info) => {
    await page.addInitScript(() => localStorage.setItem('otclient.pad.holdMs', '1000'));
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
    // Three texts side by side are too much for 640 pixels: then the words of R3 are cut off, but it stays where it is.
    expect({...both.during[0], ...width === 640 && {width:before[0].width}}).toEqual(before[0]);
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

test('holding R3 gives the D-pad to the battle list, and holding cross attacks a player (#946)', async ({page}, info) => {
  test.setTimeout(120_000);
  const sent = [];
  let game;
  await page.routeWebSocket(/\/game(\?|$)/, route => {
    const server = route.connectToServer();
    game = route;
    route.onMessage(message => {
      if (Buffer.isBuffer(message) && (message[2] === 0xa0 || message[2] === 0xa1)) sent.push([...message.subarray(2)]);
      server.send(message);
    });
  });
  await enter(page,1280,720,'fixture world use');
  await face(page,1);
  const list = page.locator('.battle-list'), hints = page.locator('.battle-pick .gp-hints');
  await expect(list).toBeHidden();
  await press(page,11);
  try { await expect(hints).toBeVisible(); } finally { await press(page,11,false); }
  for (let i = 0; i < 8 && await list.locator('.marked').filter({hasText:'Other player'}).count() === 0; i++) await tap(page,13);
  await expect(list.locator('.marked')).toHaveText(/Other player/);
  await expect(hints).toContainText('Hold: Attack');
  // Everything of the list fits in it.
  const box = await list.boundingBox(), foot = await hints.boundingBox();
  expect(foot.x + foot.width).toBeLessThanOrEqual(box.x + box.width + 1);
  expect(foot.y + foot.height).toBeLessThanOrEqual(box.y + box.height + 1);
  // At every size a button and its word stand on one line, R3 offers no attack on somebody else, and the four hotkeys are dim.
  const before = await page.evaluate(() => document.documentElement.dataset.uiSize);
  for (const size of ['small','large','medium']) {
    await page.evaluate(size => { document.documentElement.dataset.uiSize = size; }, size);
    const apart = await hints.evaluate(line => [...line.children].filter(hint => {
      const [key,word] = [hint.firstElementChild,hint.lastElementChild].map(el => el.getBoundingClientRect()), all = line.getBoundingClientRect();
      return word.left < key.right || Math.abs(word.top + word.height / 2 - key.top - key.height / 2) > key.height / 2 || word.right > all.right + 1;
    }).map(hint => hint.textContent));
    expect(apart, size).toEqual([]);
    await info.attach('battle list ' + size, {body: await page.screenshot(), contentType: 'image/png'});
  }
  await page.evaluate(size => { if (size) document.documentElement.dataset.uiSize = size; else delete document.documentElement.dataset.uiSize; }, before);
  await expect(line(page)).not.toContainText('Attack');
  await expect(page.locator('.controller-hud ul.on li[data-taken=true]')).toHaveCount(4);
  sent.length = 0;
  await shortInteract(page,0);
  await expect(page.locator('.battle-say')).toContainText('Hold to attack');
  expect(sent).toEqual([]);
  await press(page,0);
  try { await expect.poll(() => sent.map(([op]) => op)).toEqual([0xa0,0xa1]); } finally { await press(page,0,false); }
  expect(sent[0].slice(-1)).toEqual([0]);
  expect(Buffer.from(sent[1]).readUInt32LE(1)).toBe(0x10000002);
  await expect(list).toBeHidden();
  const off = page.locator('.status-bar .chip.on').filter({hasText:'Secure mode off'});
  await expect(off).toHaveCount(1);
  await info.attach('fight', {body: await page.screenshot(), contentType: 'image/png'});

  // The line breaks in the middle of the fight: back in the game secure mode is on.
  sent.length = 0;
  game.close({code:3000,reason:'the line broke'});
  await expect.poll(() => sent.find(([op]) => op === 0xa0)?.at(-1), {timeout:20_000}).toBe(1);
  await page.waitForFunction(() => window.jameraWorld?.getCreature(0x10000002));
  await expect(page.locator('.jamera-login')).toBeHidden();
  await expect(off).toHaveCount(0);

  // I die in a fight: it goes on again at once.
  await neutral(page);
  await press(page,11);
  try { await expect(hints).toBeVisible(); } finally { await press(page,11,false); }
  for (let i = 0; i < 8 && await list.locator('.marked').filter({hasText:'Other player'}).count() === 0; i++) await tap(page,13);
  await expect(list.locator('.marked')).toHaveText(/Other player/);
  await press(page,0);
  try { await expect(off).toHaveCount(1); } finally { await press(page,0,false); }
  sent.length = 0;
  const words = 'You are dead.', payload = [0xb4,0x13,words.length,0,...Buffer.from(words)];
  game.send(Buffer.from([payload.length,0,...payload]));
  await expect(page.locator('.death-dialog')).toBeVisible();
  await expect.poll(() => sent.filter(([op]) => op === 0xa0).at(-1)?.at(-1)).toBe(1);
  await expect(off).toHaveCount(0);
});

test.describe('looking after a refused use', () => {
  test.use({hasTouch:true});

  test('a tap, mouse click and R3 each use once and look once without walking', async ({page}, info) => {
    const sent = [], refusal = 'You cannot use this object.';
    const objects = [
      {direction:1, id:108, verb:'Open', description:'You see a door.\nYou read: Keep closed.'},
      {direction:2, id:111, verb:'Use', description:'You see a lever.'},
    ];
    // Leave the mock's door and lever in place. Neither has a working action here.
    await page.routeWebSocket(/\/game(\?|$)/, game => {
      const server = game.connectToServer();
      game.onMessage(frame => {
        const op = frame[2];
        if (op >= 0x64 && op <= 0x6d || op >= 0x82 && op <= 0x84 || op === 0x8c) sent.push([...frame.subarray(2)]);
        const object = (op === 0x82 || op === 0x8c) && objects.find(o => o.id === frame.readUInt16LE(8));
        if (!object) return server.send(frame);
        const text = op === 0x82 ? refusal : object.description;
        game.send(Buffer.from([4 + text.length, 0, 0xb4, op === 0x82 ? 0x17 : 0x16, text.length, 0, ...Buffer.from(text)]));
      });
    });
    await enter(page,390,844,'fixture world use');
    sent.length = 0;
    const expected = [], look = page.locator('.look-text .message');
    for (const [by,width,height] of [['tap',390,844],['tap',1440,900],['mouse',1440,900],['pad',1440,900]]) {
      await page.setViewportSize({width,height});
      await neutral(page);
      if (by === 'mouse') await page.waitForTimeout(510); // Let the synthesized click window after a tap end.
      for (const {direction,id,verb,description} of objects) {
        const dx = Number(direction === 1), dy = Number(direction === 2);
        if (by === 'pad') {
          await face(page,direction);
          await expect(line(page)).toHaveText('R3 · ' + verb);
          await shortInteract(page);
        } else {
          const [x,y] = await page.evaluate(([dx,dy]) => {
            const px = key => parseFloat(document.documentElement.style.getPropertyValue(key));
            return [px('--player-x') + dx * px('--world-tile'), px('--player-y') + dy * px('--world-tile')];
          },[dx,dy]);
          if (by === 'tap') await page.touchscreen.tap(x,y);
          else await page.mouse.click(x,y);
        }
        const target = [100+dx,0,100+dy,0,7,id,0,1];
        expected.push([0x82,...target,0], [0x8c,...target]);
        await expect(look).toHaveText(description);
        await expect(look).toBeVisible();
        await expect(page.locator('.game-message-overlay')).not.toContainText(refusal);
        expect(sent).toEqual(expected);
        if (by === 'tap' && dx) await page.screenshot({path:info.outputPath('tap-' + width + 'x' + height + '.png')});
      }
    }
    await neutral(page);
    expect(sent).toEqual(expected);
  });
});
