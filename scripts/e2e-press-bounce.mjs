import {expect, test} from '@playwright/test';
import {waitForBounces} from './lib/pressBounce.mjs';
import {mockAssets} from './mock-assets.mjs';
import {fakeController, press, tap} from './controller-flow.mjs';

/** Every button answers a press with the same small bounce (#1240): it grows, stays grown while held, and settles back. */
async function enterGame(page, tv) {
  if (tv) await page.addInitScript(fakeController);
  for (const [filename, body] of Object.entries(mockAssets)) await page.route('**/assets/760/' + filename, route => route.fulfill({body}));
  await page.goto('/play.html?tv='+(tv?'1':'0')+'&autologin=0&telemetry=0&proxy=ws://127.0.0.1:18090');
  if (tv) { await expect.poll(() => page.evaluate(() => window.padPolls)).toBeGreaterThan(0); await tap(page,9); }
  await page.getByLabel('Account number',{exact:true}).fill('1');
  await page.getByLabel('Password',{exact:true}).fill('mock');
  await page.getByRole('button',{name:'Log in'}).click();
  await page.getByRole('button',{name:/Trinity/}).click();
  await expect(page.locator('.game-menu-btn')).toBeAttached();
}
const size = locator => locator.evaluate(el => new DOMMatrix(getComputedStyle(el).transform).a);
const moving = locator => locator.evaluate(el => el.getAnimations().length);

/** Held it stays a little larger, let go it is as before. */
async function answers(locator, down, up) {
  const transform = await locator.evaluate(el => getComputedStyle(el).transform);
  await down();
  await expect.poll(() => size(locator)).toBeGreaterThan(1.005);
  await locator.evaluate(el => Promise.all(el.getAnimations().map(a => a.finished)));
  expect(await size(locator)).toBeGreaterThan(1.005);
  await up();
  await expect.poll(() => moving(locator)).toBe(0);
  expect(await size(locator)).toBe(1);
  expect(await locator.evaluate(el => getComputedStyle(el).transform)).toBe(transform);
}

test.describe('with a finger', () => {
  test.use({hasTouch:true, isMobile:true, viewport:{width:390,height:844}});
  test('every button of the phone answers, and two quick taps at the rim both count', async ({page}) => {
    await enterGame(page,false);
    const cdp = await page.context().newCDPSession(page);
    const touch = (type, at) => cdp.send('Input.dispatchTouchEvent',{type, touchPoints: at ? [at] : []});
    // The pencil goes away once the chat is open, which it is upright a moment after the start.
    const buttons = await page.locator('body > button, body > .combat-buttons button, .touch-hotkeys > button:not(.touch-pencil), .touch-hotkeys ul.on li').filter({visible:true}).all();
    expect(buttons.length).toBeGreaterThanOrEqual(10);
    for (const button of buttons) {
      const box = await button.boundingBox(), at = {x: box.x + box.width/2, y: box.y + box.height/2};
      await answers(button, () => touch('touchStart',at), () => touch('touchCancel'));
    }
    const attack = page.locator('.touch-attack'), box = await attack.boundingBox();
    await attack.evaluate(el => { window.presses = 0; el.addEventListener('pointerdown', () => { window.presses++; }); });
    const rim = {x: box.x + 1.5, y: box.y + box.height/2};
    for (let i = 0; i < 6; i++) { await touch('touchStart',rim); await touch('touchEnd'); await page.waitForTimeout(40); }
    expect(await page.evaluate(() => window.presses)).toBe(6);
    await waitForBounces(page);
    expect(await moving(attack)).toBe(0);
    expect(await attack.evaluate(el => getComputedStyle(el).transform)).toBe('none');
    expect(await attack.boundingBox()).toEqual(box);
  });
});

test('the mouse and the keys on a computer get the same answer', async ({page}) => {
  await page.setViewportSize({width:1280,height:800});
  await enterGame(page,false);
  const chase = page.locator('.combat-buttons .chase'), hotkey = page.locator('.touch-hotkeys ul.on li').filter({has:page.locator('img,canvas')}).first();
  for (const button of [chase, hotkey, page.locator('.game-menu-btn')]) {
    await button.hover();
    await answers(button, () => page.mouse.down(), () => page.mouse.up());
    await page.keyboard.press('Escape');
  }
  await page.evaluate(() => {
    window.grown = new Set();
    const plain = Element.prototype.animate;
    Element.prototype.animate = function (...how) { window.grown.add(this); return plain.apply(this,how); };
  });
  await page.keyboard.press('1');
  await expect.poll(() => page.evaluate(() => [...window.grown].some(el => el.closest('.touch-hotkeys')))).toBe(true);
});

test('a controller button grows its hotkey while it is down', async ({page}) => {
  await page.setViewportSize({width:1280,height:720});
  await enterGame(page,true);
  const cross = page.locator('.controller-hud ul.on li[data-key=cross]');
  await expect(cross).toBeVisible();
  await answers(cross, () => press(page,0), () => press(page,0,false));

  // Lift Cross while L1 shows another set. The first set must settle even while hidden.
  const first = page.locator('.controller-hud ul[data-set="0"] li[data-key=cross]');
  await press(page,0);
  await expect.poll(() => size(first)).toBeGreaterThan(1.005);
  await press(page,4);
  await expect(page.locator('.controller-hud')).toHaveAttribute('data-layer','1');
  await press(page,0,false);
  await expect.poll(() => moving(first)).toBe(0);
  expect(await first.evaluate(el => getComputedStyle(el).transform)).toBe('none');
  await press(page,4,false);
});
