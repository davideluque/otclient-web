import {test,expect} from '@playwright/test';
import {walkthrough} from './controller-walkthrough.mjs';
import {fakeController, openMenu, press, select, tap} from './controller-flow.mjs';
import {mockAssets} from './mock-assets.mjs';
import {installClock} from './test-clock.mjs';

const marker = '.container-pane [data-pad-slot]';
const prompt = '.controller-world-action';
const help = '.container-pane [data-pad-focused] .pad-loot-help';
const corpsePrompt = /^R3 · Open\s*Hold: Loot all$/;
async function neutral(page) {
  await page.evaluate(() => new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))));
}
async function openChat(page) {
  await openMenu(page);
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
  await page.keyboard.press('Escape');
  await neutral(page);
}
async function start(page,w=1280,h=720,full=false,checkpoint) {
  await page.setViewportSize({width:w,height:h});
  await page.addInitScript(fakeController);
  for (const [name,body] of Object.entries(mockAssets)) await page.route('**/assets/760/'+name,r=>r.fulfill({body}));
  await page.goto('/jamera.html?' + (w === 390 ? 'tv=0&gamepad=1' : 'tv=1') + '&autologin=0&telemetry=0&proxy=ws://127.0.0.1:18090');
  await expect.poll(()=>page.evaluate(()=>window.padPolls)).toBeGreaterThan(0);
  await tap(page,9);
  await page.getByLabel('Account number',{exact:true}).fill('1');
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
  // #699: both ways to open a corpse.
  await expect(page.locator('.controller-r3')).toHaveText(corpsePrompt);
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
/** Triangle lists everything that can be done with the selected item. */
async function more(page) {
  await short(page,3);
  await expect(page.locator('.action-sheet-backdrop')).toBeVisible();
}
/** Holds Cross until the selected item is in the hand, in the inventory. */
async function pickUp(page) {
  const hints = page.locator('.inventory-screen .gp-hints');
  await press(page,0);
  try { await expect(hints).toContainText('Cancel'); }
  finally { await press(page,0,false); }
  await neutral(page);
  await expect(hints).toContainText('Cancel');
}
async function open(page) {
  await short(page,11);
  await expect(page.locator(marker)).toHaveText('5');
  await expect(page.locator(help)).toContainText('Stack of 5');
  await expect(page.locator(help+' .pad-loot-main')).toHaveText(/✕ Use, hold: Move\s*□ Take\s*Create Take all\s*○ Close/);
  await expect(page.locator(prompt)).toHaveText('✕, ○, □ and △ act on the container, not spells');
}
const overlaps = (a,b) => a.x < b.x+b.width && b.x < a.x+a.width && a.y < b.y+b.height && b.y < a.y+a.height;
/** The help stays on screen and off the items, the character and the chat (#699). */
async function helpClear(page,width,height) {
  const box = await page.locator(help).boundingBox();
  expect(box.x).toBeGreaterThanOrEqual(width*.05-2); expect(box.y).toBeGreaterThanOrEqual(height*.05-2);
  expect(box.x+box.width).toBeLessThanOrEqual(width*.95+2); expect(box.y+box.height).toBeLessThanOrEqual(height*.95+2);
  for (const cell of await page.locator('.container-pane [data-pad-focused] .cell').all()) expect(overlaps(box,await cell.boundingBox())).toBe(false);
  const chat = await page.locator('.chat-glance-stack').boundingBox();
  if (chat) expect(overlaps(box,chat)).toBe(false);
  // The character stands in the middle tile of the map canvas.
  const canvas = await page.locator('body > canvas').first().boundingBox();
  const tile = canvas.height/11;
  const self = {x:canvas.x+canvas.width/2-tile,y:canvas.y+canvas.height/2-tile,width:tile*2,height:tile*2};
  expect(overlaps(box,self)).toBe(false);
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
            help:document.querySelector('.pad-loot-help')?.textContent ?? null,
            polls:window.padPolls,time:performance.now(),container:document.querySelector('[data-pad-focused]')?.getAttribute('data-container-id')});
        }).observe(document.body,{subtree:true,attributes:true,childList:true,attributeFilter:['data-pad-slot']});
      });
    }
    await open(page);
    for (const size of ['1','2','3']) {
      await page.evaluate(size => { document.documentElement.dataset.tvTextSize = size; },size);
      await neutral(page);
      await helpClear(page,width,height);
    }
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
      expect(changes[0]).toMatchObject({selected:true,guide:expect.stringContaining('act on the container'),
        help:expect.stringContaining('Take all')});
      expect(changes[1].selected).toBe(false);
      expect(changes[1].guide).not.toContain('act on the container');
      expect(changes[1].help).toBeNull();
      return;
    }
    checkpoint('Open More and navigate the stack amount dialog');
    await more(page);
    await select(page,'.action-sheet-backdrop','Take some…');
    await select(page,'[data-pad-dialog]','More');
    await expect(page.locator('[data-pad-dialog] output')).toHaveText('2');
    await select(page,'[data-pad-dialog]','Take');
    await expect(page.locator(marker)).toHaveText('3');
    await expect(page.locator(prompt)).toHaveText('Taken.');
    checkpoint('Hold Cross to pick up the rest, put it back, then into the backpack');
    await pickUp(page);
    await short(page,1);
    await expect(page.locator('.inventory-screen')).toHaveCount(0);
    await expect(page.locator(marker)).toHaveText('3'); // The window has the controls again, on the same item.
    await pickUp(page);
    await page.screenshot({path:'test-results/container-in-hand.png'});
    await short(page,0);
    await expect(page.locator('.inventory-screen')).toHaveCount(0);
    await expect(page.locator('.container-pane [data-pad-focused] .cell.filled')).toHaveCount(2);
    await expect(page.locator(help)).toBeVisible();
    checkpoint('Use the next item with a tap');
    await short(page,0);
    await expect(page.locator('.container-pane .cell.filled')).toHaveCount(1);
    checkpoint('Check server acknowledgements in chat');
    await ackCount(page,'Backpack received',2);
  });
}

test('nested bags reuse their window and can return to the parent, leave or close',async({page})=>{
    await start(page);
    await open(page);
    await short(page,15); await short(page,15);
    await expect(page.locator(help+' .pad-loot-item')).toHaveText('Bag');
    await expect(page.locator(help+' .pad-loot-main')).toContainText('✕ Open, hold: Move');
    await short(page,0);
    await expect(page.locator('.container-pane .name')).toHaveText('Nested bag');
    await expect(page.locator(help+' .pad-loot-minor')).toContainText('L1 + ○ Up a level');
    await press(page,4); await short(page,1); await press(page,4,false);
    await expect(page.locator('.container-pane .name')).toHaveText('Training corpse');
    await short(page,1);
    await expect(page.locator(marker)).toHaveCount(0);
    await expect(page.locator('.container-pane .window')).toHaveCount(0);
  });

/**
 * Has the mock kill a rat and presses Cross as soon as the hint shows, all inside the page:
 * the offer lasts ten seconds, which a busy machine can spend between two test steps.
 */
async function killAndLoot(page, text) {
  return page.evaluate(async text => {
    const frame = () => new Promise(requestAnimationFrame);
    const payload = [0x96, 1, text.length & 0xff, text.length >> 8, ...Array.from(text, c => c.charCodeAt(0))];
    window.gameSocket.send(new Uint8Array([payload.length & 0xff, payload.length >> 8, ...payload]));
    const hint = document.querySelector('.controller-hud-loot'), until = performance.now() + 9000;
    while (hint.hidden && performance.now() < until) await frame();
    const shown = hint.textContent, cross = window.testPad.buttons[0];
    cross.pressed = true; cross.value = 1;
    await frame(); await frame();
    cross.pressed = false; cross.value = 0;
    return shown;
  }, text);
}
test('after a kill Cross opens the body, takes everything and closes it; what does not fit stays (#770)',async({page},info)=>{
  await page.addInitScript(() => {
    const Native = window.WebSocket;
    window.WebSocket = class extends Native {
      constructor(url, protocols) { super(url, protocols); if (new URL(url).pathname === '/game') window.gameSocket = this; }
    };
  });
  await start(page);
  const hint = page.locator('.controller-hud-loot');
  await expect(hint).toBeHidden();
  expect(await killAndLoot(page,'fixture kill')).toBe('✕Loot');
  await expect(page.locator(help+' .pad-loot-main')).toHaveText(/✕ Take all\s*□ Take\s*○ Close/);
  await expect(hint).toBeHidden();
  await page.screenshot({path:info.outputPath('x-loot-window.png')});
  await short(page,0);
  await expect(page.locator('.container-pane .window')).toHaveCount(0);
  await expect(page.locator(prompt)).toContainText('All items taken');
  await expect(hint).toBeHidden();
  expect(await killAndLoot(page,'fixture kill full')).toBe('✕Loot');
  await expect(page.locator(marker)).toHaveText('5');
  await short(page,0);
  await expect(page.locator(prompt)).toHaveText('Not everything fits.');
  await expect(page.locator('.container-pane .cell.filled')).toHaveCount(1);
  await short(page,1);
  await expect(page.locator('.container-pane .window')).toHaveCount(0);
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
  await expect(page.locator(prompt)).not.toHaveText('Taken.');
  // Leave time for a mistaken retry, then inspect actual server replies.
  await expect(page.locator(prompt)).toContainText(/Not everything fits|No more items/);
  // Repeated refusals are one line on screen and in the chat (#773): count the wire replies.
  const refusals = await page.evaluate(() => window.mockReplies.messages
    .filter(text => text === 'You cannot put more objects in this container.').length);
  expect(refusals).toBe(1);
});

test('while playing with a body open, holding Circle closes it and a tap casts (#832)',async({page},info)=>{
  await page.addInitScript(() => localStorage.setItem('jamera.pad.holdMs','1000')); // Time to see the ring.
  await start(page,1920,1080);
  await open(page);
  await tap(page,17); await expect(page.locator('.inventory-screen')).toBeVisible();
  await tap(page,17); await expect(page.locator('.inventory-screen')).toHaveCount(0);
  const windows = page.locator('.container-pane .window'), offer = page.locator('.pad-loot-close');
  await expect(windows).toHaveCount(1);
  await expect(page.locator(marker)).toHaveCount(0);
  const spell = await page.locator('.controller-hud li').nth(1).getAttribute('data-words');
  const casts = () => page.evaluate(spell => window.mockReplies.messages.filter(m => m.endsWith(spell)).length, spell);
  const before = await casts();
  // The hero of the mock starts hurt, with a rat close by: a held Circle casts at once and closes nothing.
  await expect(offer).toBeHidden();
  await press(page,1);
  await expect.poll(casts).toBe(before + 1);
  await page.waitForTimeout(1300);
  await press(page,1,false);
  await expect(windows).toHaveCount(1);

  await sayThroughChat(page,'fixture calm');
  await expect(offer).toBeVisible();
  await expect(offer).toHaveText('○ Hold: Close');
  await short(page,1);
  await expect.poll(casts).toBe(before + 2);
  await expect(windows).toHaveCount(1);
  // The ring lives for one second, which a slow machine can spend between two looks: the page notes it.
  await page.evaluate(() => {
    window.ringSeen = false;
    new MutationObserver(() => {
      const ring = document.querySelector('.pad-loot-close .hold-ring');
      if (ring && ring.getBoundingClientRect().width > 0) window.ringSeen = true;
    }).observe(document.body,{childList:true,subtree:true});
  });
  await press(page,1);
  try {
    await page.screenshot({path:info.outputPath('hold-to-close.png')});
    await expect(windows).toHaveCount(0);
    expect(await page.evaluate(() => window.ringSeen)).toBe(true);
  } finally { await press(page,1,false); }
  expect(await casts()).toBe(before + 2);
});

test('left stick and spell work while looting, damage frees controls, and walking away closes the corpse',async({page})=>{
  await start(page);
  await open(page);
  await short(page,5); // R1, which the window leaves to the spells
  const spell=(await page.locator('.controller-hud li').nth(4).getAttribute('data-words'));
  await page.waitForFunction(spell=>window.mockReplies.messages.some(m=>m.endsWith(spell)),spell);
  await sayThroughChat(page,'fixture loot damage');
  await expect(page.locator(prompt)).toContainText('damage');
  await expect(page.locator(marker)).toHaveCount(0);
  await expect(page.locator('.pad-loot-help')).toHaveCount(0);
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
    await page.routeWebSocket(/\/game(\?|$)/, ws => {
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
    const inHand = page.locator('.inventory-screen .gp-hints');
    if (heldAtFocus) {
      await expect(inHand).toHaveCount(0);
      await cross(false);
      await page.clock.runFor(50);
      await expect(page.locator(marker)).toHaveText('5');
      return;
    }
    await page.screenshot({path:info.outputPath('first-hold-'+width+'x'+height+'.png')});
    await expect(inHand).toContainText('Cancel');
  });
}
