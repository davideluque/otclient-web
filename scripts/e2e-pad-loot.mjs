import {test,expect} from '@playwright/test';
import {walkthrough} from './controller-walkthrough.mjs';
import {boxesInHold, fakeController, holdForTile, openMenu, select, tap} from './controller-flow.mjs';
import {mockAssets} from './mock-assets.mjs';

const row = '.loot-row', picked = row + ' [aria-current=true]', items = row + ' .loot-item';
const prompt = '.controller-world-action';
/** What a button says it does with the bodies, on the button itself. */
const does = (page,index) => page.locator('.controller-hud li').nth(index).and(page.locator('[data-loots=true]')).locator('.pad-does');
async function neutral(page) {
  await page.evaluate(() => new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))));
}
async function openChat(page) {
  await openMenu(page);
  await page.getByRole('button',{name:'Chat',exact:true}).click();
  if (await page.locator('.quick-chat-expand').isVisible()) await page.locator('.quick-chat-expand').click(); // Without a controller it opens small.
}
async function ackCount(page,text,count) {
  await openChat(page);
  await page.locator('.full-chat-tabs').getByRole('button',{name:'Server Log'}).click();
  await expect(page.locator('.full-chat-messages .msg').filter({hasText:text})).toHaveCount(count);
}
async function sayThroughChat(page,text) {
  await openChat(page);
  await page.locator('.full-chat-input-row input').fill(text);
  await page.locator('.full-chat-input-row button').click();
  await page.keyboard.press('Escape');
  await neutral(page);
}
async function start(page,w=1280,h=720,full=false,checkpoint) {
  await page.setViewportSize({width:w,height:h});
  await page.addInitScript(fakeController);
  for (const [name,body] of Object.entries(mockAssets)) await page.route('**/assets/760/'+name,r=>r.fulfill({body}));
  await page.goto('/jamera.html?' + (w < 900 ? 'tv=0&gamepad=1' : 'tv=1') + '&autologin=0&telemetry=0&proxy=ws://127.0.0.1:18090');
  await expect.poll(()=>page.evaluate(()=>window.padPolls)).toBeGreaterThan(0);
  await tap(page,9);
  await page.getByLabel('Account number',{exact:true}).fill('1');
  await page.getByLabel('Password',{exact:true}).fill('1');
  await page.getByRole('button',{name:'Log in',exact:true}).click();
  await page.getByRole('button',{name:/Trinity/}).click();
  checkpoint?.('Open chat and await the loot fixture');
  await sayThroughChat(page,full ? 'fixture loot full' : 'fixture loot');
  await page.waitForFunction(()=>window.jameraWorld?.getTile(100,100,7)?.items.some(item=>item.id===118));
  checkpoint?.('Turn north and await the confirmed direction and prompt');
  await neutral(page);
  await page.evaluate(()=> {window.testPad.axes[3] = -1;});
  // First establish the server-confirmed turn. Before this packet, south's Use is correct.
  await expect.poll(()=>page.evaluate(()=>window.jameraWorld.getCreature(window.jameraWorld.playerCreatureId).direction)).toBe(0);
  await expect(page.locator('.controller-r3')).toHaveText(/^R3 · Open/);
  await page.evaluate(()=> {window.testPad.axes[3] = 0;});
  await neutral(page);
}
async function short(page,index) {
  await neutral(page);
  await page.evaluate(index=>new Promise(done=>{
    const b=window.testPad.buttons[index];
    b.pressed=true; b.value=1;
    requestAnimationFrame(()=>{b.pressed=false;b.value=0;requestAnimationFrame(done);});
  }),index);
}
async function open(page) {
  await short(page,11);
  await expect(page.locator(picked)).toHaveText('5');
  await expect(does(page,0)).toHaveText('Take');
  await expect(does(page,1)).toHaveText('Close');
}
const overlaps = (a,b) => a.x < b.x+b.width && b.x < a.x+a.width && a.y < b.y+b.height && b.y < a.y+a.height;
/** The bodies stay on screen and off the character, the chat and the hotkeys. */
async function rowClear(page,width,height) {
  const box = await page.locator(row).boundingBox();
  expect(box.x).toBeGreaterThanOrEqual(width*.05-2);
  expect(box.x+box.width).toBeLessThanOrEqual(width*.95+2); expect(box.y+box.height).toBeLessThanOrEqual(height*.95+2);
  for (const other of ['.chat-glance-stack','.controller-hud ul','.controller-hud-notes']) {
    const theirs = await page.locator(other).first().boundingBox();
    if (theirs?.width && theirs.height) expect(overlaps(box,theirs), other).toBe(false);
  }
  // The character stands in the middle tile of the map canvas.
  const canvas = await page.locator('body > canvas').first().boundingBox();
  const tile = canvas.height/11;
  const self = {x:canvas.x+canvas.width/2-tile/2,y:canvas.y+canvas.height/2-tile/2,width:tile,height:tile};
  expect(overlaps(box,self)).toBe(false);
}

test.afterEach(async ({page},info) => {
  if (info.status === info.expectedStatus || page.isClosed()) return;
  const state = await page.evaluate(() => ({
    polls:window.padPolls,
    time:performance.now(),
    facing:window.jameraWorld?.getCreature(window.jameraWorld.playerCreatureId)?.direction,
    guide:document.querySelector('.controller-world-action')?.textContent,
    row:document.querySelector('.loot-row')?.textContent,
    modal:[...document.querySelectorAll('[role=dialog],dialog[open],.game-menu-pane.open,.full-chat.open')]
      .filter(el=>el.getClientRects().length).map(el=>el.className),
  }));
  await info.attach('controller-loot-state',{body:JSON.stringify(state,null,2),contentType:'application/json'});
});

for (const [width,height] of [[1280,720],[1920,1080]]) {
  walkthrough('controller corpse, one item after another, at '+width,{tag:'@controller-walkthrough'},async({page,checkpoint},info)=>{
    checkpoint('Login and select the character');
    await start(page,width,height,false,checkpoint);
    checkpoint('Open the corpse and check where it is drawn');
    await open(page);
    await neutral(page);
    await rowClear(page,width,height);
    await page.screenshot({path:info.outputPath('loot-row-'+width+'.png')});
    checkpoint('Move with the D-pad and take from the last to the first');
    await short(page,15); await short(page,15);
    await expect(page.locator(items).nth(2)).toHaveAttribute('aria-current','true');
    for (const left of [2,1]) {
      await short(page,0);
      await expect(page.locator(items)).toHaveCount(left);
    }
    await short(page,0);
    checkpoint('The empty corpse closes by itself');
    await expect(page.locator(row)).toBeHidden();
    await expect(does(page,0)).toHaveCount(0);
    expect(await page.evaluate(()=>[window.jameraWorld.playerX,window.jameraWorld.playerY])).toEqual([100,100]);
    checkpoint('Check server acknowledgements in chat');
    await ackCount(page,'Backpack received',3);
  });
}

for (const [width,height,size] of [[1280,720,'large'],[1920,1080,'medium'],[390,844,'medium'],[844,390,'medium']]) {
  test('what a held button does stays off the bodies and the chat, at '+width+' '+size+' (#950)',async({page},info)=>{
    await page.addInitScript(()=>localStorage.setItem('jamera.pad.holdMs','1000'));
    await start(page,width,height);
    await page.evaluate(size=>{document.documentElement.dataset.uiSize=size;},size);
    await open(page);
    // As high as with three rows of items.
    await page.addStyleTag({content:'.loot-items{min-height:calc(130*var(--gp-u))!important}'});
    await page.screenshot({path:info.outputPath('bodies-'+width+'-'+size+'.png')});
    const {before,during,hint,cut} = await boxesInHold(page,17,[row+' .loot-bodies','.chat-glance-stack','.controller-hud ul']);
    expect(during[0]).toEqual(before[0]);
    for (const other of during) if (other) expect(overlaps(hint,other)).toBe(false);
    expect(cut).not.toContain('Map');
  });
}

/**
 * Has the mock kill a rat and presses Cross as soon as the button says Loot, all inside the page,
 * so that a busy machine cannot come between.
 */
async function killAndLoot(page, text) {
  return page.evaluate(async text => {
    const frame = () => new Promise(requestAnimationFrame);
    const payload = [0x96, 1, text.length & 0xff, text.length >> 8, ...Array.from(text, c => c.charCodeAt(0))];
    window.gameSocket.send(new Uint8Array([payload.length & 0xff, payload.length >> 8, ...payload]));
    const says = () => document.querySelector('.controller-hud li[data-loots=true] .pad-does')?.textContent, until = performance.now() + 9000;
    while (!says() && performance.now() < until) await frame();
    const shown = says(), cross = window.testPad.buttons[0];
    cross.pressed = true; cross.value = 1;
    await frame(); await frame();
    cross.pressed = false; cross.value = 0;
    return shown;
  }, text);
}
test('after a kill Cross opens the body and takes item by item; what does not fit stays (#766)',async({page})=>{
  await page.addInitScript(() => {
    const Native = window.WebSocket;
    window.WebSocket = class extends Native {
      constructor(url, protocols) { super(url, protocols); if (new URL(url).pathname === '/game') window.gameSocket = this; }
    };
  });
  await start(page);
  await expect(does(page,0)).toHaveCount(0);
  expect(await killAndLoot(page,'fixture kill')).toBe('Loot');
  await expect(does(page,0)).toHaveText('Take');
  await short(page,0);
  await expect(page.locator(items)).toHaveCount(1);
  await short(page,0);
  await expect(page.locator(row)).toBeHidden();
  await expect(does(page,0)).toHaveCount(0);
  expect(await killAndLoot(page,'fixture kill full')).toBe('Loot');
  await expect(page.locator(picked)).toHaveText('5');
  await short(page,0);
  await expect(page.locator(items)).toHaveCount(1);
  await short(page,0);
  await expect(page.locator('.game-message-overlay .answer')).toContainText('You cannot put more objects in this container.');
  await expect(page.locator(items)).toHaveCount(1);
  await short(page,1);
  await expect(page.locator(row)).toBeHidden();
});

test('no button takes everything at once, and the touchpad opens the inventory on the corpse',async({page})=>{
  await start(page);
  await holdForTile(page);
  await expect(page.locator('.action-sheet')).not.toContainText(/all/i);
  await tap(page,1);
  await neutral(page);
  await open(page);
  await tap(page,17);
  await expect(page.locator('.inventory-screen')).toContainText('Training corpse');
  await expect(page.locator(row)).toBeHidden();
  await tap(page,17);
  await expect(page.locator('.inventory-screen')).toHaveCount(0);
  await expect(page.locator(row)).toBeVisible();
});

test('walking and spells go on while looting, a hard hit gives the buttons back, and walking away closes the corpse',async({page})=>{
  await start(page);
  await open(page);
  const spell = index => page.locator('.controller-hud li').nth(index).getAttribute('data-words');
  const said = words => page.waitForFunction(words=>window.mockReplies.messages.some(m=>m.endsWith(words)),words);
  await short(page,5); // R1
  await said(await spell(4));
  await sayThroughChat(page,'fixture loot damage');
  await expect(does(page,0)).toHaveCount(0);
  await expect(page.locator(row)).toBeVisible(); // Still there to see, only out of the way.
  await short(page,1);
  await said(await spell(1));
  await expect(page.locator(row)).toBeVisible();
  // The D-pad goes back to it, without a step.
  await short(page,15);
  await expect(does(page,0)).toHaveText('Take');
  expect(await page.evaluate(()=>window.jameraWorld.playerX)).toBe(100);
  await page.evaluate(()=>{window.testPad.axes[0]=1;});
  try { await page.waitForFunction(()=>window.jameraWorld.playerX>=102); }
  finally {await page.evaluate(()=>{window.testPad.axes[0]=0;});}
  await expect(page.locator(row)).toBeHidden();
  await expect(does(page,0)).toHaveCount(0);
});
