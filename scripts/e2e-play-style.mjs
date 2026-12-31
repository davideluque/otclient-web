import {expect, test} from '@playwright/test';
import {mockAssets} from './mock-assets.mjs';
import {fakeController, openMenu, tap} from './controller-flow.mjs';

/** What each fixed choice shows: the controller's look, and the joystick on the screen. */
const CHOICES = {Controller:[true,false], 'Keyboard and mouse':[false,false], Phone:[false,true], 'Phone with controller':[true,true]};

/** What a player sees now, and how large it is. */
const look = page => page.evaluate(() => {
  const probe = document.body.appendChild(document.createElement('div'));
  probe.style.cssText = 'position:fixed;visibility:hidden;width:calc(100*var(--gp-u));height:calc(100*var(--px))';
  const unit = probe.getBoundingClientRect(), hud = document.querySelector('.hud').getBoundingClientRect();
  probe.remove();
  const seen = selector => {
    const el = document.querySelector(selector), box = el?.getBoundingClientRect(), style = el && getComputedStyle(el);
    return !!el && box.width > 0 && box.height > 0 && style.visibility === 'visible' && Number(style.opacity) > 0;
  };
  return {pad: document.documentElement.classList.contains('pad-input'), controllerButtons: seen('.controller-hud'), joystick: seen('.joystick'),
    uiSize: document.documentElement.dataset.uiSize,
    size: [unit.width,unit.height,hud.left,hud.top,hud.width,hud.height].map(Math.round)};
});
/** The input really in use, whatever the screen shows. With Automatic the screen itself tells it. */
const inUse = page => page.evaluate(() => {
  const {dataset, classList} = document.documentElement;
  return dataset.padUsed === undefined ? classList.contains('pad-input') : dataset.padUsed === '1';
});
const arrived = (page, pad, name) => expect.poll(() => inUse(page),{message:name + ' arrived'}).toBe(pad);

async function stick(page, x) {
  const set = value => page.evaluate(([axis,v]) => { window.testPad.axes[axis] = v; },[x,value]);
  await set(1);
  await arrived(page,true,'stick ' + x);
  await set(0);
}
const button = page => tap(page,4);
const mouseMoves = page => expect(async () => { // Only a clear movement within a moment counts.
  await page.mouse.move(700,500);
  await page.mouse.move(900,600,{steps:4});
  expect(await inUse(page)).toBe(false);
}).toPass();

/** The controller and something else in turn, so that each one has to change what is in use. */
const COMPUTER = [['a button',true,button], ['mouse movement',false,mouseMoves], ['the left stick',true,page => stick(page,0)],
  ['a mouse click',false,page => page.mouse.click(5,1000)], ['the right stick',true,page => stick(page,2)],
  ['a key',false,page => page.keyboard.press('ArrowLeft')], ['a button again',true,button], ['the wheel',false,page => page.mouse.wheel(0,10)]];
const TOUCH = [['a button',true,button], ['a finger',false,page => page.touchscreen.tap(400,8)], ['the left stick',true,page => stick(page,0)],
  ['a finger again',false,page => page.touchscreen.tap(400,8)], ['the right stick',true,page => stick(page,2)], ['a key',false,page => page.keyboard.press('ArrowLeft')]];

for (const [name, options, inputs] of [
  ['a computer', {viewport:{width:1920,height:1080}}, COMPUTER],
  ['a touch screen', {viewport:{width:915,height:412},hasTouch:true,isMobile:true}, TOUCH],
]) test.describe(name, () => {
  test.use(options);
  test('each way of playing keeps its size and a fixed choice wins over every input', async ({page},info) => {
    test.slow();
    await page.addInitScript(fakeController);
    await page.addInitScript(() => localStorage.setItem('otclient.display.size','large'));
    for (const [file,body] of Object.entries(mockAssets)) await page.route('**/assets/760/' + file,r => r.fulfill({body}));
    await page.goto('/play.html?autologin=0&telemetry=0&proxy=ws://127.0.0.1:18090');
    await page.getByLabel('Account number',{exact:true}).fill('1');
    await page.getByLabel('Password',{exact:true}).fill('1');
    await page.getByRole('button',{name:'Log in'}).click();
    await page.getByRole('button',{name:/Trinity/}).click();
    await expect(page.locator('.hud')).toBeVisible();
    await page.waitForFunction(() => window.jameraWorld?.playerCreatureId);
    // Automatic follows each input: this is what the fixed choices are compared with.
    // A small screen shows its joystick until a controller is used, and has no choice of size.
    const phone = !!options.hasTouch, uiSize = phone ? undefined : 'large', sizes = {};
    for (const [input,pad,use] of inputs) {
      await use(page);
      await arrived(page,pad,input);
      const expected = {pad,controllerButtons:pad,joystick:phone && !pad,uiSize};
      await expect.poll(() => look(page),{message:'Automatic after ' + input}).toMatchObject(expected);
      sizes[pad] ??= (await look(page)).size;
      await expect.poll(() => look(page),{message:input}).toEqual({...expected,size:sizes[pad]});
      await page.screenshot({path:info.outputPath(input + '.png')});
    }
    for (const [choice,[pad,stickShown]] of Object.entries(CHOICES)) {
      await openMenu(page);
      await page.getByRole('button',{name:'Settings',exact:true}).click();
      const settings = page.locator('.settings-pane.open');
      await settings.getByRole('tab',{name:'Gameplay'}).click();
      // One choice is in view, with a step to either side. Each step counts at once.
      const row = settings.locator('.settings-row',{hasText:'How are you playing?'}), chosen = row.locator('.settings-choice button[aria-pressed=true]');
      const step = row.locator('.settings-step').last();
      for (let i = 0; i < 5 && await chosen.textContent() !== choice; i++) await step.click();
      await expect(chosen).toHaveText(choice);
      await page.evaluate(() => document.querySelector('[aria-label="Close settings"]').click()); // Hidden in the controller's look.
      await expect(settings).toHaveCount(0);
      const expected = {pad,controllerButtons:pad,joystick:stickShown,uiSize,size:sizes[pad]};
      await expect.poll(() => look(page),{message:choice}).toEqual(expected);
      for (const [input,used,use] of inputs) {
        await use(page);
        await arrived(page,used,input);
        await page.evaluate(() => new Promise(done => { requestAnimationFrame(() => requestAnimationFrame(done)); }));
        expect(await look(page),choice + ' after ' + input).toEqual(expected);
      }
    }
    // Both keep the interface units. Only the computer moves the bars into a column.
    expect(sizes.true.slice(0,2)).toEqual(sizes.false.slice(0,2));
    if (phone) expect(sizes.true).toEqual(sizes.false);
  });
});
