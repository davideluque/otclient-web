import { expect } from '@playwright/test';
import { test } from './startup-test.mjs';
import {mockAssets} from './mock-assets.mjs';
import {fakeController, openMenu, press, tap, tapStick} from './controller-flow.mjs';

const rat = 0x40000001;
const wolf = 0x40000002;

for (const input of ['controller','keyboard','touch']) {
  test.describe(input, () => {
    const phone = input === 'touch';
    test.use({viewport:phone ? {width:390,height:844} : {width:1280,height:720},hasTouch:phone,isMobile:phone});
    test('a held direction turns chase off, and it stays off for the next target',async ({page,context},info) => {
      const modes = [], attacks = [];
      const wire = [];
      page.on('websocket', socket => {
        if (!new URL(socket.url()).pathname.endsWith('/game')) return;
        socket.on('framesent',({payload}) => {
          if (!Buffer.isBuffer(payload)) return;
          const opcode = payload[2];
          if (opcode === 0xa0) {modes.push(payload[4]);wire.push('chase '+payload[4]);}
          if (opcode === 0xa1) attacks.push(payload.readUInt32LE(3));
          // Stop (0xBE) cancels attack, follow and walking on the server.
          if (opcode === 0xbe) attacks.push(0);
          if (opcode === 0x66) wire.push('east');
        });
      });
      const pad = input==='controller';
      if (pad) await page.addInitScript(fakeController);
      await page.addInitScript(()=>localStorage.setItem('otclient.combatModes',JSON.stringify({fightMode:2,chase:true,secure:true})));
      for(const [name,body] of Object.entries(mockAssets)) await page.route('**/assets/760/'+name,r=>r.fulfill({body}));
      await page.goto('/play.html?tv='+(pad?'1':'0')+'&autologin=0&telemetry=0&proxy=ws://127.0.0.1:18090');
      if (pad) {await expect.poll(()=>page.evaluate(()=>window.padPolls)).toBeGreaterThan(0);await tap(page,9);}
      await page.getByLabel('Account number',{exact:true}).fill('58501');
      await page.getByLabel('Password',{exact:true}).fill('mock');
      await page.getByRole('button',{name:'Log in'}).click();
      await page.getByRole('button',{name:/Trinity/}).click();
      await page.waitForFunction(()=>window.jameraWorld?.getCreature(0x40000001)?.health>0);
      await openMenu(page);
      await page.getByRole('button',{name:'Settings',exact:true}).click();
      if (pad || phone) await page.screenshot({path:info.outputPath('combat-settings-'+input+'.png')});
      if (pad) await tap(page,1); else await page.getByRole('button',{name:'Close settings'}).click();
      if (input === 'keyboard') {
        // The list shows creatures in view. The wolf stands four squares south, below the unfolded chat's world.
        await page.getByRole('button',{name:'Fold chat',exact:true}).click();
        await expect(page.locator('.side-right .battle-list').getByText('Wolf',{exact:true})).toBeVisible();
        await page.screenshot({path:info.outputPath('wolf-in-view.png')});
      }
      async function choose(name) {
        if (pad) {await tapStick(page,10);return;}
        const battle=page.locator('.battle-list');
        if (!await battle.isVisible()) {
          await openMenu(page);
          await page.getByRole('button',{name:'Battle',exact:true}).click();
        }
        await expect(page.locator('.minimap')).toBeVisible();
        const target=battle.getByText(name,{exact:true});
        if(phone) await target.tap(); else await target.click();
      }
      await choose('Rat');
      await expect.poll(()=>attacks).toContain(rat);
      const cdp=phone ? await context.newCDPSession(page) : null;
      // The notice lives 2 s from the chase-off edge. On a starved runner the east wait
      // below can outlast it, so record each notice as the overlay shows it.
      if (pad) await page.evaluate(()=>{
        window.shownGameMessages=[];
        const overlay=document.querySelector('.game-message-overlay');
        new MutationObserver(records=>{
          for (const record of records) for (const node of record.addedNodes) {
            if (node instanceof HTMLElement && node.checkVisibility()) window.shownGameMessages.push(node.textContent);
          }
        }).observe(overlay,{childList:true});
      });
      // The pad is sampled on animation frames. Wait for frames after the stick moves, so the
      // east wait below measures the walk and not how long a starved runner takes to paint.
      if(pad) await page.evaluate(()=>{
        window.testPad.axes[0]=1;
        return new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>requestAnimationFrame(done))));
      });
      else if(cdp) {
        const rect=await page.locator('.joystick').boundingBox();
        const point={x:rect.x+rect.width/2,y:rect.y+rect.height/2};
        await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[point]});
        await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:point.x+rect.width*.40,y:point.y}]});
      } else await page.keyboard.down('ArrowRight');
      try {
        await expect.poll(()=>wire).toContain('east');
        expect(wire.indexOf('chase 0')).toBeGreaterThanOrEqual(0);
        expect(wire.indexOf('chase 0')).toBeLessThan(wire.indexOf('east'));
        if (pad) await expect.poll(()=>page.evaluate(()=>window.shownGameMessages)).toContain('Walking turned chase off.');
        await page.waitForFunction(()=>window.jameraWorld.playerX>=102);
      } finally {
        if(pad) await page.evaluate(()=>{window.testPad.axes[0]=0;});
        else if(cdp) await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
        else await page.keyboard.up('ArrowRight');
      }
      // The mock attempts another chase step every 250ms. Leave time for multiple attempts.
      const fled=await page.evaluate(()=>window.jameraWorld.playerX);
      await page.waitForTimeout(1000);
      expect(await page.evaluate(()=>window.jameraWorld.playerX)).toBeGreaterThanOrEqual(fled);
      expect(modes.at(-1)).toBe(0);
      const told=modes.length;
      await choose('Wolf');
      await expect.poll(()=>attacks.at(-1)).toBe(wolf);
      await page.waitForTimeout(300);
      expect(modes.slice(told)).toEqual([]);
      if (pad) {
        await press(page,10);
        try {await expect.poll(()=>attacks.at(-1)).toBe(0);}
        finally {await press(page,10,false);}
      } else await choose('Wolf');
      await expect.poll(()=>attacks.at(-1)).toBe(0);
      expect(modes.slice(told)).toEqual([]);

    });
  });
}

test('Target next ends when the monster dies, and nothing attacks the next one by itself',async ({page}) => {
  const attacks=[];
  page.on('websocket',socket=>socket.on('framesent',({payload})=>{
    if (Buffer.isBuffer(payload) && payload[2]===0xa1) attacks.push(payload.readUInt32LE(3));
  }));
  await page.addInitScript(fakeController);
  for (const [file,body] of Object.entries(mockAssets)) await page.route('**/assets/760/'+file,r=>r.fulfill({body}));
  await page.goto('/play.html?tv=1&autologin=0&telemetry=0&proxy=ws://127.0.0.1:18090');
  await page.getByLabel('Account number',{exact:true}).fill('1');
  await page.getByLabel('Password',{exact:true}).fill('mock');
  await page.getByRole('button',{name:'Log in'}).click();
  await page.getByRole('button',{name:/Trinity/}).click();
  await openMenu(page);
  await page.getByRole('button',{name:'Chat',exact:true}).click();
  if (await page.locator('.quick-chat-expand').isVisible()) await page.locator('.quick-chat-expand').click(); // Without a controller it opens small.
  await page.locator('.full-chat-input-row input').fill('fixture target loss');
  await page.locator('.full-chat-input-row button').click();
  await page.keyboard.press('Escape');
  await tap(page,4); // L1 alone does nothing: it only wakes the pad.
  await tapStick(page,10);
  await page.waitForFunction(()=>window.jameraWorld.getCreature(0x40000001)?.health===0);
  await page.waitForTimeout(1100);
  expect(attacks).toEqual([rat]);
  await openMenu(page);
  await page.getByRole('button',{name:'Settings',exact:true}).click();
  await page.getByRole('tab',{name:'Gameplay',exact:true}).click();
  await expect(page.getByRole('switch',{name:'Stop chasing when you walk'})).toBeVisible();
  await expect(page.getByRole('switch',{name:'Attack the next monster'})).toHaveCount(0);
});
