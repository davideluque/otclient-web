import {differentPixels} from './lib/pictures.mjs';
import {waitForBounces} from './lib/pressBounce.mjs';
import {expect, test} from '@playwright/test';
import {fakeController, press, saveHotkeys} from './controller-flow.mjs';
import {mockAssets} from './mock-assets.mjs';

test.use({hasTouch:true, isMobile:true});

const clockwise = ['triangle','r2','circle','cross','square','r1'];
// The smallest phones with the button for the next set, which needs the most room, and the others in turns.
const sizes = process.env.ALL_SIZES ? [[320,568],[360,640],[430,932],[568,320],[667,375],[932,430]].flatMap(size => [[...size,1],[...size,2]])
  : [[320,568,2],[360,640,1],[568,320,2],[932,430,1]];
const gap = (a,b,radius = 'rim') => Math.hypot(a.x-b.x,a.y-b.y) - a[radius] - b[radius];
const clearance = (a,b) => Math.hypot(Math.max(b.left-a.x,0,a.x-b.right),Math.max(b.top-a.y,0,a.y-b.bottom)) - a.rim;
const middle = (a,b) => ({x:(a.x+b.x)/2,y:(a.y+b.y)/2});

async function layout(page, sets, {left=0,right=0,top=0,bottom=0} = {}) {
  await waitForBounces(page);
  await expect(page.locator('.touch-hotkeys ul.on')).toHaveCSS('transform','none');
  // After turning the phone the pencil hides with the next update.
  await page.waitForFunction(() => !document.documentElement.matches('.phone-chat') || document.querySelector('.touch-pencil').hidden);
  const {buttons,others,width,height} = await page.evaluate(() => {
    const buttons = {}, others = [];
    const box = el => {
      const {left,right,top,bottom,width,height} = el.getBoundingClientRect();
      return {left,right,top,bottom,width,height,x:left+width/2,y:top+height/2,r:width/2};
    };
    for (const el of document.querySelectorAll('.touch-hotkeys ul.on li,.touch-hotkeys > button:not([hidden])')) {
      const b = box(el);
      buttons[el.dataset.key || el.classList[0]] = {...b, reachable:el.contains(document.elementFromPoint(b.x,b.y)),
        rim:box(el.querySelector('.pad-ring') || el).r};
    }
    for (const el of document.querySelectorAll('.joystick,.game-menu-btn,.menu-quick-btn,.chat-open-btn,body > .combat-buttons button,.quick-chat,.chat-glance-stack,.minimap')) {
      const b = box(el);
      if (b.width && b.height && getComputedStyle(el).visibility === 'visible') others.push({...b,rim:b.r,name:el.classList[0]});
    }
    return {buttons,others,width:innerWidth,height:innerHeight};
  });
  const attack = buttons['touch-attack'], turn = buttons['touch-set'];
  // The pencil goes away while the chat or a window is open.
  expect(Object.keys(buttons).filter(name => name !== 'touch-pencil').sort()).toEqual([...clockwise,'touch-attack',...(sets === 2 ? ['touch-set'] : [])].sort());
  const controls = others.map(b => b.name);
  expect(controls).toEqual(expect.arrayContaining(['joystick','game-menu-btn','menu-quick-btn','chat-open-btn','chase','secure','minimap']));
  expect(controls.some(name => name === 'quick-chat' || name === 'chat-glance-stack')).toBe(true);
  for (const b of others) if (b.name !== 'chat-glance-stack' && b.name !== 'quick-chat') {
    expect(Math.min(b.width,b.height),b.name).toBeGreaterThanOrEqual(44);
  }
  for (const [name,b] of Object.entries(buttons)) {
    expect(b.reachable,name).toBe(true);
    expect(b.width,name).toBeGreaterThanOrEqual(44);
    expect(b.height,name).toBe(b.width);
    if (b !== turn && b !== attack && name !== 'touch-pencil') expect(attack.width / b.width,name).toBeCloseTo(104 / 88,1);
    expect(Math.min(b.x-left,b.y-top,width-right-b.x,height-bottom-b.y)-b.rim,name).toBeGreaterThanOrEqual(7);
    for (const other of others) {
      const distance = other.name === 'joystick' ? gap(b,other) : clearance(b,other);
      expect(distance,name + ' to ' + other.name).toBeGreaterThanOrEqual(7);
    }
    for (const [key,other] of Object.entries(buttons)) if (b !== other) {
      expect(gap(b,other),name + ' to ' + key).toBeGreaterThanOrEqual(7);
    }
  }
  const neighbours = [], around = [];
  clockwise.forEach((name,i) => {
    const b = buttons[name], next = buttons[clockwise[(i+1)%6]];
    const angle = Math.atan2(b.x-attack.x,attack.y-b.y);
    expect(Math.cos(angle-i*Math.PI/3),name).toBeCloseTo(1,4);
    around.push([attack,b]);
    neighbours.push([b,next]);
  });
  const beside = turn ? [[turn,buttons.square],[turn,width < 380 ? buttons.cross : buttons.r1]] : [];
  for (const radius of ['r','rim']) {
    for (const pairs of [neighbours,around,...(turn ? [beside] : [])]) {
      const gaps = pairs.map(([a,b]) => gap(a,b,radius));
      expect(Math.max(...gaps)-Math.min(...gaps),String(gaps)).toBeLessThanOrEqual(3);
    }
  }
  return buttons;
}

async function play(page, sets) {
  const words = ['exura','action:stop','exori','utevo lux','say:Door|fixture world use','action:controls'];
  if (sets === 2) words.push('utani hur','exura gran','utamo vita','exana pox','exura vita','utevo gran lux');
  while (words.length < 24) words.push('');
  await page.addInitScript(fakeController);
  await page.addInitScript(saveHotkeys,{words,repeat:words.map(word => word === 'exura')});
  await page.addInitScript(() => { window.testPad.connected = false; });
  for (const [file,body] of Object.entries(mockAssets)) await page.route('**/assets/760/' + file,r => r.fulfill({body}));
  await page.goto('/play.html?tv=0&autologin=0&telemetry=0&proxy=ws://127.0.0.1:18090');
  await page.getByLabel('Account number',{exact:true}).fill('1');
  await page.getByLabel('Password',{exact:true}).fill('mock');
  await page.getByRole('button',{name:'Log in'}).tap();
  await page.getByRole('button',{name:/Trinity/}).tap();
  await page.waitForFunction(() => window.jameraWorld && window.jameraWorld.getCreature(0x40000002)
    && window.jameraPixi && window.jameraPixi.stage.children.length && !document.querySelector('.login-backdrop'));
  await page.evaluate(() => {
    const w = window.jameraWorld;
    window.jameraChat.manager.handleMessage({senderName:'Eldrin',messageType:'say',text:'Ready?',timestamp:Date.now()});
    // Keep both monsters in view even with the chat open.
    for (const [id,dx] of [[0x40000001,-1],[0x40000002,-2]]) Object.assign(w.getCreature(id),{x:w.playerX+dx,y:w.playerY});
    w.creatureRevision++;
    if (w.onChange) w.onChange();
    window.mockExuraTimes = [];
    window.actions = [];
    const client = window.jameraClient, send = client.send.bind(client);
    client.send = (packet,player = true) => {
      if (player) window.actions.push('sent 0x' + new Uint8Array(packet.toArrayBuffer())[0].toString(16));
      return send(packet,player);
    };
    for (const type of ['pointerdown','pointerup','click']) window.jameraPixi.canvas.addEventListener(type,() => window.actions.push(type));
  });
  await expect(page.locator('.touch-attack')).toBeVisible();
  await expect(page.locator('.touch-set')).toBeVisible({visible:sets === 2});
}

// Send separate releases even on browsers whose touch API can only lift every finger at once.
function finger(el, pointerId, point) {
  const send = (type, at = point) => el.dispatchEvent(type, {
    bubbles:true, cancelable:true, pointerType:'touch', pointerId:1000+pointerId, isPrimary:pointerId === 1,
    clientX:at.x, clientY:at.y,
  });
  return {down:() => send('pointerdown'), up:at => send('pointerup',at), move:at => send('pointermove',at)};
}

async function bodyWithChat(page) {
  await page.evaluate(() => {
    const client = window.jameraClient, {chat,actions} = client.getProtocol();
    client.send(chat.buildSay('fixture loot'));
    client.send(actions.buildUseItem({x:100,y:100,z:7},118,2,0));
  });
  const row = page.locator('.body-row');
  await expect(row.locator('.cell')).toHaveCount(3);
  await page.locator('.chat-open-btn').tap();
  const chat = page.locator('.quick-chat.landscape.open');
  await expect(chat).toBeVisible();
  const box = await row.boundingBox(), talk = await chat.boundingBox();
  expect(box.x - talk.x - talk.width).toBeGreaterThanOrEqual(7);
  const cell = row.locator('.cell').first(), close = row.locator('.close');
  await expect(cell).toBeInViewport({ratio:1});
  await expect(close).toBeInViewport({ratio:1});
  expect((await cell.boundingBox()).width).toBe(46);
  await close.tap();
  await expect(row).toBeHidden();
  await page.locator('.quick-chat-close').tap();
  await expect(page.locator('.joystick')).toBeVisible();
}

async function controller(page, shot) {
  await page.evaluate(() => {
    const pad = window.testPad;
    pad.connected = true;
    Object.assign(pad.buttons[4],{pressed:true,value:1});
    window.dispatchEvent(Object.assign(new Event('gamepadconnected'),{gamepad:pad}));
  });
  await expect(page.locator('.touch-hotkeys')).toBeHidden();
  const hud = page.locator('.controller-hud');
  await expect(hud).toBeVisible();
  await press(page,4,false);
  await expect(hud).toHaveAttribute('data-layer','0');
  await shot('controller');
  // A short conversation has the minimum width. Measure the same panels at every size.
  const places = await page.evaluate(() => {
    const measure = className => {
      const el = document.body.appendChild(document.createElement('section'));
      el.className = className;
      el.textContent = className.includes('gp-popup') ? 'Hello '.repeat(30) : 'Hello';
      const {left,width,bottom} = el.getBoundingClientRect();
      el.remove();
      return [left,width,innerHeight-bottom].map(n => Math.round(n*10)/10);
    };
    const boxes = [measure('loot-row'),measure('gp-panel npc-talk')];
    if (innerWidth > innerHeight) boxes.push(measure('gp-panel gp-popup'),document.querySelector('.chat-glance-stack').offsetWidth);
    return boxes;
  });
  expect(places).toEqual({
    320:[[8,304,14],[12.8,294.4,12]],
    360:[[8,344,14],[14.4,331.2,12]],
    430:[[8,414,14],[35,360,12]],
    568:[[8,552,14],[104,360,12],[160,230.4,130],200],
    667:[[8,651,14],[153.5,360,12],[160,285.1,130],299],
    932:[[8,916,14],[286,360,12],[247.2,440,130],340],
  }[page.viewportSize().width]);
  await page.evaluate(() => { window.testPad.axes[2] = 1; });
  await expect(hud.locator('.controller-r3 .action').first()).toHaveText('R3 · Open');
  await page.evaluate(() => { window.testPad.axes[2] = 0; });
  for (const held of [false,true]) {
    if (held) await press(page,4);
    await expect(hud).toHaveAttribute('data-layer',held ? '1' : '0');
    await expect(hud.locator('ul.on')).toHaveCSS('transform','none');
    await expect(hud.locator('ul.on li:visible')).toHaveCount(6);
    await expect(hud.locator('.controller-r3')).toBeVisible();
    await expect(page.locator('.touch-hotkeys')).toBeHidden();
    await shot(held ? 'controller-second-set' : 'controller-hint');
    const covered = await hud.evaluate(el => {
      const buttons = [...el.querySelectorAll('ul.on li')].map(b => b.getBoundingClientRect());
      const words = document.querySelectorAll('.controller-corner > *,.controller-hud-notes > *,.controller-hud-set,.controller-hud strong,.gp-popup,.game-message-overlay .message');
      return [...words].filter(word => {
        const r = word.getBoundingClientRect(), style = getComputedStyle(word);
        return r.width && r.height && style.visibility === 'visible' && style.opacity !== '0' &&
          buttons.some(b => r.left < b.right && r.right > b.left && r.top < b.bottom && r.bottom > b.top);
      }).map(word => word.textContent);
    });
    expect(covered).toEqual([]);
  }
  await press(page,4,false);
  await shot('controller-released');
  await page.touchscreen.tap(5,5);
  await expect(page.locator('.touch-hotkeys')).toBeVisible();
  await expect(hud).toBeHidden();
}

for (const [width,height,sets] of sizes) {
  test('attack in the middle at ' + width + 'x' + height + ' with ' + sets + ' set(s)', async ({page,browserName},info) => {
    test.setTimeout(180_000);
    let step = 0;
    const shot = name => page.screenshot({path:info.outputPath(String(++step).padStart(2,'0') + '-' + name + '.png')});
    const key = name => page.locator('.touch-hotkeys ul.on [data-key=' + name + ']');
    const attack = page.locator('.touch-attack'), turn = page.locator('.touch-set');
    await page.setViewportSize({width,height});
    await play(page,sets);
    await shot('ready');
    const first = await layout(page,sets);
    await expect(page.locator('.touch-hotkeys ul.on [data-empty=false]')).toHaveCount(6);
    if (sets === 2) {
      await turn.tap();
      await expect(key('cross')).toHaveAttribute('data-words','utani hur');
      await expect(page.locator('.touch-hotkeys ul.on [data-empty=false]')).toHaveCount(6);
      await shot('second-set');
      expect(await layout(page,sets)).toEqual(first);
      await turn.tap();
      await expect(key('cross')).toHaveAttribute('data-words','exura');
      await shot('first-set');
      expect(await layout(page,sets)).toEqual(first);
    }

    const state = () => page.evaluate(() => {
      const w = window.jameraWorld;
      return [window.actions.join(),w.selfSteps,w.playerX,w.playerY,w.playerZ,window.mockExuraTimes.length];
    });
    const still = await state();
    for (const name of ['square','touch-attack']) {
      const {x,y} = middle(first.cross,first[name]);
      await page.touchscreen.tap(x,y);
      await shot('gap-to-' + name);
      expect(await state()).toEqual(still);
      await expect(page.locator('.pad-editor')).toHaveCount(0);
    }

    const targets = () => page.evaluate(() => window.mockReplies.messages.filter(m => /^Target [1-9]/.test(m)));
    const shadow = () => attack.evaluate(el => getComputedStyle(el).boxShadow);
    const rest = await shadow();
    await expect(attack).toHaveAttribute('data-fighting','false');
    const chosen = [];
    const red = first['touch-attack'], off = middle(first.cross,red);
    const heal = key('cross');
    async function attacked(id = chosen.length % 2 ? 0x40000002 : 0x40000001) {
      chosen.push('Target ' + id);
      await expect.poll(targets).toEqual(chosen);
      await expect(attack).toHaveAttribute('data-fighting','true');
      expect(await shadow()).not.toBe(rest);
    }
    await page.keyboard.press('Tab'); // A finger leaves buttons unfocused.
    await attack.press('Enter');
    await attacked();
    await shot('keyboard-after-gap');
    await attack.tap();
    await attacked();
    await shot('next-monster');

    const stick = page.locator('.joystick'), knob = stick.locator('div');
    const base = await stick.boundingBox();
    const walk = finger(stick,1,{x:base.x+base.width/2+12,y:base.y+base.height/2});
    const second = finger(attack,2,red);
    await walk.down();
    const held = await knob.boundingBox();
    await second.down();
    expect(await targets()).toEqual(chosen);
    await second.up();
    await attacked();
    expect(await knob.boundingBox()).toEqual(held);
    await walk.up();
    expect((await knob.boundingBox()).x).toBeLessThan(held.x);

    // Model a gap retargeted to Attack, even if the finger ends up over the button.
    for (const gapFirst of [true,false]) for (const liftGapFirst of [true,false]) {
      const miss = finger(attack,gapFirst ? 1 : 2,off), hit = finger(attack,gapFirst ? 2 : 1,red);
      for (const f of gapFirst ? [miss,hit] : [hit,miss]) await f.down();
      for (const f of liftGapFirst ? [miss,hit] : [hit,miss]) {
        await f.up(red);
        if (f === hit) await attacked();
        else expect(await targets()).toEqual(chosen);
      }
    }

    const cdp = browserName === 'chromium' && await page.context().newCDPSession(page);
    const touch = (type,...points) => cdp.send('Input.dispatchTouchEvent',{type,touchPoints:points.map(({x,y},id) => ({x,y,id}))});
    const gesture = (el,point) => cdp ? {
      down:() => touch('touchStart',point), move:to => touch('touchMove',to), up:() => touch('touchEnd'),
    } : finger(el,1,point);
    async function slide(el, from) {
      const f = gesture(el,from);
      await f.down();
      await f.move(off);
      await f.up(off);
      await el.evaluate(el => el.dispatchEvent(new PointerEvent('click',{bubbles:true,detail:1,pointerType:'touch'})));
    }
    if (cdp) {
      await touch('touchStart',off,red);
      await touch('touchEnd');
      await attacked();
    }
    const before = await state();
    // A lift outside can arrive without a last move.
    await second.down();
    await second.up(off);
    await slide(key('circle'),first.circle);
    await slide(attack,red);
    if (sets === 2) await slide(turn,first['touch-set']);
    expect(await state()).toEqual(before);
    await expect(heal).toHaveAttribute('data-words','exura');
    await expect(attack).toHaveAttribute('data-fighting','true');
    await key('circle').tap();
    await expect(attack).toHaveAttribute('data-fighting','false');
    expect(await targets()).toEqual(chosen);
    expect(await shadow()).toBe(rest);
    await shot('fight-over');

    const spell = gesture(heal,first.cross);
    const casts = () => page.evaluate(() => window.mockExuraTimes.length);
    await spell.down();
    await expect(heal).toHaveAttribute('data-pressed','true');
    await second.down();
    await second.up();
    await attacked(0x40000001); // After Stop, the nearest is first again.
    await expect(heal).toHaveAttribute('data-pressed','true');
    const during = await casts();
    expect(during).toBeGreaterThan(0);
    await expect(page.locator('.touch-hotkeys [data-pressed=true]')).toHaveCount(1);
    await expect(heal).toHaveAttribute('data-cooling','true');
    await shot('held');
    await expect.poll(casts).toBeGreaterThan(during);
    await shot('repeat');
    await spell.move(off);
    await expect(heal).toHaveAttribute('data-pressed','false');
    const stopped = await casts();
    await shot('off');
    await expect(heal).toHaveAttribute('data-cooling','false');
    await page.waitForTimeout(1200);
    expect(await casts()).toBe(stopped);
    await shot('no-repeat');
    await spell.up(off);
    await shot('lifted');
    await key('circle').tap();
    await expect(attack).toHaveAttribute('data-fighting','false');

    for (const [w,h] of [[height,width],[width,height]]) {
      await page.setViewportSize({width:w,height:h});
      await page.waitForFunction(up => document.documentElement.classList.contains('phone-upright') === up,h>w);
      await shot('turned-' + w);
      const after = await layout(page,sets);
      if (w === width) expect(after).toEqual(first);
    }
    await key('r1').tap();
    await page.waitForFunction(() => window.jameraWorld.getTile(101,100,7).items.some(item => item.id === 108));
    await shot('door');
    if (width === 568 && sets === 2) await bodyWithChat(page);
    await controller(page,shot);
    await shot('touch-again');
    expect(await layout(page,sets)).toEqual(first);

    await key('r2').tap();
    const editor = page.locator('.pad-editor');
    await expect(editor).toBeVisible();
    await shot('hotkeys');
    await editor.getByRole('button',{name:'Clear',exact:true}).tap();
    await shot('cleared');
    await editor.getByRole('button',{name:'Close',exact:true}).tap();
    await expect(heal).toHaveAttribute('data-empty','true');
    await waitForBounces(page);
    const picture = () => heal.screenshot({style:'body > canvas { visibility:hidden !important }'});
    const empty = await picture();
    await shot('empty');
    await slide(heal,first.cross);
    await shot('empty-off');
    await expect(editor).toBeHidden();
    const hint = page.locator('.gp-popup',{hasText:'Nothing on this hotkey yet. Menu, then Hotkeys.'});
    await expect(hint).toBeHidden();
    await spell.down();
    await page.waitForTimeout(650);
    await shot('empty-held');
    await expect(editor).toBeHidden();
    await spell.up();
    await expect(hint).toBeVisible();
    const note = await hint.boundingBox();
    const edge = {left:note.x,top:note.y,right:note.x+note.width,bottom:note.y+note.height};
    for (const [name,button] of Object.entries(first)) expect(clearance(button,edge),name).toBeGreaterThan(0);
    const covered = await hint.evaluate(el => {
      const box = el.getBoundingClientRect();
      return [...document.querySelectorAll('.hud,.status-bar,.battle-list,.joystick,.combat-buttons button,.game-menu-btn')].filter(other => {
        const r = other.getBoundingClientRect();
        return r.width && r.height && getComputedStyle(other).visibility === 'visible'
          && r.left < box.right && r.right > box.left && r.top < box.bottom && r.bottom > box.top;
      }).map(other => other.className);
    });
    expect(covered).toEqual([]);
    await expect(hint).toHaveCSS('pointer-events','none');
    await shot('empty-hint');
    await expect(hint).toBeHidden();
    await shot('hint-gone');
    await heal.tap();
    await waitForBounces(page);
    await expect(hint).toBeHidden();
    await expect(editor).toBeHidden();
    expect(await differentPixels(page,empty,await picture())).toBeLessThan(20);
    await shot('empty-again');
    for (const round of [1,2]) {
      await page.locator('.game-menu-btn').tap();
      await shot('menu-' + round);
      await page.getByRole('button',{name:'Hotkeys',exact:true}).tap();
      await shot('hotkeys-' + round);
      await editor.getByRole('button',{name:'Button 1: Empty'}).tap();
      await expect(editor.getByRole('heading',{name:'Button 1',exact:true})).toBeVisible();
      await shot('choice-' + round);
      await editor.getByRole('button',{name:'Back',exact:true}).tap();
      await shot('back');
      await editor.getByRole('button',{name:'Close',exact:true}).tap();
      await expect(editor).toBeHidden();
      expect(await differentPixels(page,empty,await picture())).toBeLessThan(20);
      await shot('closed');
    }
  });
}

test('two sets clear the safe areas and the minimap, also after the inventory', async ({page}) => {
  test.setTimeout(90_000);
  await page.setViewportSize({width:812,height:375});
  await play(page,2);
  for (const [width,height,insets] of [
    [812,375,{left:44,right:44,top:0,bottom:21}],
    [568,320,{left:0,right:0,top:0,bottom:21}],
    [346,748,{left:0,right:0,top:44,bottom:34}],
  ]) {
    await page.setViewportSize({width,height});
    await page.evaluate(async free => {
      for (const side in free) document.documentElement.style.setProperty('--game-inset-' + side,free[side] + 'px','important');
      window.dispatchEvent(new Event('resize'));
      for (let i=0;i<4;i++) await new Promise(requestAnimationFrame);
    },insets);
    const buttons = await layout(page,2,insets);
    await page.keyboard.press('i');
    // The page has the whole width between the bars and the lower edge, and gives the ring back as it was.
    const inventory = page.locator('.inventory-page');
    const cross = inventory.getByRole('button',{name:'Close inventory',exact:true});
    await expect(cross).toBeInViewport({ratio:1});
    await cross.click();
    await expect(inventory).toHaveCount(0);
    const after = await layout(page,2,insets);
    // After a key or a mouse the pencil waits for the next finger.
    delete buttons['touch-pencil'];
    delete after['touch-pencil'];
    expect(after).toEqual(buttons);
  }
});
