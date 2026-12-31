import {expect, test} from '@playwright/test';
import {mockAssets} from './mock-assets.mjs';
import {fakeController, select, tap} from './controller-flow.mjs';

const CROSS = 0, CIRCLE = 1, L1 = 4, OPTIONS = 9, DOWN = 13, RIGHT = 15;
const NAME = 'DualSense Wireless Controller';
const popup = page => page.locator('.gp-popup');
const isFull = page => page.evaluate(() => !!document.fullscreenElement);

/** `size`: Settings → Display → Interface size. */
async function open(page, size, setup = () => {}) {
  await page.addInitScript(fakeController);
  await page.addInitScript(size => {
    window.testPad.connected = false;
    localStorage.setItem('otclient.display.size',size);
  }, size);
  await page.addInitScript(setup);
  for (const [file,body] of Object.entries(mockAssets)) await page.route('**/assets/760/' + file,r => r.fulfill({body}));
  await page.goto('/play.html?autologin=0&telemetry=0&proxy=ws://127.0.0.1:18090');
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
  // These can change by themselves.
  live: '.controller-hud-notes > *,.controller-r3,.battle-list,.skill-pane,.game-metrics',
  game: '.side:not(.side-inside),.hud,.hud-facts,.minimap,.chat-glance-stack,.game-menu-btn,.combat-pad,.controller-hud,.controller-hud li,.chat-open-btn,.menu-quick-btn,.touch-hotkeys li,.touch-hotkeys > button,.action-bar,.quick-chat.strip,.quick-chat-input-row,.joystick',
};
// Moving windows into the columns and back changes DOM order even when every control is in its old place.
const look = (page, where) => page.evaluate(parts => Array.from(document.querySelectorAll(parts)).map(el => {
  const { x, y, width, height } = el.getBoundingClientRect();
  const name = el.classList.contains('side') ? el.classList[1] : el.classList[0] || el.tagName;
  return { name, x, y, width, height, shown: width > 0 && getComputedStyle(el).visibility === 'visible' };
}).filter(box => box.shown).sort((a,b) => a.name.localeCompare(b.name) || a.y - b.y || a.x - b.x), PARTS[where]);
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
  const world = await page.evaluate(() => {
    const style = document.documentElement.style;
    return {x:parseFloat(style.getPropertyValue('--player-x')) || innerWidth / 2,
      y:parseFloat(style.getPropertyValue('--world-y')) || 0,
      height:parseFloat(style.getPropertyValue('--world-h') || style.getPropertyValue('--world-bottom')) || innerHeight};
  });
  const character = {name:'character', x:world.x - world.height * .06, y:world.y + world.height * .33, width:world.height * .12, height:world.height * .2};
  // Allow for as many lines as the closed chat can show where it lies over the game.
  const chat = await page.evaluate(() => {
    if (document.querySelector('.quick-chat.strip')) return [];
    const stack = document.querySelector('html:not(.phone-upright) .chat-glance-stack');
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
      await expect(page.locator('.framed .quick-chat.strip')).toBeVisible();
    }
    const shot = kind => ['popup', where, kind, size, width].join('-');
    await page.evaluate(() => document.fonts.ready);
    const before = await boxes(page,where);
    expect(before.length).toBeGreaterThan(1);
    await page.screenshot({path:info.outputPath(shot('rest') + '.png')});
    await connect(page);
    await expect(popup(page)).toHaveText(NAME + ' connected');
    if (where === 'game') await expect(page.locator('.controller-hud')).toBeVisible();
    // The controller's own things are on the screen now: they stay as they are when the popup goes.
    const connected = await boxes(page,where);
    const at = await standsAside(page,[...connected,...await look(page,'live')],info,shot('connected'));
    // At the bottom right (#1004), in the game and before it.
    expect(at.x,'at the right').toBeGreaterThan(width * .35);
    expect(at.y,'at the bottom').toBeGreaterThan(height / 2);
    if (where === 'game') expect(at.x + at.width).toBeLessThanOrEqual((await page.locator('.controller-hud').boundingBox()).x);
    else expect(at.x + at.width,'in line with the corner').toBeCloseTo((await page.locator('.login-corner').boundingBox()).x + (await page.locator('.login-corner').boundingBox()).width,0);
    await expect(popup(page)).toHaveCount(0);
    expect(await boxes(page,where)).toEqual(connected);

    // Each input gets its own layout back, without another notice.
    await page.mouse.move(600,300); await page.mouse.move(900,500,{steps:4});
    await expect(page.locator('html.pad-input')).toHaveCount(0);
    expect(await boxes(page,where)).toEqual(before);
    await page.screenshot({path:info.outputPath(shot('mouse-again') + '.png')});
    await tap(page,OPTIONS);
    await expect(page.locator('html.pad-input')).toHaveCount(1);
    if (where === 'game') {
      await expect(page.locator('.game-menu-pane.open')).toHaveCount(1);
      await tap(page,OPTIONS);
      await expect(page.locator('.game-menu-pane.open')).toHaveCount(0);
    }
    await expect(popup(page)).toHaveCount(0);
    expect(await boxes(page,where)).toEqual(connected);
    await page.screenshot({path:info.outputPath(shot('controller-again') + '.png')});

    await disconnect(page);
    await expect(popup(page)).toHaveText(NAME + ' disconnectedConnect it again and press a button, or go on with mouse and keyboard.');
    expect(await boxes(page,where)).toEqual(before);
    await standsAside(page,before,info,shot('disconnected'));
    await expect(popup(page)).toHaveCount(0,{timeout:10_000});
    expect(await boxes(page,where)).toEqual(before);
    await page.screenshot({path:info.outputPath(shot('closed') + '.png')});
  });
}

for (const [width, height] of [[960,540], [1100,700]]) test('the popup covers nothing at Large in a window of ' + width, async ({page}, info) => {
  await page.setViewportSize({width,height});
  await open(page,'large');
  await enter(page);
  await expect(page.locator('.quick-chat.strip')).toBeVisible();
  await connect(page);
  await expect(popup(page)).toHaveText(NAME + ' connected');
  await standsAside(page,[...await boxes(page,'game'),...await look(page,'live')],info,'popup-connected-window-' + width);
  await disconnect(page);
  await expect(popup(page)).toContainText('disconnected');
  await standsAside(page,[...await boxes(page,'game'),...await look(page,'live')],info,'popup-disconnected-window-' + width);
});

test.describe('on a phone', () => {
  test.use({hasTouch:true, isMobile:true, viewport:{width:844,height:390}});
  for (const [width, height] of [[844,390], [640,360], [390,844], [360,640]]) test('the popup stays clear of the thumbs: ' + width, async ({page}, info) => {
    await page.setViewportSize({width,height});
    await open(page,'medium');
    await enter(page);
    await expect(page.locator('.joystick')).toBeVisible();
    if (!await page.locator('.battle-list').isVisible()) {
      await page.locator('.game-menu-btn').tap();
      await page.locator('.game-menu-pane.open').getByRole('button',{name:'Battle',exact:true}).tap();
    }
    await expect(page.locator('.battle-list')).toBeVisible();
    const clear = async picture => {
      const covered = [...await boxes(page,'game'),...await look(page,'live')];
      const note = await standsAside(page,width > height ? covered : covered.filter(box => box.name !== 'chat-glance-stack'),info,picture + '-' + width);
      expect(note.x).toBeGreaterThanOrEqual(0);
      expect(note.y + note.height).toBeGreaterThan(height * .5);
    };
    await connect(page);
    await expect(popup(page)).toHaveText(NAME + ' connected');
    await clear('popup-phone-connected');
    await disconnect(page);
    await expect(popup(page)).toContainText('disconnected');
    await expect(page.locator('.touch-hotkeys')).toBeVisible();
    await clear('popup-phone-disconnected');
  });
});

for (const side of ['left', 'right']) test('the popup leaves the skills, a battle list and the frame rate in view: ' + side, async ({page}, info) => {
  await page.setViewportSize({width:1280,height:720});
  // Only floating windows have a choice of side. Open each one from the menu below.
  await page.addInitScript(side => {
    localStorage.setItem('otclient.settings.device.fillWorld','true');
    localStorage.setItem('otclient.openWindows','[]');
    localStorage.setItem('otclient.battle.side',side);
    localStorage.setItem('otclient.settings.device.showMetrics','true');
  }, side);
  await open(page,'large');
  // It starts on the login page and is still there in the game.
  await connect(page);
  await enter(page);
  const menu = page.locator('.game-menu-pane.open');
  for (const names of [['Battle'], ['Character','Skills']]) {
    await tap(page,OPTIONS);
    for (const name of names) await menu.getByRole('button',{name,exact:true}).evaluate(el => el.click());
    await disconnect(page);
    await expect(popup(page)).toContainText('disconnected');
    for (const pane of ['.battle-list','.skill-pane'].slice(0,names.length)) await expect(page.locator(pane)).toBeVisible();
    await expect(page.locator('.game-metrics')).toBeVisible();
    await standsAside(page,[...await boxes(page,'game'),...await look(page,'live')],info,['popup',names[0].toLowerCase(),side].join('-'));
    await page.evaluate(() => { window.testPad.connected = true; });
    await tap(page,CIRCLE);
  }
});

test('the popup stands beside the bars while the big chat is open, and R1 at its edge in line with Send', async ({page}, info) => {
  await page.setViewportSize({width:1280,height:720});
  await open(page,'large');
  await enter(page);
  await connect(page);
  await expect(async () => {
    await tap(page,OPTIONS);
    await expect(page.locator('.game-menu-pane.open')).toHaveCount(1,{timeout:1000});
  }).toPass();
  await select(page,'.game-menu-pane.open','Chat');
  const chat = page.locator('.full-chat.open');
  await expect(chat).toBeVisible();
  await expect(popup(page)).toHaveCount(0);
  const right = async part => { const box = await part.boundingBox(); return box.x + box.width; };
  expect(await right(chat.locator('.gp-tabs > button + .gp-key'))).toBeCloseTo(await right(chat.locator('.full-chat-input-row button').last()),0);
  await page.evaluate(() => { window.testPad.id = 'Xbox Wireless Controller (STANDARD GAMEPAD Vendor: 045e Product: 0b13)'; });
  await expect(popup(page)).toHaveText('Xbox Wireless Controller connected');
  await expect(chat).toBeVisible();
  await standsAside(page,[{name:'chat',...await chat.locator('.full-chat-card').boundingBox()},{name:'bars',...await page.locator('.hud').boundingBox()}],info,'popup-big-chat');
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
