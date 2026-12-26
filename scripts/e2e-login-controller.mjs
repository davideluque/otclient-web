import {expect, test} from '@playwright/test';
import {mockAssets} from './mock-assets.mjs';
import {fakeController, tap} from './controller-flow.mjs';

const CROSS = 0, UP = 12, DOWN = 13, LEFT = 14, RIGHT = 15;
const isFull = page => page.evaluate(() => !!document.fullscreenElement);
/** What the controller has selected. */
const selected = (page, name) => expect.poll(() => page.evaluate(() => {
  const el = document.activeElement;
  return el === document.body ? '' : el?.getAttribute('aria-label') || el?.textContent.trim() || '';
})).toBe(name);

/** The login page before the browser has told it about any controller. */
async function openLogin(page, connected = false) {
  await page.addInitScript(fakeController);
  await page.addInitScript(on => { window.testPad.connected = on; }, connected);
  for (const [file,body] of Object.entries(mockAssets)) await page.route('**/assets/760/' + file,r => r.fulfill({body}));
  await page.goto('/jamera.html?autologin=0&telemetry=0&proxy=ws://127.0.0.1:18090');
  await expect(page.getByRole('button',{name:'Full screen',exact:true})).toBeVisible();
}
/** What the browser does at the first press: the controller is there, with that button down. */
async function firstPress(page, button) {
  await page.evaluate(index => {
    const pad = window.testPad;
    pad.connected = true;
    pad.buttons[index].pressed = true; pad.buttons[index].value = 1;
    const event = new Event('gamepadconnected');
    Object.defineProperty(event,'gamepad',{value:pad});
    window.dispatchEvent(event);
  }, button);
  await expect(page.locator('html.pad-input')).toHaveCount(1);
  await page.evaluate(index => { const b = window.testPad.buttons[index]; b.pressed = false; b.value = 0; }, button);
}
async function clickFullScreen(page) {
  await page.getByRole('button',{name:'Full screen',exact:true}).click();
  await expect(page.getByRole('button',{name:'Leave full screen',exact:true})).toBeVisible();
}
/** Down and up through the form. */
async function walkForm(page) {
  await selected(page,'Edit Account number');
  await tap(page,DOWN); await selected(page,'Edit Password');
  await tap(page,DOWN); await selected(page,'Log in');
  await tap(page,UP); await selected(page,'Edit Password');
}

for (const [width, height] of [[1280,720], [1920,1080]]) {
  test('controller on the login page: after a click on Full screen at ' + width, async ({page}) => {
    await page.setViewportSize({width,height});
    await openLogin(page);
    await clickFullScreen(page);
    await firstPress(page,DOWN);
    await walkForm(page);
    // The corner beside the form can be reached, and left again both ways.
    for (const way of [UP, DOWN]) {
      await tap(page,DOWN); await selected(page,'Log in');
      await tap(page,RIGHT);
      expect(await page.evaluate(() => !!document.activeElement.closest('.login-corner'))).toBe(true);
      await tap(page,way); await selected(page,'Edit Account number');
      await tap(page,DOWN); await selected(page,'Edit Password');
    }
    expect(await isFull(page)).toBe(true);
  });
}

test('controller on the login page: in use before and after a click on Full screen', async ({page}) => {
  await openLogin(page);
  await firstPress(page,DOWN);
  await walkForm(page);
  await clickFullScreen(page);
  // The press that takes over from the mouse shows what is selected. It does not press the clicked button again.
  await tap(page,CROSS);
  await walkForm(page);
  expect(await isFull(page)).toBe(true);
});

test('controller on the login page: after a click that selects nothing, as in Safari', async ({page}) => {
  await openLogin(page);
  await firstPress(page,DOWN);
  await clickFullScreen(page);
  await page.evaluate(() => document.activeElement.blur());
  // Only shows where the panel starts: no on-screen keyboard yet.
  await tap(page,CROSS);
  await expect(page.locator('.pad-keyboard')).toHaveCount(0);
  await walkForm(page);
  expect(await isFull(page)).toBe(true);
});

test('controller on the login page: switched on after typing with the keyboard', async ({page}) => {
  await openLogin(page);
  await page.getByLabel('Account number',{exact:true}).fill('1');
  await firstPress(page,DOWN);
  await tap(page,DOWN); await selected(page,'Edit Password');
  await page.evaluate(() => { window.testPad.connected = false; });
  await expect(page.locator('html.pad-input')).toHaveCount(0);
  await firstPress(page,LEFT);
  await tap(page,DOWN); await selected(page,'Log in');
});

test('controller on the login page: announced before the game was loaded', async ({page}) => {
  await openLogin(page,true);
  await expect(page.locator('html.pad-active')).toHaveCount(1);
  await tap(page,DOWN);
  await walkForm(page);
});

test('controller on the login page: the window has the focus again without saying so', async ({page}) => {
  await openLogin(page);
  await firstPress(page,DOWN);
  await selected(page,'Edit Account number');
  // Going to full screen can move the page to another window: it hears that it lost the focus, and nothing after that.
  await page.evaluate(() => window.dispatchEvent(new Event('blur')));
  await tap(page,DOWN); await selected(page,'Edit Password');
});
