import {test,expect} from '@playwright/test';
import {walkthrough} from './controller-walkthrough.mjs';
import {fakeController,press,select,tap} from './controller-flow.mjs';
import {mockAssets} from './mock-assets.mjs';
import {installClock} from './test-clock.mjs';

const marker = '.container-pane [data-pad-slot]';
const prompt = '.controller-world-action';
async function neutral(page) {
  await page.evaluate(() => new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))));
}
async function openChat(page) {
  await page.locator('.game-menu-btn').click();
  await page.getByRole('button',{name:'Chat',exact:true}).click();
}
async function ackCount(page,text,count) {
  await openChat(page);
  await expect(page.locator('.full-chat-messages .msg').filter({hasText:text})).toHaveCount(count);
}
async function sayThroughChat(page,text) {
  await openChat(page);
  await page.locator('.full-chat-input-row input').fill(text);
  await page.locator('.full-chat-input-row button').click();
  await page.locator('.full-chat-close').click();
  await neutral(page);
}
async function start(page,w=1280,h=720,full=false,checkpoint) {
  await page.setViewportSize({width:w,height:h});
  await page.addInitScript(fakeController);
  for (const [name,body] of Object.entries(mockAssets)) await page.route('**/assets/760/'+name,r=>r.fulfill({body}));
  await page.goto('/jamera.html?' + (w === 390 ? 'tv=0&gamepad=1' : 'tv=1') + '&autologin=0&telemetry=0&proxy=ws://127.0.0.1:18090');
  await expect.poll(()=>page.evaluate(()=>window.padPolls)).toBeGreaterThan(0);
  await tap(page,9);
  await page.getByLabel('Account number').fill('1');
  await page.getByLabel('Password',{exact:true}).fill('1');
  await page.getByRole('button',{name:'Log in',exact:true}).click();
  await page.getByRole('button',{name:/Trinity/}).click();
  checkpoint?.('Open chat and await the loot fixture');
  await sayThroughChat(page,full ? 'fixture loot full' : 'fixture loot');
  await page.waitForFunction(()=>window.jameraWorld?.getTile(100,100,7)?.items.some(item=>item.id===106));
  checkpoint?.('Turn north and await the confirmed direction and prompt');
  await neutral(page);
  await page.evaluate(()=> {window.testPad.axes[3] = -1;});
  // First establish the server-confirmed turn. Before this packet, south's Use is correct.
  await expect.poll(()=>page.evaluate(()=>window.jameraWorld.getCreature(window.jameraWorld.playerCreatureId).direction)).toBe(0);
  await expect(page.locator(prompt)).toHaveText('R3 · Open');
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
async function holdSheet(page,index) {
  await press(page,index);
  try { await expect(page.locator('.action-sheet-backdrop')).toBeVisible(); }
  finally { await press(page,index,false); }
  await neutral(page);
}
async function open(page) {
  await short(page,11);
  await expect(page.locator(marker)).toHaveText('5');
  await expect(page.locator(prompt)).toContainText('Create Take all');
}

test.afterEach(async ({page},info) => {
  if (info.status === info.expectedStatus || page.isClosed()) return;
  const state = await page.evaluate(() => ({
    transitions:window.lootFocusChanges,
    polls:window.padPolls,
    time:performance.now(),
    facing:window.jameraWorld?.getCreature(window.jameraWorld.playerCreatureId)?.direction,
    guide:document.querySelector('.controller-world-action')?.textContent,
    activeContainer:document.querySelector('[data-pad-focused]')?.getAttribute('data-container-id'),
    modal:[...document.querySelectorAll('[role=dialog],dialog[open],.game-menu-pane.open,.full-chat.open')]
      .filter(el=>el.getClientRects().length).map(el=>el.className),
  }));
  await info.attach('controller-loot-state',{body:JSON.stringify(state,null,2),contentType:'application/json'});
});

for (const [width,height] of [[1280,720],[1920,1080]]) {
  walkthrough((width===1920 ? 'controller corpse focus geometry at ' : 'controller corpse item, stack, food and nested bag at ')+width,{tag:'@controller-walkthrough'},async({page,checkpoint})=>{
    checkpoint('Login and select the character');
    await start(page,width,height,false,checkpoint);
    checkpoint('Open the corpse and check its focus geometry');
    if (width === 1920) {
      // Capture the same DOM update that paints or removes the selected stack.
      // A later gamepad frame must not be required to correct the visible controls.
      await page.evaluate(() => {
        window.lootFocusChanges = [];
        let focused = false;
        new MutationObserver(() => {
          const selected = !!document.querySelector('.container-pane [data-pad-slot]');
          if (selected === focused) return;
          focused = selected;
          window.lootFocusChanges.push({selected, guide:document.querySelector('.controller-world-action').textContent,
            polls:window.padPolls,time:performance.now(),container:document.querySelector('[data-pad-focused]')?.getAttribute('data-container-id')});
        }).observe(document.body,{subtree:true,attributes:true,childList:true,attributeFilter:['data-pad-slot']});
      });
    }
    await open(page);
    for(const selector of [marker,prompt]) {
      const r=await page.locator(selector).boundingBox();
      expect(r.x).toBeGreaterThanOrEqual(width*.05-2); expect(r.y).toBeGreaterThanOrEqual(height*.05-2);
      expect(r.x+r.width).toBeLessThanOrEqual(width*.95+2); expect(r.y+r.height).toBeLessThanOrEqual(height*.95+2);
    }
    if (width === 1920) {
      await short(page,1);
      await expect(page.locator(marker)).toHaveCount(0);
      const changes = await page.evaluate(()=>window.lootFocusChanges);
      expect(changes).toHaveLength(2);
      expect(changes[0]).toMatchObject({selected:true,guide:expect.stringContaining('Create Take all')});
      expect(changes[1].selected).toBe(false);
      expect(changes[1].guide).not.toContain('Create Take all');
      return;
    }
    checkpoint('Hold Cross and navigate the stack amount dialog');
    await holdSheet(page,0);
    await select(page,'.action-sheet-backdrop','Take some…');
    await select(page,'[data-pad-dialog]','More');
    await expect(page.locator('[data-pad-dialog] output')).toHaveText('2');
    await select(page,'[data-pad-dialog]','Take');
    await expect(page.locator(marker)).toHaveText('3');
    checkpoint('Take the remaining stack and use the food');
    await short(page,0);
    await expect(page.locator('.container-pane .cell.filled')).toHaveCount(2);
    await holdSheet(page,0);
    await select(page,'.action-sheet-backdrop','Use');
    await expect(page.locator('.container-pane .cell.filled')).toHaveCount(1);
    checkpoint('Check server acknowledgements in chat');
    await ackCount(page,'Backpack received',2);
  });
}

test('nested bags reuse their window and can return to the parent, leave or close',async({page})=>{
    await start(page);
    await open(page);
    await short(page,15); await short(page,15);
    await holdSheet(page,0);
    await select(page,'.action-sheet-backdrop','Open');
    await expect(page.locator('.container-pane .name')).toHaveText('Nested bag');
    await press(page,4); await short(page,1); await press(page,4,false);
    await expect(page.locator('.container-pane .name')).toHaveText('Training corpse');
    await short(page,1);
    await expect(page.locator(marker)).toHaveCount(0);
    await expect(page.locator('.container-pane .name')).toHaveText('Training corpse');
    await press(page,4); await short(page,11); await press(page,4,false);
    await expect(page.locator(marker)).toHaveCount(1);
    await press(page,1);
    try { await expect(page.locator('.container-pane .window')).toHaveCount(0); }
    finally { await press(page,1,false); }
  });

test('Loot all empties and closes the corpse without taking focus; a full backpack stops Take all',async({page})=>{
  await start(page);
  await holdSheet(page,11);
  await expect(page.locator('.action-sheet button').first()).toHaveText('Loot all');
  await select(page,'.action-sheet-backdrop','Loot all');
  await expect(page.locator(prompt)).toContainText('All items taken');
  await expect(page.locator('.container-pane .window')).toHaveCount(0);
  await expect(page.locator(marker)).toHaveCount(0);
  await sayThroughChat(page,'fixture loot full');
  await open(page);
  await short(page,8);
  await expect(page.locator('.game-message-overlay')).toContainText('You cannot put more objects in this container.');
  await expect(page.locator('.container-pane .cell.filled')).toHaveCount(2);
  // Leave time for a mistaken retry, then inspect actual server replies.
  await expect(page.locator(prompt)).toContainText(/stopped|No more items/);
  // Refusals show mid-screen only and stay out of chat history (#702): count the wire replies.
  const refusals = await page.evaluate(() => window.mockReplies.messages
    .filter(text => text === 'You cannot put more objects in this container.').length);
  expect(refusals).toBe(1);
});

test('left stick and spell work while looting, damage frees controls, and walking away closes the corpse',async({page})=>{
  await start(page);
  await open(page);
  await short(page,2); // square, independent of the two pane buttons
  const spell=(await page.locator('.controller-hud li').nth(2).getAttribute('data-words'));
  await page.waitForFunction(spell=>window.mockReplies.messages.some(m=>m.endsWith(spell)),spell);
  await sayThroughChat(page,'fixture loot damage');
  await expect(page.locator(prompt)).toContainText('damage');
  await expect(page.locator(marker)).toHaveCount(0);
  await expect(page.locator('.container-pane .window')).toHaveCount(1);
  await press(page,4); await short(page,11); await press(page,4,false);
  await expect(page.locator(marker)).toHaveCount(1);
  await page.evaluate(()=>{window.testPad.axes[0]=1;});
  try { await page.waitForFunction(()=>window.jameraWorld.playerX>=102); }
  finally {await page.evaluate(()=>{window.testPad.axes[0]=0;});}
  await expect(page.locator('.container-pane .window')).toHaveCount(0);
  await expect(page.locator(marker)).toHaveCount(0);
});

// Deliver the regular mock container reply between controller samples. Both histories
// reach the same selected stack; only the timing of the player's Cross press differs.
for (const [width,height,heldAtFocus] of [[1280,720,false],[390,844,false],[1280,720,true]]) {
  test('first corpse hold at '+width+(heldAtFocus ? ' carried across focus' : ' after focus'), async ({page},info) => {
    let queueReply = false;
    const queued = [];
    let deliver;
    await page.routeWebSocket('**/game', ws => {
      const server = ws.connectToServer();
      deliver = data => ws.send(data);
      server.onMessage(data => { if (queueReply) queued.push(data); else ws.send(data); });
    });
    await installClock(page);
    await start(page,width,height);
    queueReply = true;
    await short(page,11);
    await expect.poll(() => queued.length).toBeGreaterThan(0);
    // The clock keeps running until the pause arrives, so aim past that round trip.
    // The jump counts against the pane's 5 s wait for the corpse it asked to open.
    await page.clock.pauseAt(new Date(await page.evaluate(() => Date.now()+1000)));
    const cross = down => page.evaluate(down => {
      const button = window.testPad.buttons[0];
      button.pressed = down;
      button.value = down ? 1 : 0;
    },down);
    if (heldAtFocus) await cross(true);
    queueReply = false;
    queued.forEach(deliver);
    await expect(page.locator(marker)).toHaveText('5');
    if (!heldAtFocus) await cross(true);
    await page.clock.runFor(50);
    await page.clock.fastForward(600);
    const sheet = page.locator('.action-sheet');
    if (heldAtFocus) {
      await expect(sheet).toHaveCount(0);
      await cross(false);
      await page.clock.runFor(50);
      await expect(page.locator(marker)).toHaveText('5');
      return;
    }
    await page.screenshot({path:info.outputPath('first-hold-'+width+'x'+height+'.png')});
    await expect(sheet.getByRole('button',{name:'Take some…'})).toBeVisible();
  });
}
