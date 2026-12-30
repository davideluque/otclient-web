/* global window, document, localStorage, getComputedStyle */
import {expect, test} from '@playwright/test';
import {saveHotkeys} from './controller-flow.mjs';
import {carriedAssets} from './mock-assets.mjs';
import {waitForBounces} from './lib/pressBounce.mjs';

test.use({hasTouch:true, isMobile:true, viewport:{width:320,height:568}});

async function play(page) {
  const words = ['exura','exori','item:self:107','utevo lux','','exori flam',
    'exura gran','action:next','utamo vita','exana pox','exura vita','utevo gran lux',...Array(12).fill('')];
  await page.addInitScript(saveHotkeys,{words,repeat:words.map(word => word === 'exura')});
  await page.addInitScript(() => {
    localStorage.removeItem('otclient.chat.upright');
    localStorage.setItem('otclient.settings.device.showMetrics','true');
  });
  for (const [file,body] of Object.entries(carriedAssets)) await page.route('**/assets/760/'+file,r => r.fulfill({body}));
  await page.goto('/play.html?tv=0&autologin=0&telemetry=0');
  await page.getByLabel('Account number',{exact:true}).fill('1');
  await page.getByLabel('Password',{exact:true}).fill('mock');
  await page.getByRole('button',{name:'Log in'}).tap();
  await page.locator('.characters button').first().tap();
  await page.waitForFunction(() => window.jameraWorld?.getCreature(0x40000002) && window.jameraPixi?.stage.children.length && !document.querySelector('.login-backdrop'));
  await page.evaluate(() => {
    const client = window.jameraClient, send = client.send.bind(client);
    window.sent = [];
    window.tilePresses = [];
    for (const type of ['pointerdown','pointerup','click'])
      window.jameraPixi.canvas.addEventListener(type,() => window.tilePresses.push(type));
    client.send = (packet,player = true) => {
      if (player) window.sent.push(new Uint8Array(packet.toArrayBuffer())[0]);
      return send(packet,player);
    };
    for (const text of ['Ready?', 'I will wait for you north of the bridge, bring some potions and a rope, and do not forget the shovel this time!'])
      window.jameraChat.manager.handleMessage({senderName:'Player',messageType:'say',text,timestamp:Date.now()});
  });
}

// The entire square must be clear, including the corners nearest a round hotkey.
async function layout(page, editing) {
  await waitForBounces(page);
  await expect(page.locator('.touch-hotkeys ul.on')).toHaveCSS('transform','none');
  const pencil = page.locator('.touch-pencil');
  const {width,height} = page.viewportSize(), upright = height > width;
  const p = await pencil.boundingBox();
  expect([p.width,p.height]).toEqual([44,44]);
  const boxes = await page.evaluate(() => {
    const boxes = {};
    for (const el of document.querySelectorAll('.touch-hotkeys ul.on li,.touch-set,.touch-attack,.game-menu-btn,.menu-quick-btn,.joystick,.chat-open-btn,.chat-glance-stack,body > .combat-buttons > button,.minimap,.game-metrics,.battle-list,.hud')) {
      const r = el.getBoundingClientRect();
      if (r.width && r.height && getComputedStyle(el).visibility === 'visible')
        boxes[el.dataset.key || el.classList[0]] = {x:r.x,y:r.y,width:r.width,height:r.height,round:el.matches('li,.joystick,.touch-set,.touch-attack')};
    }
    return boxes;
  });
  expect(Object.keys(boxes)).toEqual(expect.arrayContaining(['cross','square','circle','triangle','r1','r2','touch-set','touch-attack',
    'chase','secure','chat-glance-stack','game-metrics','minimap','joystick']));
  // Round and framed like Set, and part of the ring: as near to it as Set is.
  const frame = el => el.evaluate(e => { const s = getComputedStyle(e); return [s.borderRadius,s.borderWidth,s.width,s.height]; });
  expect(await frame(pencil)).toEqual(await frame(page.locator('.touch-set')));
  const apart = (a,b) => Math.hypot(a.x+a.width/2-b.x-b.width/2,a.y+a.height/2-b.y-b.height/2)-a.width/2-b.width/2;
  const near = upright ? ['triangle','r2'] : ['touch-set','square'];
  for (const name of near) {
    expect(apart(p,boxes[name]),width+' pencil to '+name).toBeGreaterThanOrEqual(6);
    expect(apart(p,boxes[name]),width+' pencil to '+name).toBeLessThanOrEqual(15);
  }
  // The words of the chat end before it.
  const words = await page.evaluate(() => [...document.querySelectorAll('.chat-glance-msg')].filter(e => e.offsetHeight).map(e => { const range = document.createRange(); range.selectNodeContents(e); const r = range.getBoundingClientRect(), own = e.getBoundingClientRect(), all = e.closest('.chat-glance-stack').getBoundingClientRect(); return {x:r.x,y:r.y,width:Math.min(r.right,all.right)-r.x,height:Math.min(r.height,own.bottom-r.y)}; }).filter(r => r.width > 0));
  expect(words.length).toBeGreaterThan(0);
  const gap = (a,b) => {
    const radius = b.round ? b.width/2 : 0;
    const axis = (pos,len) => Math.max(0,b[pos]+radius-a[pos]-a[len],a[pos]-b[pos]-b[len]+radius);
    return Math.hypot(axis('x','width'),axis('y','height'))-radius;
  };
  const hint = editing && await page.getByText('Tap a hotkey to change it',{exact:true}).boundingBox();
  if (editing) expect(hint.x).toBeGreaterThanOrEqual(8);
  delete boxes['chat-glance-stack']; // Its words count, not its dark ground.
  for (const [name,box] of [...Object.entries(boxes),...words.map((w,i) => ['words '+i,w])]) {
    if (!near.includes(name)) expect.soft(gap(p,box),width+' pencil to '+name).toBeGreaterThanOrEqual(6);
    if (editing && !name.startsWith('words')) expect.soft(gap(hint,box),width+' hint to '+name).toBeGreaterThanOrEqual(6);
  }
  await page.screenshot({path:'test-results/final/'+width+'x'+height+'-'+(editing?'editing':'rest')+'.png'});
  return boxes;
}

test('phone pencil edits the displayed set without sending game actions',async ({page,browserName}) => {
  test.setTimeout(240_000);
  await play(page);
  const pencil = page.locator('.touch-pencil'), attack = page.locator('.touch-attack'), turn = page.locator('.touch-set');
  const editing = on => expect(pencil).toHaveAttribute('aria-pressed',String(on));
  const key = name => page.locator('.touch-hotkeys ul.on [data-key='+name+']');
  const sent = () => page.evaluate(() => window.sent);
  async function pick(name,title) {
    await key(name).tap();
    const editor = page.locator('.pad-editor');
    await expect(editor.getByRole('heading',{name:title,exact:true})).toBeVisible();
    await editor.getByRole('button',{name:'Back',exact:true}).tap();
    await editor.getByRole('button',{name:'Close',exact:true}).tap();
    await expect(editor).toBeHidden();
  }
  for (const [width,height] of [[320,568],[568,320],[430,932],[932,430],[390,844],[844,390]]) {
    await page.setViewportSize({width,height});
    await page.waitForFunction(up => document.documentElement.classList.contains('phone-upright') === up,height>width);
    await expect(pencil).toBeVisible();
    await editing(false);
    await expect(page.locator('.chat-glance-stack')).toBeVisible();
    // Walk and hand follow the chat lines a moment after the turn.
    let before, last;
    await expect.poll(async () => { last = before; before = await layout(page,false); return JSON.stringify(last) === JSON.stringify(before); },{intervals:[400]}).toBe(true);
    await pencil.tap();
    await editing(true);
    expect(await layout(page,true)).toEqual(before);
    if (width !== 390 && width !== 844) continue; // Turning must end editing.
    await expect(attack).toBeDisabled();
    const red = before['touch-attack'];
    await page.touchscreen.tap(red.x+red.width/2,red.y+red.height/2);
    await pick('cross','Button 1');
    await editing(true);
    await pick('square','Button 2');
    await pick('r1','Button 5');
    await turn.tap();
    await pick('circle','Button 4 · set 2');
    await turn.tap();
    await editing(true);
    await page.touchscreen.tap(width/3,height/3);
    await editing(false);
    await key('r1').tap();
    if (width === 390) await expect(page.getByText('Nothing on this hotkey yet')).toBeVisible(); // Once in ten seconds.
    await editing(false);
    await pencil.tap({position:{x:22,y:3}});
    await editing(true);
    await pencil.tap();
    await editing(false);
    expect(await sent()).toEqual([]);
    await pencil.tap();
    await page.locator('.game-menu-btn').tap();
    await expect(page.locator('.game-menu-pane.open')).toBeVisible();
    await editing(false);
    await page.keyboard.press('Escape');
    await expect(page.locator('.game-menu-pane.open')).toBeHidden();
    await pencil.tap();
    await page.keyboard.press('m');
    await expect(page.locator('.map-screen')).toBeVisible();
    await editing(false);
    await page.getByRole('button',{name:'Close map'}).tap();
    await pencil.tap();
    await editing(true);
  }
  await pencil.tap();
  await editing(false);
  expect(await sent()).toEqual([]);
  expect(await page.evaluate(() => window.tilePresses)).toEqual([]);
  if (browserName === 'chromium') {
    const cdp = await page.context().newCDPSession(page);
    const touch = (type,...points) => cdp.send('Input.dispatchTouchEvent',{type,touchPoints:points.map((p,id) => ({...p,id}))});
    const center = async el => {
      await waitForBounces(page);
      const b = await el.boundingBox();
      return {x:b.x+b.width/2,y:b.y+b.height/2};
    };
    const p = await center(pencil);
    for (const control of [attack,page.locator('.joystick'),key('cross')]) {
      const start = await center(control);
      await touch('touchStart',start,p);
      await touch('touchEnd');
      await editing(false);
      await touch('touchStart',start);
      await touch('touchMove',p);
      await touch('touchEnd');
      await editing(false);
    }
    await touch('touchStart',p);
    await touch('touchMove',{x:p.x-12,y:p.y});
    await touch('touchMove',p);
    await touch('touchEnd');
    await editing(false);
    expect(await sent()).toContain(0x96);
  }
});
