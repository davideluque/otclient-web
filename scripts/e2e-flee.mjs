import {expect,test} from '@playwright/test';
import {mockAssets} from './mock-assets.mjs';
import {fakeController, press, tap, tapStick} from './controller-flow.mjs';
import {prepareFleePad} from './flee-diagnostics.mjs';
import {readFrameOpcodes} from './mock-frames.mjs';

const rat = 0x40000001;
const wolf = 0x40000002;
const steps = ['north','east','south','west'];

for (const input of ['controller','keyboard','touch']) {
  test.describe(input, () => {
    const phone = input === 'touch';
    test.use({viewport:phone ? {width:390,height:844} : {width:1280,height:720},hasTouch:phone,isMobile:phone});
    test('a held direction wins over chase and the next deliberate target restores it',async ({page,context},info) => {
      const modes = [], attacks = [];
      const wire = [];
      const pad = input==='controller';
      const packets = [];
      let issuedAt;
      let omitted = 0;
      function record(flow, action) {
        if (issuedAt === undefined || !action) return;
        // Packet times use the runner's clock from issuing the hold. Pad
        // sample times use the page's clock from setting the axis.
        if (packets.length < 24) packets.push([Math.round(performance.now() - issuedAt), flow, action]);
        else omitted++;
      }
      page.on('websocket', socket => {
        if (!new URL(socket.url()).pathname.endsWith('/game')) return;
        if (pad) {
          const receive = readFrameOpcodes(op => record('received', op === 0xb5 ? 'cancel-walk' : steps[op - 0x65]));
          socket.on('framereceived', ({payload}) => { if (Buffer.isBuffer(payload)) receive(payload); });
        }
        socket.on('framesent',({payload}) => {
          if (!Buffer.isBuffer(payload)) return;
          const opcode = payload[2];
          if (opcode === 0xa0) {
            modes.push(payload[4]); wire.push('chase '+payload[4]);
            record('sent', payload[4] === 0 ? 'chase-off' : 'chase-on');
          }
          if (opcode === 0xa1) attacks.push(payload.readUInt32LE(3));
          if (opcode === 0x66) wire.push('east');
          record('sent', opcode === 0x69 ? 'stop-walk' : steps[opcode - 0x65]);
        });
      });
      if (pad) await page.addInitScript(fakeController);
      await page.addInitScript(()=>localStorage.setItem('jamera.combatModes',JSON.stringify({fightMode:2,chase:true,secure:true})));
      for(const [name,body] of Object.entries(mockAssets)) await page.route('**/assets/760/'+name,r=>r.fulfill({body}));
      await page.goto('/jamera.html?tv='+(pad?'1':'0')+'&autologin=0&telemetry=0&proxy=ws://127.0.0.1:18090');
      if (pad) {await expect.poll(()=>page.evaluate(()=>window.padPolls)).toBeGreaterThan(0);await tap(page,9);}
      await page.getByLabel('Account number').fill('58501');
      await page.getByLabel('Password',{exact:true}).fill('mock');
      await page.getByRole('button',{name:'Log in'}).click();
      await page.getByRole('button',{name:/Trinity/}).click();
      await page.waitForFunction(()=>window.jameraWorld?.getCreature(0x40000001)?.health>0);
      if (pad) await page.evaluate(prepareFleePad);
      await page.locator('.game-menu-btn').click();
      await page.getByRole('button',{name:'Settings',exact:true}).click();
      if (pad || phone) await page.screenshot({path:info.outputPath('combat-settings-'+input+'.png')});
      // Desktop and phone currently place the minimap over the Battle list.
      if (!pad) {
        const minimap=page.getByRole('switch',{name:'Show minimap'});
        if (await minimap.getAttribute('aria-checked')==='true') await minimap.click();
      }
      await page.getByRole('button',{name:'Close settings'}).click();
      async function choose(name) {
        if (pad) {await tapStick(page,10);return;}
        const battle=page.locator('.battle-list');
        if (!await battle.isVisible()) {
          await page.locator('.game-menu-btn').click();
          await page.getByRole('button',{name:'Battle',exact:true}).click();
        }
        const target=battle.getByRole('button',{name,exact:true});
        if(phone) await target.tap(); else await target.click();
      }
      await choose('Rat');
      await expect.poll(()=>attacks).toContain(rat);
      const cdp=phone ? await context.newCDPSession(page) : null;
      const chaseAtHold = modes.at(-1);
      expect(chaseAtHold).toBe(1);
      if (pad) issuedAt = performance.now();
      const start = await page.evaluate(pad => pad ? window.holdFleeEast() : {x:window.jameraWorld.playerX}, pad);
      if(cdp) {
        const rect=await page.locator('.joystick').boundingBox();
        const point={x:rect.x+rect.width/2,y:rect.y+rect.height/2};
        await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[point]});
        await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:point.x+rect.width*.40,y:point.y}]});
      } else if(!pad) await page.keyboard.down('ArrowRight');
      let padHold;
      try {
        await expect.poll(()=>wire).toContain('east');
        expect(wire.indexOf('chase 0')).toBeGreaterThanOrEqual(0);
        expect(wire.indexOf('chase 0')).toBeLessThan(wire.indexOf('east'));
        if (pad) await expect(page.locator('.game-message-overlay').getByText('Chase paused while you walk.', {exact:true})).toBeVisible();
        await page.waitForFunction(x => window.jameraWorld.playerX >= x + 3, start.x);
      } finally {
        if(pad) {
          try { padHold = await page.evaluate(() => window.releaseFleeEast()); }
          finally {
            issuedAt = undefined;
            const body = JSON.stringify({chaseAtHold, start, ...padHold, packets, omitted});
            console.log('Controller flee first hold', body);
            await info.attach('controller-flee-first-hold', {body, contentType:'application/json'});
          }
        }
        else if(cdp) await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
        else await page.keyboard.up('ArrowRight');
      }
      if (pad) expect(padHold.eastSamples, 'connected pad sampled east during the hold').toBeGreaterThan(0);
      // The mock attempts another chase step every 250ms. Leave time for multiple attempts.
      const fled=await page.evaluate(()=>window.jameraWorld.playerX);
      await page.waitForTimeout(1000);
      expect(await page.evaluate(()=>window.jameraWorld.playerX)).toBeGreaterThanOrEqual(fled);
      expect(modes.at(-1)).toBe(0);
      await expect(page.locator('.combat-modes [data-role=chase]')).toHaveAttribute('title',/off/i);
      await choose('Wolf');
      await expect.poll(()=>attacks.at(-1)).toBe(wolf);
      await expect.poll(()=>modes.at(-1)).toBe(1);
      if (pad) {
        await press(page,10);
        try {await expect.poll(()=>attacks.at(-1)).toBe(0);}
        finally {await press(page,10,false);}
      } else await choose('Wolf');
      await expect.poll(()=>attacks.at(-1)).toBe(0);
      expect(modes.at(-1)).toBe(0);

    });
  });
}

test('Target next ends when the monster dies until automatic targeting is explicitly enabled',async ({page}) => {
  const attacks=[];
  page.on('websocket',socket=>socket.on('framesent',({payload})=>{
    if (Buffer.isBuffer(payload) && payload[2]===0xa1) attacks.push(payload.readUInt32LE(3));
  }));
  await page.addInitScript(fakeController);
  for (const [file,body] of Object.entries(mockAssets)) await page.route('**/assets/760/'+file,r=>r.fulfill({body}));
  await page.goto('/jamera.html?tv=1&autologin=0&telemetry=0&proxy=ws://127.0.0.1:18090');
  await page.getByLabel('Account number').fill('1');
  await page.getByLabel('Password',{exact:true}).fill('mock');
  await page.getByRole('button',{name:'Log in'}).click();
  await page.getByRole('button',{name:/Trinity/}).click();
  await page.locator('.game-menu-btn').click();
  await page.getByRole('button',{name:'Chat',exact:true}).click();
  await page.locator('.full-chat-input-row input').fill('fixture target loss');
  await page.locator('.full-chat-input-row button').click();
  await page.locator('.full-chat-close').click();
  await tap(page,11);
  await tapStick(page,10);
  await page.waitForFunction(()=>window.jameraWorld.getCreature(0x40000001)?.health===0);
  await page.waitForTimeout(1100);
  expect(attacks).toEqual([rat]);
  await page.locator('.game-menu-btn').click();
  await page.getByRole('button',{name:'Settings',exact:true}).click();
  const automatic=page.getByRole('switch',{name:'Keep attacking the nearest monster'});
  await expect(automatic).toHaveAttribute('aria-checked','false');
  await automatic.click();
  await expect.poll(()=>attacks).toContain(wolf);
});
