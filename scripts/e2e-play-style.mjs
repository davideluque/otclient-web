import {expect, test} from '@playwright/test';
import {mockAssets} from './mock-assets.mjs';
import {fakeController, tap} from './controller-flow.mjs';

/** What each fixed choice shows: the controller's look, and the joystick on the screen. */
const CHOICES = {controller:[true,false], keyboard:[false,false], phone:[false,true], 'phone-controller':[true,true]};

/** The look and the size of the interface now. */
const look = page => page.evaluate(() => {
  const probe = document.body.appendChild(document.createElement('div'));
  probe.style.cssText = 'position:fixed;visibility:hidden;width:calc(100*var(--gp-u));height:calc(100*var(--px))';
  const unit = probe.getBoundingClientRect(), hud = document.querySelector('.hud').getBoundingClientRect();
  probe.remove();
  const stick = document.querySelector('.joystick,.joystick-zone');
  return {pad: document.documentElement.classList.contains('pad-input'), joystick: !!stick?.getClientRects().length,
    size: [unit.width,unit.height,hud.left,hud.top,hud.width,hud.height].map(Math.round)};
});

test('a fixed way of playing wins in the game over mouse, keys, stick and touch, and never changes the size', async ({page}) => {
  await page.setViewportSize({width:1920,height:1080});
  await page.addInitScript(fakeController);
  for (const [file,body] of Object.entries(mockAssets)) await page.route('**/assets/760/' + file,r => r.fulfill({body}));
  const enter = async style => {
    await page.goto('/jamera.html?autologin=0&telemetry=0&proxy=ws://127.0.0.1:18090');
    await page.evaluate(value => localStorage.setItem('jamera.play.style',value),style);
    await page.reload();
    await page.getByLabel('Account number',{exact:true}).fill('1');
    await page.getByLabel('Password',{exact:true}).fill('1');
    await page.getByRole('button',{name:'Log in'}).click();
    await page.getByRole('button',{name:/Trinity/}).click();
    await expect(page.locator('.hud')).toBeVisible();
    await page.waitForFunction(() => window.jameraWorld?.playerCreatureId);
  };
  const stick = async (axis,value) => {
    await page.evaluate(([i,v]) => { window.testPad.axes[i] = v; },[axis,value]);
    await page.waitForTimeout(150);
  };
  const inputs = {
    'a button': () => tap(page,4),
    'the mouse': async () => { await page.mouse.move(700,500); await page.mouse.move(900,600,{steps:4}); await page.mouse.click(5,1000); },
    'the left stick': async () => { await stick(0,1); await stick(0,0); },
    'a key': () => page.keyboard.press('ArrowLeft'),
    'the right stick': async () => { await stick(2,-1); await stick(2,0); },
    'a finger': () => page.evaluate(() => {
      const at = {bubbles:true,cancelable:true,pointerType:'touch',pointerId:7,isPrimary:true,clientX:5,clientY:1000};
      for (const type of ['pointerdown','pointerup']) document.elementFromPoint(5,1000).dispatchEvent(new PointerEvent(type,at));
    }),
  };
  await enter('automatic');
  const {size} = await look(page);
  for (const [style,[pad,joystick]] of Object.entries(CHOICES)) {
    await enter(style);
    await expect.poll(() => look(page),{message:style}).toEqual({pad,joystick,size});
    for (const [name,use] of Object.entries(inputs)) {
      await use();
      await page.waitForTimeout(200);
      expect(await look(page),style + ' after ' + name).toEqual({pad,joystick,size});
    }
  }
});
