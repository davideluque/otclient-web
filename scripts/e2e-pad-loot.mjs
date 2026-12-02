import {writeFile} from 'node:fs/promises';
import {test,expect} from '@playwright/test';
import {walkthrough} from './controller-walkthrough.mjs';
import {fakeController,press,select,tap} from './controller-flow.mjs';
import {mockAssets} from './mock-assets.mjs';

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
  if (w === 1920) {
    await expect(page.locator(prompt)).toHaveText('R3 · Use');
    await page.evaluate(() => {
      const world = window.jameraWorld;
      function sample() {
        const {playerX:x, playerY:y, playerZ:z} = world;
        const useItem = dy => {
          const tile = world.getTile(x,y+dy,z);
          const stack = tile && world.groundUseStackPos(tile);
          return stack != null ? tile.things[stack].item?.id : null;
        };
        return {facing:world.getCreature(world.playerCreatureId).direction, polls:window.padPolls,
          time:performance.now(), guide:document.querySelector('.controller-world-action').textContent,
          north:useItem(-1), underfoot:useItem(0), south:useItem(1)};
      }
      window.lootTurnGuide = {before:sample()};
      const paint = world.onChange;
      world.onChange = () => {
        paint();
        if (world.getCreature(world.playerCreatureId).direction !== 0) return;
        world.onChange = paint;
        // Observe the completed turn packet before another controller sample can run.
        queueMicrotask(() => { window.lootTurnGuide.confirmed = sample(); });
      };
    });
  }
  await page.evaluate(()=> {window.testPad.axes[3] = -1;});
  // First establish the server-confirmed turn. Before this packet, south's Use is correct.
  await expect.poll(()=>page.evaluate(()=>window.jameraWorld.getCreature(window.jameraWorld.playerCreatureId).direction)).toBe(0);
  if (w === 1920) {
    const turn = await page.evaluate(()=>window.lootTurnGuide.confirmed);
    expect(turn).toMatchObject({facing:0, north:null, underfoot:106, guide:'R3 · Open'});
  }
  await expect(page.locator(prompt)).toHaveText('R3 · Open');
  await page.evaluate(()=> {window.testPad.axes[3] = 0;});
  await neutral(page);
  await page.evaluate(() => {
    const pane = document.querySelector('.container-pane');
    window.lootFocusChanges = [];
    let focused = false;
    // Record the same DOM update that paints or removes the selected stack.
    new MutationObserver(() => {
      const selected = !!pane.querySelector('[data-pad-slot]');
      if (selected === focused) return;
      focused = selected;
      window.lootFocusChanges.push({selected, guide:document.querySelector('.controller-world-action').textContent,
        polls:window.padPolls, time:performance.now(), container:pane.querySelector('[data-pad-focused]')?.getAttribute('data-container-id')});
    }).observe(pane,{subtree:true,attributes:true,childList:true,attributeFilter:['data-pad-slot']});
  });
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
  const state = await page.evaluate(() => {
    // Identify each visible root by a fixed selector, with specific surfaces ahead of generic dialog roles.
    const kinds = [
      ['action-sheet','.action-sheet-backdrop'], ['settings','.settings-pane.open'], ['full-chat','.full-chat.open'],
      ['game-menu','.game-menu-pane.open'], ['controller-dialog','[data-pad-dialog]'], ['dialog','dialog[open],[role="dialog"]'],
    ];
    const modal = [];
    for (const el of document.querySelectorAll(kinds.map(([,selector])=>selector).join(','))) {
      if (el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden') {
        modal.push(kinds.find(([,selector])=>el.matches(selector))[0]);
      }
    }
    return {
      turn:window.lootTurnGuide,
      transitions:window.lootFocusChanges,
      polls:window.padPolls,
      time:performance.now(),
      facing:window.jameraWorld?.getCreature(window.jameraWorld.playerCreatureId)?.direction,
      guide:document.querySelector('.controller-world-action')?.textContent,
      activeContainer:document.querySelector('[data-pad-focused]')?.getAttribute('data-container-id'),
      modal,
    };
  });
  // The CI reporter prints attachment paths. Keep one bounded line of mock state in its log.
  const number = value => Number.isFinite(value) ? Math.round(value) : null;
  function guide(label) {
    if (!label) return 'hidden';
    if (label === 'R3 · Use') return 'use';
    if (label === 'R3 · Open') return 'open';
    return label.includes('Create Take all') ? 'loot' : 'other';
  }
  function frame(sample) {
    if (!sample) return null;
    const items = 'underfoot' in sample
      ? {north:number(sample.north), underfoot:number(sample.underfoot), south:number(sample.south)} : null;
    return {ms:number(sample.time), polls:number(sample.polls), facing:number(sample.facing), guide:guide(sample.guide), items};
  }
  const transitions = state.transitions || [];
  const lastSlot = transitions[transitions.length - 1];
  const selectedSlot = transitions.reduce((found,slot)=>slot.selected ? slot : found, null);
  const containerId = value => {
    if (value == null || value === '') return null;
    const id = Number(value);
    return Number.isInteger(id) && id >= 0 && id <= 255 ? id : null;
  };
  console.error('controller-loot-state ' + JSON.stringify({
    before:frame(state.turn?.before), confirmed:frame(state.turn?.confirmed), last:frame(state),
    slotChanges:transitions.length, selected:lastSlot ? !!lastSlot.selected : null, slotGuide:lastSlot ? guide(lastSlot.guide) : null,
    selectedSlot:selectedSlot ? {ms:number(selectedSlot.time), polls:number(selectedSlot.polls),
      container:containerId(selectedSlot.container), guide:guide(selectedSlot.guide)} : null,
    container:containerId(state.activeContainer), modals:state.modal.length, modalKinds:[...new Set(state.modal)],
  }));
  const path = info.outputPath('controller-loot-state.json');
  await writeFile(path, JSON.stringify(state, null, 2));
  await info.attach('controller-loot-state', {path, contentType:'application/json'});
});

for (const [width,height] of [[1280,720],[1920,1080]]) {
  walkthrough((width===1920 ? 'controller corpse focus geometry at ' : 'controller corpse item, stack, food and nested bag at ')+width,{tag:'@controller-walkthrough'},async({page,checkpoint})=>{
    checkpoint('Login and select the character');
    await start(page,width,height,false,checkpoint);
    checkpoint('Open the corpse and check its focus geometry');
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
      expect(changes[0]).toMatchObject({selected:true,container:'0',polls:expect.any(Number),time:expect.any(Number),
        guide:expect.stringContaining('Create Take all')});
      expect(changes[1].selected).toBe(false);
      expect(changes[1].guide).not.toContain('Create Take all');
      await page.evaluate(()=>window.dropMockSession());
      await expect(page.locator('.controller-hud')).toHaveCount(0);
      expect(await page.evaluate(()=>window.jameraWorld.onSelfTurn === null)).toBe(true);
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
  await ackCount(page,'You cannot put more objects in this container.',1);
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
    await page.clock.install();
    await start(page,width,height);
    queueReply = true;
    await short(page,11);
    await expect.poll(() => queued.length).toBeGreaterThan(0);
    await page.clock.pauseAt(new Date(await page.evaluate(() => Date.now()+100)));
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
