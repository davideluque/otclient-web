/* global Buffer, window, document, localStorage, Event, requestAnimationFrame, innerHeight, innerWidth, getComputedStyle, visualViewport */
import {waitForBounces} from './lib/pressBounce.mjs';
import {expect,test} from '@playwright/test';
import {mockAssets} from './mock-assets.mjs';
import { saveHotkeys } from './controller-flow.mjs';

test.use({hasTouch:true,isMobile:true,viewport:{width:844,height:390}});

async function play(page) {
  for (const [file,body] of Object.entries(mockAssets)) await page.route('**/assets/760/' + file,r => r.fulfill({body}));
  await page.goto('/play.html?autologin=0&telemetry=0&proxy=ws://127.0.0.1:18090');
  await page.getByLabel('Account number',{exact:true}).fill('1');
  await page.getByLabel('Password',{exact:true}).fill('mock');
  await page.getByRole('button',{name:'Log in'}).tap();
  await page.getByRole('button',{name:/Trinity/}).tap();
  await page.waitForFunction(() => window.jameraWorld?.playerCreatureId && !document.querySelector('.login-backdrop'));
}
const openSettings = async page => {
  await page.locator('.game-menu-btn').tap();
  await page.getByRole('button',{name:'Settings',exact:true}).tap();
};

for (const party of [false,true]) test('on a phone everything has its own place, and every button is big enough for a finger' + (party ? ', also as the leader of a party' : ''),async({page}) => {
  // A hotkey in another set: the button that turns the sets is there.
  await page.addInitScript(saveHotkeys, {words:['exura','exori','utevo lux','','','',...Array(17).fill(''),'exura vita']});
  await page.addInitScript(() => localStorage.setItem('otclient.settings.device.showMetrics','true'));
  await play(page);
  if (!await page.locator('.battle-list').isVisible()) {
    await page.locator('.game-menu-btn').tap();
    await page.getByRole('button',{name:'Battle',exact:true}).tap();
  }
  // More monsters than any phone has rows for.
  await page.evaluate(() => {
    const w = window.jameraWorld, me = w.getCreature(w.playerCreatureId);
    for (let i = 0; i < 8; i++) w.creatures.set(0x40000100 + i,{...me,id:0x40000100 + i,name:'Orc Warrior',x:w.playerX + 1 + i % 4,y:w.playerY - 2 + i % 3,health:80,skull:undefined,shield:undefined,fromX:undefined,fromY:undefined,lastMoveAt:undefined});
    w.creatureRevision++;
  });
  await expect.poll(() => page.locator('.battle-list .entry').count()).toBeGreaterThanOrEqual(8);
  if (party) {
    // This server has no shared experience, so its button is only shown.
    await page.addStyleTag({content:'.battle-list:not(.tight) .shared-exp { display:block !important }'});
    await page.evaluate(() => {
      const w = window.jameraWorld;
      w.getCreature(w.playerCreatureId).shield = 'Leader';
      document.querySelector('.battle-list .shared-exp').textContent = 'Enable shared experience';
    });
    await expect(page.locator('.battle-list .leave-party')).toBeVisible();
  }
  // Left, right, top, bottom: what an iPhone, and an Android phone with a camera in the screen, keep free.
  const none = [0,0,0,0], iPhone = [47,47,0,21], upright = [0,0,47,34];
  const looks = [[844,390,none],[667,375,none],[640,360,none],[640,360,[0,0,0,21]],[844,390,[0,0,0,21]],[390,844,none],[360,640,none],
    [844,390,iPhone],[812,375,iPhone],[780,360,[32,0,0,0]],[390,844,upright],[375,812,upright],[360,780,[0,0,32,0]],[480,320,none],[568,320,none],[360,620,none]];
  for (const [width,height,kept] of looks) {
    await page.setViewportSize({width,height});
    for (const talk of height > width ? [true,false] : [false]) {
    await page.evaluate(([left,right,top,bottom]) => {
      const free = {left,right,top,bottom};
      for (const side in free) document.documentElement.style.setProperty('--game-inset-' + side,free[side] + 'px','important');
      window.dispatchEvent(new Event('resize'));
    },kept);
    const chat = page.locator('.quick-chat');
    if (await chat.isVisible() !== talk) await page.locator('.chat-open-btn').tap();
    await expect(chat).toBeVisible({visible:talk});
    // The new places come with the next frames, and on a slow machine a frame can take long.
    await page.waitForFunction(upright => document.documentElement.classList.contains('phone-upright') === upright, height > width);
    await page.waitForTimeout(700); // The rows are counted with the next refresh of the list, twice a second.
    // Two frames after a resize the world has its new place, and the battle list counts its rows again.
    await page.evaluate(() => new Promise(done => { let frames = 4; requestAnimationFrame(function next() { if (--frames) requestAnimationFrame(next); else done(); }); }));
    const found = await page.evaluate(([[left,right,top,bottom],talk,party]) => {
      const free = {left,right,top,bottom};
      // The longest numbers a player gets to see for a long time.
      document.querySelector('.hud .hp .num').firstChild.textContent = '4850';
      document.querySelector('.hud .hp .num small').textContent = '/ 4850';
      // Sideways on the narrowest screens the frame rate stands in the middle of the top.
      const line = innerHeight > innerWidth || innerWidth > 583;
      document.querySelectorAll('.game-metrics b')[1].textContent = '999 ms';
      const parts = {bars:'.hud',numbers:'.hud .hp .num',map:'.minimap',battle:'.battle-list',menu:'.game-menu-btn',chat:'.chat-open-btn',bag:'.menu-quick-btn.backpack',...innerWidth !== 480 && {own:'.menu-quick-btn.inventory'},joystick:'.joystick',attack:'.touch-attack',set:'.touch-set',chase:'.combat-buttons .chase',hand:'.combat-buttons .secure',...talk && {talk:'.quick-chat'},...line && {'frame rate':'.game-metrics'}};
      const spells = [...document.querySelectorAll('.touch-hotkeys ul.on li')];
      const boxes = [...Object.entries(parts).map(([name,selector]) => [name,document.querySelector(selector)]),...spells.map((el,i) => ['spell ' + i,el])]
        .map(([name,el]) => ({name,el,box:el?.getBoundingClientRect(),round:/spell|attack|set/.test(name)}));
      const problems = [];
      if (innerHeight > innerWidth) {
        // From top to bottom without a black strip: the world, the chat or its last lines, the controls.
        const world = window.jameraPixi.canvas.getBoundingClientRect(), lines = document.querySelector('.chat-glance-stack'), strip = document.documentElement.classList.contains('phone-strip');
        const controls = innerHeight - bottom - 212, next = talk ? document.querySelector('.quick-chat').getBoundingClientRect().top : strip ? controls - lines.offsetHeight : controls;
        if (world.top !== 0 || Math.abs(world.bottom - next) > 3) problems.push('between the world (' + world.bottom + ') and what follows (' + next + ') is a gap');
        if (window.jameraPixi.stage.scale.x * 32 * 11 < innerWidth - 1) problems.push('the world is too small');
        if (document.querySelector('.battle-list').getBoundingClientRect().bottom > world.bottom) problems.push('the battle list leaves the world');
      }
      for (const {name,el,box} of boxes) {
        if (!box?.width) { problems.push(name + ' is missing'); continue; }
        if (box.left < free.left || box.top < free.top || box.right > innerWidth - free.right || box.bottom > innerHeight - free.bottom) problems.push(name + ' sticks out');
        if (/menu|chat|bag|own|joystick|attack|set|spell/.test(name) && Math.min(box.width,box.height) < 44) problems.push(name + ' is too small');
        if (/menu|chat|bag|own|attack|set|spell/.test(name) && !el.contains(document.elementFromPoint(box.x + box.width/2,box.y + box.height/2))) problems.push(name + ' cannot be reached');
      }
      for (const [i,a] of boxes.entries()) for (const b of boxes.slice(i + 1)) {
        if (!a.box?.width || !b.box?.width || a.name === 'bars' && b.name === 'numbers') continue;
        const over = a.box.left < b.box.right && b.box.left < a.box.right && a.box.top < b.box.bottom && b.box.top < a.box.bottom;
        const apart = a.round && b.round && Math.hypot(a.box.x + a.box.width/2 - b.box.x - b.box.width/2,a.box.y + a.box.height/2 - b.box.y - b.box.height/2) >= (a.box.width + b.box.width)/2;
        if (over && !apart) problems.push(a.name + ' covers ' + b.name);
      }
      const list = document.querySelector('.battle-list .entries'), row = list.querySelector('.entry').getBoundingClientRect().height;
      if (list.clientHeight % row > 1 && list.clientHeight % row < row - 1) problems.push('the list cuts a row');
      if (row < 44) problems.push('a row of the battle list is too low for a finger');
      const rows = Math.round(list.clientHeight / row), rest = document.querySelector('.battle-list button.rest');
      // The last place is the button to see everybody. A small upright phone has only the number of the others there.
      const button = !rest.disabled, places = rows + Number(button);
      if (rows < 1) problems.push('the battle list shows nobody');
      if (party) {
        if (places < 1 || places > 4) problems.push('in a party the battle list has ' + places + ' rows');
        // Only the smallest screens have no room for a creature below both buttons.
        const small = innerWidth > innerHeight ? innerHeight < 340 : talk && innerHeight < 700;
        if (!document.querySelector('.battle-list .leave-party').offsetHeight) problems.push('the button to leave the party is missing');
        if (!small && !document.querySelector('.battle-list .shared-exp').offsetHeight) problems.push('the button for shared experience is missing');
      } else if (innerWidth > innerHeight ? places !== (innerHeight < 380 ? 2 : 3) : places < (talk ? 1 : innerHeight < 700 ? 2 : 3) || places > 4) problems.push('the battle list has ' + places + ' rows');
      // A creature that has just gone keeps its row for a moment, but nobody counts it any more.
      const there = [...list.querySelectorAll('.entry')].map(entry => !entry.classList.contains('gone')), count = some => some.filter(Boolean).length;
      const others = count(there) - count(there.slice(0,rows));
      if (rest.offsetHeight !== (button ? 44 : 14) || rest.textContent !== (button ? others + ' more ›' : '+' + others)) problems.push('the button below ' + rows + ' rows of ' + count(there) + ' says ' + rest.textContent);
      return problems;
    },[kept,talk,party]);
    expect(found,`${width}x${height}, kept free: ${kept}, chat ${talk ? 'open' : 'hidden'}`).toEqual([]);
    }
  }
  // Even with the party buttons there is room to scroll here.
  await page.setViewportSize({width:390,height:844});
  if (await page.locator('.quick-chat').isVisible()) await page.locator('.chat-open-btn').tap();
  await expect.poll(() => page.locator('.battle-list .entries').evaluate(list => list.clientHeight)).toBeGreaterThanOrEqual(44);
  await page.locator('.battle-list .entries').evaluate(list => { list.scrollTop = 60; });
  await expect.poll(() => page.evaluate(() => {
    const list = document.querySelector('.battle-list .entries'), row = list.querySelector('.entry').offsetHeight, there = [...list.querySelectorAll('.entry')].map(entry => !entry.classList.contains('gone')), count = some => some.filter(Boolean).length;
    // One row is above the view now.
    return [list.scrollTop, document.querySelector('.battle-list .rest').textContent === (count(there) - count(there.slice(1,1 + Math.round(list.clientHeight / row)))) + ' more ›'];
  })).toEqual([44,true]);
});

test('one tap or click switches a combat mode without pressing the tile or taking the keys',async({page}) => {
  await play(page);
  const pair = page.locator('body > .combat-buttons');
  const chase = pair.getByRole('button',{name:/^Chase:/}), secure = pair.getByRole('button',{name:/^Secure mode:/});
  await expect(chase).toHaveAttribute('aria-pressed','false');
  await expect(secure).toHaveAttribute('aria-pressed','true');
  await page.waitForFunction(() => window.jameraPixi?.canvas.isConnected);
  await page.evaluate(() => {
    window.tilePresses = [];
    for (const type of ['pointerdown','pointerup','click']) window.jameraPixi.canvas.addEventListener(type,() => window.tilePresses.push(type));
  });
  for (const [width,height,on] of [[844,390,true],[390,844,false]]) {
    await page.setViewportSize({width,height});
    await page.waitForFunction(upright => document.documentElement.classList.contains('phone-upright') === upright,height > width);
    await waitForBounces(page);
    const left = await chase.boundingBox(), right = await secure.boundingBox();
    expect([left.width,left.height,right.width,right.height]).toEqual([44,44,44,44]);
    expect(left.y).toBe(right.y);
    expect(left.x + left.width).toBeLessThan(right.x);
    if (width > height) expect(right.x + right.width).toBeLessThan((await page.locator('.touch-hotkeys').boundingBox()).x);
    else {
      expect(right.x + right.width).toBeGreaterThan(width - 20);
      expect(left.y + left.height).toBeLessThan(await page.evaluate(() => window.jameraPixi.canvas.getBoundingClientRect().bottom));
    }
    await chase.tap();
    await secure.click();
    await expect(chase).toHaveAttribute('aria-pressed',String(on));
    await expect(secure).toHaveAttribute('aria-pressed',String(!on));
    if (on) await expect(page.locator('.status-bar .secure-off')).toHaveClass(/\bon\b/);
    await expect(page.locator('.status-bar .secure-off')).toBeHidden(); // The fist says it.
    expect(await pair.evaluate(el => {
      const box = el.getBoundingClientRect();
      return [...document.querySelectorAll('.status-bar,.chat-glance-stack,.quick-chat,.chat-open-btn,.touch-hotkeys,.touch-set')].filter(other => {
        const r = other.getBoundingClientRect();
        return r.width && r.left < box.right && box.left < r.right && r.top < box.bottom && box.top < r.bottom;
      }).map(other => other.className);
    })).toEqual([]);
    expect(await pair.evaluate(el => el.contains(document.activeElement))).toBe(false);
  }
  expect(await page.evaluate(() => window.tilePresses)).toEqual([]);
});

test('on a phone the fighting style, chasing and secure mode are in Settings, as on the TV',async({page}) => {
  await play(page);
  await openSettings(page);
  await page.getByRole('tab',{name:'Gameplay'}).tap();
  const secure = page.getByRole('switch',{name:'Secure mode',exact:true});
  await expect(secure).toHaveAttribute('aria-checked','true');
  await secure.tap();
  await expect(secure).toHaveAttribute('aria-checked','false');
  await page.getByRole('switch',{name:'Chase opponent',exact:true}).tap();
  // The arrows of a choice: from Balanced to Full defense.
  const style = page.locator('.settings-row').filter({hasText:'Fighting style'});
  await style.locator('button').last().tap();
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('otclient.combatModes')))).toMatchObject({secure:false,chase:true,fightMode:3});
});

test('on the Hotkeys page Close is a small button of its own, and a finger scrolls the rest',async({page}, info) => {
  await play(page);
  await page.locator('.game-menu-btn').tap();
  await page.getByRole('button',{name:'Hotkeys',exact:true}).tap();
  const way = page.locator('.pad-hotkeys > .gp-touch');
  await expect(way).toBeVisible();
  for (const [width,height] of [[844,390],[390,844],[640,360]]) {
    await page.setViewportSize({width,height});
    const button = await way.boundingBox(), panel = await page.locator('.pad-hotkeys').boundingBox(), size = width + 'x' + height;
    expect(button.height,size).toBeLessThan(70);
    expect(button.y,size).toBeGreaterThanOrEqual(panel.y);
    expect(button.y + button.height,size).toBeLessThanOrEqual(panel.y + panel.height);
    await page.screenshot({path:info.outputPath('hotkeys-' + size + '.png')});
  }
  // The last size is a low one: a finger goes up over the page.
  const scrolled = () => page.evaluate(() => Math.max(...['.pad-hotkeys','.pad-hotkeys .pad-page'].map(name => document.querySelector(name)?.scrollTop ?? 0)));
  const {x,y,width,height} = await page.locator('.pad-hotkeys').boundingBox();
  const cdp = await page.context().newCDPSession(page), at = {x:x + width/2,y:y + height*.8};
  await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[at]});
  for (let i = 1; i <= 10; i++) { await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:at.x,y:at.y - height*.05*i}]}); await page.waitForTimeout(16); }
  await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
  await expect.poll(scrolled).toBeGreaterThan(0);
  const after = await way.boundingBox();
  expect(after.y).toBeGreaterThanOrEqual(0);
  await way.tap();
  await expect(page.locator('.pad-hotkeys')).toHaveCount(0);
});

test('the red button attacks one monster with each press, and none by itself',async({page}) => {
  const attacks = [];
  page.on('websocket',socket => socket.on('framesent',({payload}) => { if (Buffer.isBuffer(payload) && payload[2] === 0xa1) attacks.push(payload.readUInt32LE(3)); }));
  // This server lets the first monster die as soon as it is attacked.
  await page.addInitScript(saveHotkeys, {words:['say:Loss|fixture target loss',...Array(23).fill('')]});
  await play(page);
  await page.locator('.touch-hotkeys ul.on li').first().tap();
  const red = page.locator('.touch-attack');
  await red.tap();
  await page.waitForFunction(() => window.jameraWorld.getCreature(0x40000001)?.health === 0);
  await page.waitForTimeout(1500);
  expect(attacks.filter(Boolean)).toEqual([0x40000001]);
  // The other one stands below the edge of the picture. It is next as soon as it is on the screen.
  await red.tap();
  await page.waitForTimeout(500);
  expect(attacks.filter(Boolean)).toEqual([0x40000001]);
  await page.evaluate(() => { const w = window.jameraWorld; w.getCreature(0x40000002).y = w.playerY + 1; w.onChange?.(); });
  await page.waitForTimeout(500);
  await red.tap();
  await expect.poll(() => attacks.filter(Boolean)).toEqual([0x40000001,0x40000002]);
  await expect(red).toHaveAccessibleName('Attack the next monster');
});

test('a finger casts the hotkeys of the character, and turns to the next set',async({page}) => {
  await page.addInitScript(saveHotkeys, {words:['exura','','','','','',...Array(17).fill(''),'utevo lux']});
  await play(page);
  await page.evaluate(() => { window.__said = []; window.jameraChat.manager.subscribe(m => window.__said.push(m.text)); });
  const button = name => page.locator('.touch-hotkeys ul.on').getByRole('button',{name});
  await button(/Light Healing/).tap();
  await expect.poll(() => page.evaluate(() => window.__said)).toContain('exura');
  await expect(button(/Light Healing/)).toHaveAttribute('data-cooling','true');
  await page.getByRole('button',{name:/^Set 1 of 4/}).tap();
  await button(/: Light$/).tap();
  await expect.poll(() => page.evaluate(() => window.__said)).toContain('utevo lux');
  await page.getByRole('button',{name:/^Set 4 of 4/}).tap();
  await page.locator('.game-menu-btn').tap();
  await page.getByRole('button',{name:'Hotkeys',exact:true}).tap();
  const editor = page.locator('.pad-hotkeys');
  await editor.getByRole('button',{name:'Button 2: Empty'}).tap();
  await editor.getByRole('button',{name:'Choose…',exact:true}).tap();
  await expect(page.getByRole('heading',{name:'Button 2',exact:true})).toBeVisible();
  // The six groups in two even rows, and Back beside the title, so that the spells get the room.
  await page.setViewportSize({width:360,height:640});
  const groups = await page.locator('.pad-editor > .gp-tabs button').evaluateAll(all => all.map(one => { const b = one.getBoundingClientRect(); return [Math.round(b.top), one.scrollWidth <= Math.ceil(b.width)]; }));
  expect(new Set(groups.map(([top]) => top)).size).toBe(2);
  expect(groups.every(([,fits]) => fits)).toBe(true);
  const back = await page.locator('.pad-editor > .gp-touch').boundingBox(), title = await page.locator('.pad-editor > .gp-title').boundingBox();
  expect(back.y).toBeLessThan(title.y + title.height);
  expect(back.height).toBeGreaterThanOrEqual(44);
  expect(back.x + back.width).toBeLessThanOrEqual(360);
});

test('a new player sees the last chat lines, and they stay; a tap on a channel opens it, and one on the open channel closes the chat',async({page}, info) => {
  await page.addInitScript(() => localStorage.removeItem('otclient.chat.upright'));
  const chat = page.locator('.quick-chat'), lines = page.locator('.chat-glance-stack');
  for (const [width,height] of [[390,844],[844,390]]) {
    await page.setViewportSize({width,height});
    await play(page);
    await page.evaluate(() => { for (const text of ['one','two','three']) window.jameraChat.manager.handleMessage({senderName:'Eldrin',messageType:'say',text,timestamp:Date.now()}); });
    await expect(chat).toBeHidden();
    await expect(lines).toContainText('three');
    await lines.evaluate(el => el.classList.add('idle')); // As after a while without a new line.
    await expect(lines).toHaveCSS('visibility','visible');
    await expect(lines).toHaveCSS('opacity','1');
    await page.screenshot({path:info.outputPath('new-player-' + width + '.png')});
    await page.locator('.chat-open-btn').tap();
    const tabs = chat.locator('.quick-chat-tabs button'), active = chat.locator('.quick-chat-tabs .active');
    for (const writing of [false,true]) {
      if (writing) await chat.getByRole('textbox',{name:'Chat message'}).tap();
      const names = await tabs.allTextContents(), open = await active.textContent();
      for (const name of [...names.filter(name => name !== open),open]) {
        await tabs.filter({hasText:name}).tap();
        await expect(active).toHaveText(name);
        await expect(chat).toBeVisible();
      }
      if (writing) await expect(chat.getByRole('textbox',{name:'Chat message'})).toBeFocused();
    }
    await active.tap();
    await expect(chat).toBeHidden();
    await expect(chat.locator('input')).not.toBeFocused();
    await page.touchscreen.tap(...await lines.boundingBox().then(box => [box.x + box.width - 4,box.y + 20]));
    await page.waitForTimeout(300);
    await expect(chat).toBeHidden(); // Only the button and the words open it.
  }
});

test('upright the chat has its place below the game: write, hide it with one tap, turn the phone',async({page}) => {
  await page.setViewportSize({width:390,height:844});
  await play(page);
  const chat = page.locator('.quick-chat'), field = chat.getByRole('textbox',{name:'Chat message'}), button = page.locator('.chat-open-btn');
  await expect(chat).toBeVisible();
  const place = await button.boundingBox();
  await field.fill('fixture npc');
  await chat.getByRole('button',{name:'Send message'}).tap();
  await expect(field).toHaveValue('');
  await expect(field).toBeFocused(); // The keyboard of the phone stays open.
  await field.fill('half a sentence');
  await page.setViewportSize({width:844,height:390});
  await expect(chat).toBeVisible();
  await expect(field).toHaveValue('half a sentence');
  await page.setViewportSize({width:390,height:844});
  await expect(field).toHaveValue('half a sentence');
  await button.tap();
  await expect(chat).toBeHidden();
  await waitForBounces(page);
  expect(await button.boundingBox()).toEqual(place);
  // Hidden it counts what is new, and the last lines stay below the world.
  await page.evaluate(() => window.jameraChat.manager.handleMessage({senderName:'Eldrin',messageType:'say',text:'Where are you?',timestamp:Date.now()}));
  await expect(button.locator('.badge')).toHaveText('1');
  await expect(page.locator('.chat-glance-stack')).toContainText('Where are you?');
  // The strip is there for these lines, so they do not fade as they do on the world.
  await page.locator('.chat-glance-stack').evaluate(lines => lines.classList.add('idle'));
  await expect(page.locator('.chat-glance-stack')).toHaveCSS('visibility','visible');
  await expect(page.locator('.chat-glance-stack')).toHaveCSS('opacity','1');
  await button.tap();
  await expect(chat).toContainText('Where are you?');
  await expect(field).toHaveValue('half a sentence');
});

test('sideways the chat takes the corner of the joystick, and one tap on its ✕ gives it back',async({page}, info) => {
  await play(page);
  const chat = page.locator('.quick-chat'), joystick = page.locator('.joystick'), way = chat.getByRole('button',{name:'Close chat'});
  for (const [width,height] of [[844,390],[640,360]]) {
    await page.setViewportSize({width,height});
    await expect(joystick).toBeVisible();
    await page.locator('.chat-open-btn').tap();
    await expect(chat).toBeVisible();
    await expect(joystick).toBeHidden();
    const box = await way.boundingBox();
    expect(Math.min(box.width,box.height)).toBeGreaterThanOrEqual(40);
    await page.screenshot({path:info.outputPath('sideways-' + width + '.png')});
    await way.tap();
    await expect(chat).toBeHidden();
    await expect(joystick).toBeVisible();
  }
  // Turned with the chat open: upright both have a place.
  await page.locator('.chat-open-btn').tap();
  await expect(joystick).toBeHidden();
  await page.setViewportSize({width:390,height:844});
  await expect(chat).toBeVisible();
  await expect(joystick).toBeVisible();
});

test('a tap on a coloured word of an NPC says it, and leaves the chat as it is',async({page}) => {
  await page.setViewportSize({width:390,height:844});
  await play(page);
  const chat = page.locator('.quick-chat'), button = page.locator('.chat-open-btn'), glance = page.locator('.chat-glance-stack');
  await chat.getByRole('textbox',{name:'Chat message'}).fill('fixture npc');
  await chat.getByRole('button',{name:'Send message'}).tap();
  await expect.poll(() => page.evaluate(() => window.jameraChat.manager.talk.near.length)).toBeGreaterThan(0);
  await page.evaluate(() => {
    const manager = window.jameraChat.manager;
    window.__words = [];
    const said = manager.talk.said.bind(manager.talk);
    manager.talk.said = text => { window.__words.push(text); said(text); };
    manager.handleMessage({senderName:'Alice',messageType:'say',text:'Hello. I {trade} runes, and I know a {mission}.',timestamp:Date.now(),fromNpc:true});
  });
  await chat.locator('.quick-chat-tabs').getByRole('button',{name:'NPCs'}).tap();
  await chat.locator('.npc-word',{hasText:'trade'}).tap();
  await button.tap();
  await expect(chat).toBeHidden();
  await glance.locator('.npc-word',{hasText:'mission'}).tap();
  expect(await page.evaluate(() => window.__words)).toEqual(['trade','mission']);
  await expect(chat).toBeHidden();
  // Sideways these lines lie on the world and let a press through, but not on such a word.
  await page.setViewportSize({width:844,height:390});
  await expect(chat).toBeHidden();
  await glance.locator('.npc-word',{hasText:'trade'}).tap();
  expect(await page.evaluate(() => window.__words)).toEqual(['trade','mission','trade']);
});

test('a tap beside the words of the last chat lines opens nothing, a double tap does not zoom, and only what is switched on shines',async({page}, info) => {
  // Without the rule for the whole page: an iPhone ignores it, so the parts have to say it themselves.
  await page.route('**/play.html*',async route => {
    const answer = await route.fetch();
    await route.fulfill({response:answer,body:(await answer.text()).replace(/maximum-scale=1\.0, user-scalable=no, /,'')});
  });
  await page.setViewportSize({width:390,height:844});
  await play(page);
  await page.locator('.chat-open-btn').tap(); // An upright phone starts with the chat open.
  const chat = page.locator('.quick-chat'), lines = page.locator('.chat-glance-stack');
  await expect(chat).toBeHidden();
  await expect(lines).toBeVisible();
  await page.waitForTimeout(400);
  const client = await page.context().newCDPSession(page), box = await lines.boundingBox();
  const twice = (x,y) => client.send('Input.synthesizeTapGesture',{x:Math.round(x),y:Math.round(y),tapCount:2,duration:40,gestureSourceType:'touch'});
  await twice(box.x + box.width - 4,box.y + 20);
  await page.waitForTimeout(500);
  await expect(chat).toBeHidden();
  await page.screenshot({path:info.outputPath('upright.png')});
  await page.locator('.chat-open-btn').tap();
  await expect(chat).toBeVisible();
  const scroller = await chat.locator('.quick-chat-messages').boundingBox();
  await twice(scroller.x + 80,scroller.y + scroller.height / 2);
  await page.waitForTimeout(700);
  expect(await page.evaluate(() => visualViewport.scale)).toBe(1);
  const colour = name => page.locator('body > .combat-buttons ' + name).evaluate(el => getComputedStyle(el).borderTopColor);
  const quiet = await page.locator('.chat-open-btn').evaluate(el => getComputedStyle(el).borderTopColor);
  expect(await colour('.secure')).toBe(quiet);
  if (await page.locator('body > .combat-buttons .chase').getAttribute('aria-pressed') !== 'true') await page.locator('body > .combat-buttons .chase').tap();
  expect(await colour('.chase')).not.toBe(quiet);
});

test('on an iPhone quick taps never zoom, and each of them still counts once',async({page}) => {
  // Only Safari has these events, and with them the guard (src/lib/noZoom.ts).
  await page.addInitScript(() => { window.ongesturestart = null; });
  await page.addInitScript(saveHotkeys, {words:['exura','exori','utevo lux','','','',...Array(18).fill('')]});
  await page.setViewportSize({width:390,height:844});
  const attacks = [];
  page.on('websocket',socket => socket.on('framesent',({payload}) => { if (Buffer.isBuffer(payload) && payload[2] === 0xa1) attacks.push(payload.readUInt32LE(3)); }));
  await play(page);
  // The browser's own answer to a tap (its zoom, and the click) comes only where nobody stopped the touch.
  await page.evaluate(() => {
    window.taps = []; window.presses = [];
    window.addEventListener('touchend',e => window.taps.push(e.defaultPrevented));
    window.addEventListener('click',e => { if (e.target.closest('.touch-hotkeys,.chase')) window.presses.push(e.isTrusted ? 'own' : 'given back'); },true);
  });
  const client = await page.context().newCDPSession(page);
  const middle = async selector => { const box = await page.locator(selector).first().boundingBox(); return {x:box.x + box.width / 2,y:box.y + box.height / 2}; };
  // Each touch says when it was: a slow machine would make single taps of them.
  const taps = async (n,point) => {
    const start = Date.now() / 1000;
    for (let i = 0; i < n; i++) {
      await client.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{...point,id:1}],timestamp:start + i * .15});
      await client.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[],timestamp:start + i * .15 + .05});
    }
  };
  const seen = () => page.evaluate(() => [window.taps.splice(0),window.presses.splice(0)]);

  const stick = await middle('.joystick'), spell = await middle('.touch-hotkeys ul.on li');
  await taps(4,stick);
  expect(await seen()).toEqual([[true,true,true,true],[]]);

  // Right beside the joystick there is nothing to press: the first tap is a tap, the ones after it zoom nothing.
  await page.waitForTimeout(600);
  const beside = {x:stick.x + 75,y:stick.y + 40};
  await taps(3,beside);
  expect((await seen())[0]).toEqual([false,true,true]);

  await page.waitForTimeout(600);
  // The round buttons answer the finger themselves and leave the browser nothing to do.
  await taps(3,spell);
  expect(await seen()).toEqual([[true,true,true],[]]);
  await page.waitForTimeout(600);
  await taps(3,await middle('.touch-attack'));
  expect(await seen()).toEqual([[true,true,true],[]]);
  await expect.poll(() => attacks.filter(Boolean).length,{message:String(attacks)}).toBe(3);
  await page.waitForTimeout(600);
  // A button that stays under the finger: the bag's is covered by the page it opens.
  await taps(3,await middle('body > .combat-buttons .chase'));
  expect(await seen()).toEqual([[false,true,true],['own','given back','given back']]);

  expect(await page.evaluate(() => visualViewport.scale)).toBe(1);
});
