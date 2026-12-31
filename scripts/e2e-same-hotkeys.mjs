import {expect, test} from '@playwright/test';
import {mockAssets} from './mock-assets.mjs';
import {fakeController, press, saveHotkeys} from './controller-flow.mjs';

/** The hotkeys on the screen, whatever they are for: which one is where, and how large. */
const shown = page => page.evaluate(() => {
  const all = [...document.querySelectorAll('.touch-hotkeys,.controller-hud')].filter(hud => getComputedStyle(hud).display !== 'none' && getComputedStyle(hud).visibility === 'visible');
  return all.map(hud => [...hud.querySelectorAll('ul.on li')].map(li => {
    const box = li.getBoundingClientRect();
    return [li.dataset.key, li.dataset.words, Math.round(box.x), Math.round(box.y), Math.round(box.width)].join(' ');
  }));
});
const names = page => page.locator('.controller-hud,.touch-hotkeys').filter({visible:true}).locator('ul.on .pad-key').allTextContents();

const onPad = slots => slots.map(slot => slot.replace('r2 utani hur ', 'r2 action:attack '));
const SPELLS = ['exori vis','exura vita','utevo lux','exana pox','utamo vita','utani hur','exura',...Array(17).fill('')];
/** In the game, with a controller that is still switched off. */
async function play(page, query = '') {
  await page.addInitScript(fakeController);
  await page.addInitScript(saveHotkeys, {words:SPELLS});
  await page.addInitScript(() => { window.testPad.connected = false; });
  for (const [name,body] of Object.entries(mockAssets)) await page.route('**/assets/760/' + name,r => r.fulfill({body}));
  await page.goto('/play.html?' + query + 'autologin=0&telemetry=0&proxy=ws://127.0.0.1:18090');
  await page.getByLabel('Account number',{exact:true}).fill('1');
  await page.getByLabel('Password',{exact:true}).fill('1');
  await page.getByRole('button',{name:'Log in'}).click();
  await page.getByRole('button',{name:/Trinity/}).click();
  await page.waitForFunction(() => window.jameraWorld?.playerCreatureId && !document.querySelector('.login-backdrop'));
  await expect(page.locator('.action-bar:visible,.touch-hotkeys:visible')).toHaveCount(1);
}
/** Uses the controller. The browser tells the page about it only now, with the button down. */
async function usePad(page) {
  await page.evaluate(() => {
    Object.assign(window.testPad.buttons[13],{pressed:true,value:1});
    if (window.testPad.connected) return;
    window.testPad.connected = true;
    window.dispatchEvent(Object.assign(new Event('gamepadconnected'),{gamepad:window.testPad}));
  });
  await expect(page.locator('html')).toHaveClass(/pad-input/);
  await press(page,13,false);
}

const castSix = page => expect.poll(() => page.evaluate(() => window.mockReplies.messages.some(m => m.endsWith('utani hur')))).toBe(true);

test('the keyboard keeps its sixth spell when the controller takes over and hands it back', async ({page}) => {
  await play(page,'tv=0&');
  const html = page.locator('html'), bar = page.locator('.action-bar');
  const words = () => bar.locator('[data-key]').evaluateAll(all => all.map(button => button.dataset.words));
  const first = await words();
  expect(first.slice(0,6)).toEqual([SPELLS[0],SPELLS[2],SPELLS[3],SPELLS[1],SPELLS[4],SPELLS[5]]);
  expect(await bar.locator('.pad-key').allTextContents()).toEqual(['1','2','3','4','5','6','⇧1','⇧2','⇧3','⇧4','⇧5','⇧6']);

  // The keyboard is on another set when the controller comes.
  await page.keyboard.press('r');
  await expect.poll(words).toEqual([...first.slice(6),...first.slice(6)]);
  await usePad(page);
  await expect(bar).toBeHidden();
  const pad = page.locator('.controller-hud ul.on li');
  await expect.poll(() => pad.evaluateAll(all => all.map(slot => slot.dataset.words))).toEqual([...SPELLS.slice(0,5),'action:attack']);
  expect(await names(page)).toEqual(['✕','○','□','△','R1','R2']);

  // A set that is only held on the controller is over with it, too.
  await press(page,4);
  await expect.poll(async () => (await shown(page))[0][0]).toMatch(/^cross exura /);
  await press(page,4,false);
  await page.keyboard.press('ArrowLeft');
  await expect(html).not.toHaveClass(/pad-input/);
  await expect(bar).toBeVisible();
  await expect.poll(words).toEqual(first);
  expect(await shown(page)).toEqual([]);
  await page.keyboard.press('6');
  await castSix(page);
});

test.describe('on a phone', () => {
  test.use({hasTouch:true,isMobile:true,viewport:{width:844,height:390}});
  test('the controller keeps its layout and hands the ring back at every size', async ({page}) => {
    await play(page);
    for (const [width,height] of [[844,390],[390,844],[320,640],[1180,820]]) {
      await page.setViewportSize({width,height});
      await page.touchscreen.tap(5,5);
      await expect(page.locator('html')).not.toHaveClass(/pad-input/);
      const [finger] = await shown(page);
      expect(finger[5]).toMatch(/^r2 utani hur /);
      if (width === 390) {
        await page.locator('.touch-hotkeys ul.on [data-key=r2]').tap();
        await castSix(page);
      }
      await usePad(page);
      const u = width === 320 ? .565 : .64;
      const places = [[96,177,88],[170,103,88],[22,103,88],[96,29,88],[5,17,78],[202,17,78]];
      const pad = onPad(finger).map((slot,i) => {
        const [x,y,size] = places[i];
        const box = [width - 8 - (286-x)*u, height - 12 - (282-y)*u, size*u];
        return slot.replace(/\d+ \d+ \d+$/,box.map(Math.round).join(' '));
      });
      await expect.poll(() => shown(page),{message:width + ' x ' + height}).toEqual([pad]);
      await page.touchscreen.tap(5,5);
      await expect.poll(() => shown(page)).toEqual([finger]);
    }
  });
});
