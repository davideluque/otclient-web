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

// #980: a browser also announces a controller when a stick is more than half way.
const hold = (page, x, y) => page.evaluate(([x, y]) => new Promise(done => {
  window.testPad.axes[0] = x; window.testPad.axes[1] = y;
  requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(done)));
}), [x, y]);
/** One short push. It ends inside the page, so a slow test cannot turn it into a held one. */
const push = (page, y) => page.evaluate(y => new Promise(done => {
  window.testPad.axes[1] = y;
  requestAnimationFrame(() => requestAnimationFrame(() => {
    window.testPad.axes[1] = 0;
    requestAnimationFrame(() => requestAnimationFrame(done));
  }));
}), y);
/** What the browser does: the controller is there, as it is at that moment. `y`: its stick, let go at once or not. */
const announce = (page, y, letGo) => page.evaluate(([y, letGo]) => {
  window.testPad.connected = true;
  if (y) window.testPad.axes[1] = y;
  const event = new Event('gamepadconnected');
  Object.defineProperty(event,'gamepad',{value:window.testPad});
  window.dispatchEvent(event);
  if (letGo) window.testPad.axes[1] = 0;
}, [y, letGo]);
async function beingRead(page) {
  await expect(page.locator('html.pad-active')).toHaveCount(1);
  const polls = await page.evaluate(() => window.padPolls);
  await expect.poll(() => page.evaluate(() => window.padPolls)).toBeGreaterThan(polls + 5);
}
const highlight = button => button.evaluate(el => getComputedStyle(el).backgroundColor);

for (const full of [false, true]) for (const [name, start] of [
  ['announced by its push, which is over before the game has loaded', page => announce(page,1,true)],
  ['announced by its push, which goes on', async page => { await announce(page,1,false); await beingRead(page); await hold(page,0,0); }],
  ['of a controller that was announced at rest', async page => { await announce(page,0,false); await beingRead(page); await push(page,1); }],
  ['of a controller that is on when the page loads', async page => { await beingRead(page); await push(page,1); }],
]) {
  test(`controller on the login page: the stick is the very first touch, ${name}, ${full ? 'after' : 'without'} a click on Full screen`, async ({page}) => {
    await openLogin(page,name.endsWith('page loads'));
    if (full) await clickFullScreen(page);
    await start(page);
    await selected(page,'Edit Account number');
    await expect(page.locator('.login-panel')).toContainText('Select');
    await push(page,1); await selected(page,'Edit Password');
    await push(page,-1); await selected(page,'Edit Account number');
    expect(await isFull(page)).toBe(full);
  });
}

for (const already of [false, true]) {
  test(`controller on the login page: a stick that only drifts, ${already ? 'on when the page loads' : 'connected later'}, leaves mouse and keyboard in charge`, async ({page}) => {
    await openLogin(page,already);
    await hold(page,.15,.1);
    if (!already) await announce(page,0,false);
    await beingRead(page);
    const account = page.getByLabel('Account number',{exact:true});
    await account.click();
    // Before each key is typed: typing itself gives the page back to the keyboard.
    for (const [x, y] of [[.3,.2],[-.1,.45],[.45,-.45],[.2,0]]) {
      await hold(page,x,y);
      await expect(page.locator('html.pad-input')).toHaveCount(0);
      await expect(account).toBeFocused();
      await page.keyboard.type('7');
    }
    await expect(account).toHaveValue('7777');
    await expect(page.locator('.login-panel')).not.toContainText('Select');
  });
}

test('controller on the login page: a mouse resting on a button lights it up only while the mouse is in use', async ({page}) => {
  await openLogin(page);
  const button = page.locator('.login-corner').getByRole('button',{name:/full screen/i});
  const rest = await highlight(button);
  await clickFullScreen(page); // The pointer stays there.
  await firstPress(page,DOWN);
  await selected(page,'Edit Account number');
  await expect.poll(() => highlight(button)).toBe(rest);
  const {x, y, width, height} = await button.boundingBox();
  await page.mouse.move(x + 4,y + height / 2);
  await page.mouse.move(x + width - 4,y + height / 2,{steps:3});
  await expect(page.locator('html.pad-input')).toHaveCount(0);
  await expect.poll(() => highlight(button)).not.toBe(rest);
});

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
