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
    for (const text of ['Ready?', 'Let’s go!'])
      window.jameraChat.manager.handleMessage({senderName:'Player',messageType:'say',text,timestamp:Date.now()});
  });
}

// The entire square must be clear, including the corners nearest a round hotkey.
async function layout(page, editing) {
  await waitForBounces(page);
  await expect(page.locator('.touch-hotkeys ul.on')).toHaveCSS('transform','none');
  const pencil = page.locator('.touch-pencil');
  const {width,height} = page.viewportSize(), upright = height > width;
  // The row moves up as soon as the last chat lines have their height.
  if (upright) await expect.poll(() => page.evaluate(() => document.querySelector('.chat-glance-stack').getBoundingClientRect().top
    - document.querySelector('body > .combat-buttons').getBoundingClientRect().bottom)).toBeGreaterThanOrEqual(6);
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
  // Beside Chase on an upright phone, on top of Secure mode on its side: the room for the chat stays as it was.
  const {chase,secure} = boxes;
  expect([p.x,p.y]).toEqual(upright ? [chase.x-50,chase.y] : [secure.x,secure.y-50]);
  const frame = el => el.evaluate(e => { const s = getComputedStyle(e); return [s.borderRadius,s.borderWidth,s.width,s.height]; });
  expect(await frame(pencil)).toEqual(await frame(page.locator('body > .combat-buttons .chase')));
  const gap = (a,b) => {
    const radius = b.round ? b.width/2 : 0;
    const axis = (pos,len) => Math.max(0,b[pos]+radius-a[pos]-a[len],a[pos]-b[pos]-b[len]+radius);
    return Math.hypot(axis('x','width'),axis('y','height'))-radius;
  };
  const hint = editing && await page.getByText('Tap a hotkey to change it',{exact:true}).boundingBox();
  if (editing) expect(hint.x).toBeGreaterThanOrEqual(8);
  for (const [name,box] of Object.entries(boxes)) {
    expect(gap(p,box),width+' pencil to '+name).toBeGreaterThanOrEqual(6);
    if (editing) expect(gap(hint,box),width+' hint to '+name).toBeGreaterThanOrEqual(6);
  }
  if ([320,390,844].includes(width))
    await page.screenshot({path:'test-results/final/'+width+'x'+height+'-'+(editing?'editing':'rest')+'.png'});
  return boxes;
}

test('phone pencil edits the displayed set without sending game actions',async ({page,browserName}) => {
  test.setTimeout(120_000);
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
    const before = await layout(page,false);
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
    await pick('r1','Button 5');
    await editing(false);
    await pencil.tap({position:{x:2,y:2}});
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
