import {expect, test} from '@playwright/test';
import {mockAssets} from './mock-assets.mjs';
import {fakeController, tap} from './controller-flow.mjs';

const CROSS = 0, CIRCLE = 1, L1 = 4, OPTIONS = 9, DOWN = 13, RIGHT = 15;
const NAME = 'DualSense Wireless Controller';
const popup = page => page.locator('.gp-popup');
const isFull = page => page.evaluate(() => !!document.fullscreenElement);

/** `size`: Settings → Display → Interface size. */
async function open(page, size, setup = () => {}) {
  await page.addInitScript(fakeController);
  await page.addInitScript(size => {
    window.testPad.connected = false;
    localStorage.setItem('jamera.display.size',size);
  }, size);
  await page.addInitScript(setup);
  for (const [file,body] of Object.entries(mockAssets)) await page.route('**/assets/760/' + file,r => r.fulfill({body}));
  await page.goto('/jamera.html?autologin=0&telemetry=0&proxy=ws://127.0.0.1:18090');
  await expect(page.getByRole('button',{name:'Log in'})).toBeVisible();
}
async function enter(page) {
  await page.getByLabel('Account number',{exact:true}).fill('1');
  await page.getByLabel('Password',{exact:true}).fill('1');
  await page.getByRole('button',{name:'Log in'}).click();
  await page.getByRole('button',{name:/Trinity/}).click();
  await expect(page.locator('.hud')).toBeVisible();
}
/** What the browser does at the first press of a controller. */
async function connect(page) {
  await page.evaluate(index => {
    const pad = window.testPad;
    pad.connected = true;
    pad.buttons[index].pressed = true; pad.buttons[index].value = 1;
    const event = new Event('gamepadconnected');
    Object.defineProperty(event,'gamepad',{value:pad});
    window.dispatchEvent(event);
    pad.buttons[index].pressed = false; pad.buttons[index].value = 0; // Too short for the game to act on it.
  }, L1);
  await expect(page.locator('html.pad-input')).toHaveCount(1);
}
const disconnect = page => page.evaluate(() => { window.testPad.connected = false; });

const PARTS = {
  login: '.jamera-login > h1,.login-panel,.login-panel input,.login-panel form button,.login-corner,.login-corner > .gp-button',
  game: '.hud,.hud-facts,.minimap,.chat-glance-stack,.game-menu-btn,.combat-pad,.controller-hud,.controller-hud li,.chat-open-btn',
};
const look = (page, where) => page.evaluate(parts => Array.from(document.querySelectorAll(parts)).map(el => {
  const { x, y, width, height } = el.getBoundingClientRect();
  return { name: el.classList[0] || el.tagName, x, y, width, height, shown: width > 0 && getComputedStyle(el).visibility === 'visible' };
}).filter(box => box.shown), PARTS[where]);
/** Once a pressed button has let go and panels are laid out. */
async function boxes(page, where) {
  for (let last = null;;) {
    await page.evaluate(() => Promise.allSettled(document.getAnimations().filter(a => a instanceof CSSTransition).map(a => a.finished)));
    const now = await look(page,where);
    if (JSON.stringify(now) === last) return now;
    last = JSON.stringify(now);
    await page.waitForTimeout(150);
  }
}
/** It covers none of these, and a click goes through it. */
async function standsAside(page, covered, info, picture) {
  const note = await popup(page).boundingBox(), {width, height} = page.viewportSize();
  expect(note.x + note.width).toBeLessThanOrEqual(width);
  expect(note.y + note.height).toBeLessThanOrEqual(height);
  // The player's character, with its name, in the middle of the game.
  const character = {name:'character', x:width / 2 - height * .06, y:height * .33, width:height * .12, height:height * .2};
  // The chat at the bottom left, with as many lines as it can show.
  const chat = await page.evaluate(() => {
    const stack = document.querySelector('.tv-layout .chat-glance-stack');
    if (!stack) return [];
    const {x, bottom, width} = stack.getBoundingClientRect(), height = parseFloat(getComputedStyle(stack).maxHeight);
    return [{name:'full chat', x, y:bottom - height, width, height}];
  });
  for (const box of [...covered,character,...chat]) {
    const apart = box.x >= note.x + note.width || note.x >= box.x + box.width || box.y >= note.y + note.height || note.y >= box.y + box.height;
    expect(apart, box.name + ' is clear of the popup').toBe(true);
  }
  expect(await page.evaluate(([x, y]) => !!document.elementFromPoint(x, y)?.closest('.gp-popup'), [note.x + note.width / 2, note.y + note.height / 2])).toBe(false);
  await page.waitForTimeout(250); // It fades in.
  const path = info.outputPath(picture + '.png');
  await page.screenshot({path});
  await info.attach(picture, {path, contentType:'image/png'});
  return note;
}

for (const [width, height] of [[1280,720], [1920,1080]]) for (const size of ['small', 'medium', 'large']) for (const where of ['login', 'game']) {
  test('the controller popup moves and covers nothing: ' + [where, size, width].join(' '), async ({page}, info) => {
    await page.setViewportSize({width,height});
    await open(page,size);
    if (where === 'game') {
      await enter(page);
      await expect(page.locator('.chat-glance-msg').first()).toBeVisible();
    }
    const shot = kind => ['popup', where, kind, size, width].join('-');
    await page.evaluate(() => document.fonts.ready);
    const before = await boxes(page,where);
    expect(before.length).toBeGreaterThan(1);
    await connect(page);
    await expect(popup(page)).toHaveText(NAME + ' connected');
    if (where === 'game') await expect(page.locator('.controller-hud')).toBeVisible();
    // The controller's own things are on the screen now: they stay as they are when the popup goes.
    const connected = await boxes(page,where);
    const at = await standsAside(page,connected,info,shot('connected'));
    if (where === 'game') expect(at.x,'in line with the large bars').toBeCloseTo((await page.locator('.hud').boundingBox()).x,0);
    if (where === 'login') expect(connected).toEqual(before);
    await expect(popup(page)).toHaveCount(0);
    expect(await boxes(page,where)).toEqual(connected);

    // From the mouse back to the controller is no news.
    await page.mouse.move(600,300); await page.mouse.move(900,500,{steps:4});
    await expect(page.locator('html.pad-input')).toHaveCount(0);
    await tap(page,OPTIONS);
    await expect(page.locator('html.pad-input')).toHaveCount(1);
    if (where === 'game') {
      await expect(page.locator('.game-menu-pane.open')).toHaveCount(1);
      await tap(page,OPTIONS);
      await expect(page.locator('.game-menu-pane.open')).toHaveCount(0);
    }
    await expect(popup(page)).toHaveCount(0);

    await disconnect(page);
    await expect(popup(page)).toHaveText(NAME + ' disconnectedConnect it again and press a button, or go on with mouse and keyboard.');
    expect(await boxes(page,where)).toEqual(before);
    await standsAside(page,before,info,shot('disconnected'));
    await expect(popup(page)).toHaveCount(0,{timeout:10_000});
    expect(await boxes(page,where)).toEqual(before);
  });
}

for (const [width, height] of [[960,540], [1100,700]]) test('the popup leaves the character in view at Large in a window of ' + width, async ({page}) => {
  await page.setViewportSize({width,height});
  await open(page,'large');
  await enter(page);
  await connect(page);
  await expect(popup(page)).toHaveText(NAME + ' connected');
  await disconnect(page);
  await expect(popup(page)).toContainText('disconnected');
  const note = await popup(page).boundingBox(), facts = await page.locator('.hud-facts').boundingBox();
  expect(note.x + note.width).toBeLessThanOrEqual(width / 2 - height * .06);
  expect(note.y).toBeGreaterThanOrEqual(facts.y + facts.height);
});

test('the popup leaves the character and the bars in view on a phone', async ({page}) => {
  const [width, height] = [844,390];
  await page.setViewportSize({width,height});
  await open(page,'medium');
  await enter(page);
  await connect(page);
  await expect(popup(page)).toHaveText(NAME + ' connected');
  const note = await popup(page).boundingBox(), bars = await page.locator('.hud').boundingBox();
  expect(note.x + note.width).toBeLessThanOrEqual(width);
  expect(note.x).toBeGreaterThanOrEqual(bars.x + bars.width);
  expect(note.y + note.height).toBeLessThanOrEqual(height * .33);
  // Without the controller the menu button is back.
  for (const view of [{width,height}, {width:390,height:844}]) {
    await page.setViewportSize(view);
    await tap(page,CIRCLE);
    await expect(page.locator('html.pad-input')).toHaveCount(1);
    await disconnect(page);
    await expect(popup(page)).toContainText('disconnected');
    const gone = await popup(page).boundingBox(), menu = await page.locator('.game-menu-btn').boundingBox();
    // Upright the button is at the bottom, below the popup.
    expect(gone.x + gone.width <= menu.x || gone.y >= menu.y + menu.height || gone.y + gone.height <= menu.y).toBe(true);
    await page.evaluate(() => { window.testPad.connected = true; });
  }
});

test('the popup leaves the skills and a battle list at the left in view', async ({page}) => {
  await page.setViewportSize({width:1280,height:720});
  await page.addInitScript(() => localStorage.setItem('jamera.battle.side','left'));
  await open(page,'large');
  // It starts on the login page and is still there in the game.
  await connect(page);
  await enter(page);
  // The box of the bars is wider than what it shows: look at each part without parts of its own.
  const apart = async selector => expect(await page.locator(selector).first().evaluate(el => {
    const a = document.querySelector('.gp-popup').getBoundingClientRect();
    const parts = el.matches('.hud') ? [...el.querySelectorAll('*')].filter(part => !part.childElementCount) : [el];
    return parts.map(part => part.getBoundingClientRect()).filter(b => b.width && b.height
      && a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom).length;
  }), selector).toBe(0);
  const menu = page.locator('.game-menu-pane.open');
  for (const names of [['Battle'], ['Character','Skills']]) {
    await tap(page,OPTIONS);
    for (const name of names) await menu.getByRole('button',{name,exact:true}).evaluate(el => el.click());
    await disconnect(page);
    await expect(popup(page)).toContainText('disconnected');
    for (const part of ['.hud','.minimap',names[0] === 'Battle' ? '.battle-list' : '.skill-pane']) await apart(part);
    await page.evaluate(() => { window.testPad.connected = true; });
    await tap(page,CIRCLE);
  }
});

test('the popup leaves what is selected alone, and another controller is named', async ({page}) => {
  await page.emulateMedia({reducedMotion:'reduce'});
  await open(page,'small');
  await connect(page);
  await tap(page,DOWN);
  await expect(popup(page)).toBeVisible();
  expect(await popup(page).evaluate(el => getComputedStyle(el).animationName)).toBe('none');
  expect(await page.evaluate(() => document.activeElement.getAttribute('aria-label'))).toBe('Edit Password');
  await page.evaluate(() => { window.testPad.id = '<b>Xbox</b> Wireless Controller (STANDARD GAMEPAD Vendor: 045e Product: 0b13)'; });
  await expect(popup(page)).toHaveText('<b>Xbox</b> Wireless Controller connected');
});

/** Selects Full screen in the corner of the login page with the controller, and presses it. */
async function pressFullScreen(page) {
  await connect(page);
  await tap(page,DOWN); await tap(page,RIGHT);
  for (let i = 0; i < 3 && !await page.evaluate(() => /full screen/i.test(document.activeElement.textContent)); i++) await tap(page,RIGHT);
  expect(await page.evaluate(() => document.activeElement.textContent)).toBe('Full screen');
  await tap(page,CROSS);
}

test('Full screen with the controller: a browser that wants a click gets no request, and the popup says what to do', async ({page}, info) => {
  await page.setViewportSize({width:1280,height:720});
  await open(page,'small',() => {
    // Safari's engine: a press on a controller is no user activation.
    window.wantsClick = true; window.fullScreenAsked = 0;
    const own = navigator.userActivation;
    Object.defineProperty(navigator,'userActivation',{value:{get isActive() { return !window.wantsClick && own.isActive; }}});
    const ask = Element.prototype.requestFullscreen;
    Element.prototype.requestFullscreen = function (options) { window.fullScreenAsked++; return ask.call(this,options); };
  });
  const before = await boxes(page,'login');
  await pressFullScreen(page);
  await expect(popup(page)).toHaveText(/Click Full screen with the mouse, or press F11/);
  expect(await page.evaluate(() => window.fullScreenAsked)).toBe(0);
  await standsAside(page,before,info,'popup-login-full-screen-small-1280');
  // The mouse does it, and the controller can leave.
  await page.evaluate(() => { window.wantsClick = false; });
  await page.getByRole('button',{name:'Full screen',exact:true}).click();
  await expect.poll(() => isFull(page)).toBe(true);
  await page.evaluate(() => { window.wantsClick = true; });
  await tap(page,CROSS); // Takes over from the mouse, and presses nothing.
  expect(await isFull(page)).toBe(true);
  await tap(page,RIGHT);
  for (let i = 0; i < 3 && !await page.evaluate(() => document.activeElement.textContent === 'Leave full screen'); i++) await tap(page,RIGHT);
  await tap(page,CROSS);
  await expect.poll(() => isFull(page)).toBe(false);
});

test('Full screen with the controller works where the browser takes its press for a click', async ({page}) => {
  await open(page,'small');
  await pressFullScreen(page);
  await expect.poll(() => isFull(page)).toBe(true);
  await expect(popup(page)).not.toHaveText(/F11/);
  await enter(page);
  await tap(page,CIRCLE); await tap(page,OPTIONS);
  await expect(page.locator('.game-menu-pane.open')).toBeVisible();
});
