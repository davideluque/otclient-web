import {waitForBounces} from './lib/pressBounce.mjs';
import { lettersRead } from './letters-read.mjs';
import {expect, test} from '@playwright/test';
import {mockAssets} from './mock-assets.mjs';
import {fakeController, openMenu, tap} from './controller-flow.mjs';
import {choose as chooseSetting} from './lib/settings.mjs';

const CROSS = 0, CIRCLE = 1, OPTIONS = 9, UP = 12, DOWN = 13, LEFT = 14, RIGHT = 15;
const address = '/play.html?autologin=0&telemetry=0&proxy=ws://127.0.0.1:18090';
const cog = page => page.getByRole('button',{name:'Settings',exact:true});
const panel = page => page.getByRole('dialog',{name:'Settings',exact:true});
const choice = (page, name) => panel(page).getByRole('button',{name,exact:true});
const uiSize = page => page.evaluate(() => document.documentElement.dataset.uiSize);
const selected = (page, text) => expect.poll(() => page.evaluate(() => document.activeElement?.textContent.trim())).toBe(text);

/** A new player on a computer: nothing saved, and no controller yet. */
async function open(page, saved = {}) {
  await page.addInitScript(fakeController);
  await page.addInitScript(values => {
    window.testPad.connected = false;
    if (sessionStorage.getItem('otclient.opened')) return;
    sessionStorage.setItem('otclient.opened','1');
    localStorage.clear();
    for (const key of Object.keys(values)) localStorage.setItem(key,values[key]);
  }, {[lettersRead.name]:lettersRead.value, ...saved});
  for (const [file,body] of Object.entries(mockAssets)) await page.route('**/assets/760/' + file,r => r.fulfill({body}));
  await page.goto(address);
  await expect(cog(page)).toBeVisible();
}
async function takeController(page) {
  await page.evaluate(() => {
    const pad = window.testPad;
    pad.connected = true;
    pad.buttons[13].pressed = true; pad.buttons[13].value = 1;
    const event = new Event('gamepadconnected');
    Object.defineProperty(event,'gamepad',{value:pad});
    window.dispatchEvent(event);
  });
  await expect(page.locator('html.pad-input')).toHaveCount(1);
  await page.evaluate(() => { const b = window.testPad.buttons[13]; b.pressed = false; b.value = 0; });
}
async function takeMouse(page) {
  // Only a clear movement within a moment counts, and a busy machine can stretch that moment.
  await expect(async () => {
    await page.mouse.move(600,300);
    await page.mouse.move(800,330);
    await expect(page.locator('html.pad-input')).toHaveCount(0,{timeout:300});
  }).toPass();
}
/** Where everything is that both the mouse and the controller leave on the screen. */
const places = (page, selectors) => page.evaluate(list => Object.fromEntries(list.flatMap(selector =>
  [...document.querySelectorAll(selector)].map((el, i) => {
    const {x,y,width,height} = el.getBoundingClientRect();
    return [selector + ' ' + i,[x,y,width,height].map(Math.round).join(' ')];
  }))), selectors);
const onLogin = ['.jamera-login > h1','.login-panel','.login-panel input','.login-go .gp-button','.login-corner > .gp-button'];
const inGame = ['.hud','.hud .hp','.hud .num','.minimap','.minimap canvas','.status-bar'];

for (const [width, height] of [[1280,720], [1920,1080]]) for (const size of ['small','medium','large']) {
  test('interface size ' + size + ' at ' + width + ': the bars and map return to their places with each input', async ({page}, info) => {
    const shot = name => page.screenshot({path:info.outputPath([name,size,width].join('-') + '.png')});
    await page.setViewportSize({width,height});
    await open(page,{'otclient.display.size':size});
    await expect.poll(() => uiSize(page)).toBe(size);
    await expect(page.locator('html.tv-layout')).toHaveCount(1);
    const login = await places(page,onLogin);
    await shot('login-mouse');
    await takeController(page);
    await tap(page,DOWN);
    expect(await places(page,onLogin)).toEqual(login);
    await shot('login-controller');
    await takeMouse(page);
    expect(await places(page,onLogin)).toEqual(login);
    await cog(page).click();
    await waitForBounces(page);
    await shot('cog');
    expect(await places(page,onLogin)).toEqual(login);
    await choice(page,'Done').click();

    await page.getByLabel('Account number',{exact:true}).fill('1');
    await page.getByLabel('Password',{exact:true}).fill('1');
    await page.keyboard.press('Enter');
    await page.getByRole('button',{name:/Trinity/}).click();
    await expect(page.locator('.hud')).toBeVisible();
    await expect(page.locator('.quick-chat.strip')).toBeVisible();
    await page.waitForFunction(() => window.jameraPixi?.stage.children.length);
    // The battle list follows the first painted view. The wolf stands four squares south.
    const wolf = await page.evaluate(() => window.jameraPixi.screen.height >= 8 * 32 * window.jameraPixi.stage.scale.x);
    await expect(page.locator('.battle-list').getByText('Wolf',{exact:true})).toHaveCount(Number(wolf));
    const game = await places(page,inGame);
    const mouseParts = ['body > canvas','.quick-chat','.battle-list','.battle-list .entry'];
    const mouse = await places(page,mouseParts);
    await shot('game-mouse');
    async function controller(round) {
      await tap(page,OPTIONS);
      await expect(page.locator('.game-menu-pane.open')).toHaveCount(1);
      await shot('menu-' + round);
      await tap(page,OPTIONS);
      await expect(page.locator('.game-menu-pane.open')).toHaveCount(0);
      await expect(page.locator('.quick-chat')).toBeHidden();
      await expect(page.locator('.controller-hud')).toBeVisible();
      await shot('game-controller-' + round);
    }
    await controller(1);
    await expect(page.locator('.chat-glance-msg').first()).toBeVisible();
    const pad = await places(page,inGame);
    await expect.poll(() => uiSize(page)).toBe(size);
    // Its buttons are there at every size, in the corner, and the ones for a finger are not.
    const hotkeys = await page.locator('.controller-hud').boundingBox();
    expect(hotkeys.x + hotkeys.width).toBeGreaterThan(width - 40);
    expect(hotkeys.y + hotkeys.height).toBeGreaterThan(height - 40);
    await expect(page.locator('.controller-hud li').first()).toHaveText(/^✕ /);
    for (const touch of ['.touch-hotkeys','.action-bar','.chat-open-btn']) await expect(page.locator(touch).first()).toBeHidden();
    await takeMouse(page);
    await expect(page.locator('.quick-chat.strip')).toBeVisible();
    await expect.poll(() => places(page,mouseParts)).toEqual(mouse);
    expect(await places(page,inGame)).toEqual(game);
    await expect(page.locator('.controller-hud')).toBeHidden();
    await expect(page.locator('.touch-hotkeys')).toBeHidden();
    await expect(page.locator('.action-bar')).toBeVisible();
    await shot('game-mouse-again');
    await controller(2);
    expect(await places(page,inGame)).toEqual(pad);
    await expect.poll(() => uiSize(page)).toBe(size);
  });
}

test('interface size: each step is larger than the one before', async ({page}) => {
  for (const [width, height] of [[1280,720], [1440,900], [1920,1080]]) {
    await page.setViewportSize({width,height});
    if (width === 1280) await open(page); else await page.reload();
    await cog(page).click();
    let before = 0;
    for (const name of ['Small','Medium','Large']) {
      await choice(page,name).click();
      await expect.poll(() => uiSize(page)).toBe(name.toLowerCase());
      const text = await page.evaluate(() => parseFloat(getComputedStyle(document.querySelector('.login-label')).fontSize));
      expect(text).toBeGreaterThan(before);
      before = text;
    }
  }
});

for (const [width, height] of [[375,667], [844,390]]) test('a small window of ' + width + ' has its own view, without a choice of size', async ({page}) => {
  await page.setViewportSize({width,height});
  await open(page,{'otclient.display.size':'large'});
  await expect.poll(() => uiSize(page)).toBe(undefined);
  await expect(page.locator('html.tv-layout')).toHaveCount(0);
  await cog(page).click();
  await expect(panel(page).getByRole('group',{name:'Interface size'})).toBeHidden();
  await expect(panel(page).getByRole('group',{name:'Music'})).toBeVisible();
  for (const button of await panel(page).locator('button:visible').all()) {
    const b = await button.boundingBox();
    expect(b.x).toBeGreaterThanOrEqual(0); expect(b.x + b.width).toBeLessThanOrEqual(width);
    expect(b.y).toBeGreaterThanOrEqual(0); expect(b.y + b.height).toBeLessThanOrEqual(height);
  }
  // Made larger, the window gets the choice that was saved.
  await page.setViewportSize({width:1280,height:720});
  await expect.poll(() => uiSize(page)).toBe('large');
  await expect(panel(page).getByRole('group',{name:'Interface size'})).toBeVisible();
});

for (const [width, height] of [[960,540], [1100,700], [1280,720], [1920,1080]]) test('a full battle list leaves the hotkeys free at Large and ' + width, async ({page}, info) => {
  await page.setViewportSize({width,height});
  await open(page,{'otclient.display.size':'large'});
  await page.getByLabel('Account number',{exact:true}).fill('1');
  await page.getByLabel('Password',{exact:true}).fill('1');
  await page.keyboard.press('Enter');
  await page.getByRole('button',{name:/Trinity/}).click();
  await expect(page.locator('.hud')).toBeVisible();
  await takeController(page);
  await page.waitForFunction(() => document.querySelector('.battle-list'));
  await page.evaluate(() => {
    const list = document.querySelector('.battle-list');
    list.style.display = 'block';
    const row = list.querySelector('.entry') ?? list.appendChild(document.createElement('div'));
    for (let i = 0; i < 30; i++) row.parentElement.append(Object.assign(document.createElement('div'),{className:'entry',textContent:'Rat'}));
  });
  await page.screenshot({path:info.outputPath('battle-' + width + '.png')});
  const list = await page.locator('.battle-list').boundingBox(), map = await page.locator('.minimap').boundingBox();
  const apart = (a, b) => a.x + a.width <= b.x + 1 || b.x + b.width <= a.x + 1 || a.y + a.height <= b.y + 1 || b.y + b.height <= a.y + 1;
  expect(apart(list,map)).toBe(true);
  for (const slot of await page.locator('.controller-hud ul.on li').all()) expect(apart(list,await slot.boundingBox())).toBe(true);
});

test('the cog on the login page works with the controller, and the game keeps what it says', async ({page}) => {
  await page.setViewportSize({width:1280,height:720});
  await open(page);
  await takeController(page);
  await tap(page,RIGHT);
  for (let i = 0; i < 3 && !await cog(page).evaluate(el => el === document.activeElement); i++) await tap(page,RIGHT);
  await tap(page,CROSS);
  await expect(panel(page)).toBeVisible();
  await selected(page,'Medium');
  await tap(page,RIGHT); await selected(page,'Large');
  await tap(page,CROSS);
  await expect.poll(() => uiSize(page)).toBe('large');
  await selected(page,'Large');
  await tap(page,DOWN); await tap(page,LEFT);
  await expect.poll(() => page.evaluate(() => document.activeElement?.closest('.login-setting')?.getAttribute('aria-label'))).toBe('Music');
  await choice(page,'Off').focus();
  await tap(page,CROSS);
  await expect(choice(page,'Off')).toHaveAttribute('aria-pressed','true');
  await tap(page,CIRCLE);
  await expect(panel(page)).toBeHidden();
  await expect(cog(page)).toBeFocused();

  await page.reload();
  await expect.poll(() => uiSize(page)).toBe('large');
  await page.getByLabel('Account number',{exact:true}).fill('1');
  await page.getByLabel('Password',{exact:true}).fill('1');
  await page.keyboard.press('Enter');
  await page.getByRole('button',{name:/Trinity/}).click();
  await expect(page.locator('.hud')).toBeVisible();
  await openMenu(page);
  await page.locator('.game-menu-pane.open').getByRole('button',{name:'Settings'}).click();
  const settings = page.locator('.settings-pane.open');
  await settings.getByRole('tab',{name:'Display'}).click();
  const size = settings.getByRole('group',{name:'Interface size'});
  await expect(size.getByRole('button',{name:'Large'})).toHaveAttribute('aria-pressed','true');
  // One choice of size, no finer ones.
  await expect(settings.getByRole('group',{name:/Hotkey buttons|^Text$|Health and mana bars/})).toHaveCount(0);
  // The names in the game world are as large as the text of the battle list, at every size. In a low window the tiles limit them.
  await page.setViewportSize({width:1920,height:1080});
  const names = () => page.evaluate(() => {
    const find = node => node.text === 'Trinity' ? node : (node.children ?? []).map(find).find(Boolean);
    const stage = window.jameraPixi.stage, name = find(stage), list = document.querySelector('.battle-list');
    const most = parseFloat(document.documentElement.style.getPropertyValue('--world-tile')) * 9 / 32;
    return name && list ? Math.abs(Math.round(name.style.fontSize * name.scale.y * stage.scale.y - Math.min(most,parseFloat(getComputedStyle(list).fontSize)))) : null;
  });
  await expect.poll(names).toBe(0);
  await chooseSetting(size,'Small');
  await expect.poll(() => uiSize(page)).toBe('small');
  await expect.poll(names).toBe(0);
  await settings.getByRole('tab',{name:'Sound'}).click();
  await expect(settings.getByRole('switch',{name:'Play music'})).toHaveAttribute('aria-checked','false');
});

test('a TV has the same setting, on its login page too, and keeps its margins', async ({page}) => {
  await page.setViewportSize({width:1920,height:1080});
  await page.addInitScript(fakeController);
  for (const [file,body] of Object.entries(mockAssets)) await page.route('**/assets/760/' + file,r => r.fulfill({body}));
  await page.goto(address + '&tv=1');
  await expect.poll(() => uiSize(page)).toBe('medium');
  const corner = await cog(page).boundingBox();
  expect(corner.x + corner.width).toBeLessThanOrEqual(1920 * .95 + 1);
  expect(corner.y + corner.height).toBeLessThanOrEqual(1080 * .95 + 1);
  await cog(page).click();
  await choice(page,'Large').click();
  await expect.poll(() => uiSize(page)).toBe('large');
  await expect(page.locator('html.tv-layout:not(.computer)')).toHaveCount(1);
  await page.reload();
  await expect.poll(() => uiSize(page)).toBe('large');
});

test('quick chat: its buttons work with a mouse, wide and upright', async ({page},info) => {
  await page.setViewportSize({width:1280,height:720});
  await open(page);
  await page.getByLabel('Account number',{exact:true}).fill('1');
  await page.getByLabel('Password',{exact:true}).fill('1');
  await page.keyboard.press('Enter');
  await page.getByRole('button',{name:/Trinity/}).click();
  await expect(page.locator('.hud')).toBeVisible();
  const quick = page.locator('.quick-chat'), full = page.locator('.full-chat-card');
  // An open equipment window becomes the inventory page when the window shrinks, covering the chat.
  await expect(page.locator('.side-worn .inventory-pane')).toBeVisible();
  await page.keyboard.press('i');
  await expect(page.locator('.inventory-pane')).toBeHidden();
  for (const size of [{width:1280,height:720},{width:390,height:844}]) {
    await page.setViewportSize(size);
    const shot = name => page.screenshot({path:info.outputPath(size.width + '-' + name + '.png')});
    const upright = size.height > size.width;
    const hide = page.getByRole('button',{name:upright ? 'Close chat' : 'Fold chat',exact:true});
    if (!upright) await hide.click(); // Upright it starts with its last lines.
    const show = page.getByRole('button',{name:upright ? 'Open chat' : 'Unfold chat',exact:true});
    await expect(show).toBeVisible();
    await expect(quick.locator('input')).toBeHidden();
    await shot('rest');
    await show.click();
    await quick.getByRole('button',{name:upright ? 'Default' : 'Trade',exact:true}).click();
    await expect(quick).toBeVisible();
    await shot('quick');
    await quick.getByRole('button',{name:upright ? 'Channels' : 'Expand to full chat',exact:true}).click();
    if (upright) await page.keyboard.press('Escape'); // Out of the list of channels.
    await expect(full).toBeVisible();
    await shot('full');
    await full.locator('.full-chat-close').click();
    await expect(full).toBeHidden();
    if (await quick.isVisible()) await hide.click();
    await expect(quick.locator('input')).toBeHidden();
    await shot('closed');
  }
});

for (const [width, height] of [[900,720], [900,500], [1024,576]]) test('Large in a window of ' + width + ' by ' + height + ' keeps the panes off the character and the bars', async ({page},info) => {
  await page.setViewportSize({width,height});
  await open(page,{'otclient.display.size':'large'});
  await page.getByLabel('Account number',{exact:true}).fill('1');
  await page.getByLabel('Password',{exact:true}).fill('1');
  await page.keyboard.press('Enter');
  await page.getByRole('button',{name:/Trinity/}).click();
  await expect(page.locator('.hud')).toBeVisible();
  const menu = page.locator('.game-menu-pane');
  const side = page.locator('.side-right'), pane = side.locator('.skill-pane');
  const shot = name => page.screenshot({path:info.outputPath(name + '.png')});
  await expect(side.locator('.battle-list')).toBeVisible();
  await expect(side.locator('.combat-buttons')).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  const world = await page.locator('body > canvas').boundingBox(), column = await side.boundingBox();
  expect(column.x).toBeGreaterThan(world.x + world.width);
  expect(column.x + column.width).toBeLessThanOrEqual(width);
  // All squares of the action bar stand inside their frame.
  expect(await page.locator('.action-bar').evaluate(el => { const bar = el.getBoundingClientRect(); return [...el.querySelectorAll('button')].filter(b => { const box = b.getBoundingClientRect(); return box.left < bar.left + 6 || box.right > bar.right - 6; }).length; })).toBe(0);
  const parts = ['body > canvas','.hud','.battle-list','.inventory-pane','.game-menu-btn'];
  const rest = await places(page,parts);
  await shot('rest');
  for (const round of [1,2]) {
    await openMenu(page);
    await menu.getByRole('button',{name:'Character',exact:true}).click();
    await menu.getByRole('button',{name:'Skills',exact:true}).hover();
    await page.mouse.down();
    await shot('pressed-' + round);
    await page.mouse.up();
    await expect(pane).toBeVisible();
    await shot('open-' + round);
    // One scrolling column. Neither window can reach into the world or past the right edge.
    const skills = await pane.boundingBox(), battle = await side.locator('.battle-list').boundingBox(), bars = await side.locator('.hud').boundingBox();
    for (const box of [skills,battle]) {
      expect(box.x).toBeGreaterThanOrEqual(column.x);
      expect(box.x + box.width).toBeLessThanOrEqual(column.x + column.width);
    }
    expect(battle.y).toBeGreaterThan(bars.y + bars.height);
    expect(skills.y).toBeGreaterThanOrEqual(battle.y + battle.height);
    const last = pane.locator('.skill').last();
    await last.scrollIntoViewIfNeeded();
    await expect(last).toBeInViewport({ratio:1});
    await shot('skills-' + round);
    await pane.getByRole('button',{name:'Close skills'}).click();
    await expect(pane).toBeHidden();
    await side.locator('.side-scroll').evaluateAll(all => { for (const el of all) el.scrollTop = 0; });
    await waitForBounces(page);
    await expect(page.locator('button:active,[data-pressed=true]')).toHaveCount(0);
    expect(await places(page,parts)).toEqual(rest);
    await shot('closed-' + round);
  }
});

test('music plays from the first press on, and its volume can be heard to change', async ({page}) => {
  await page.addInitScript(() => {
    window.sounds = [];
    const Native = window.Audio;
    window.Audio = function () { const el = new Native(); window.sounds.push(el); return el; };
  });
  await open(page);
  await page.mouse.click(900,200);
  const music = () => page.evaluate(() => { const el = window.sounds.find(sound => sound.src.endsWith('.mp3')); return el && !el.paused ? el.volume : null; });
  await expect.poll(music,{timeout:15000}).toBeCloseTo(.12,2);
  await page.getByLabel('Account number',{exact:true}).fill('1');
  await page.getByLabel('Password',{exact:true}).fill('1');
  await page.keyboard.press('Enter');
  await page.getByRole('button',{name:/Trinity/}).click();
  await expect(page.locator('.hud')).toBeVisible();
  await openMenu(page);
  await page.locator('.game-menu-pane.open').getByRole('button',{name:'Settings'}).click();
  const settings = page.locator('.settings-pane.open');
  await settings.getByRole('tab',{name:'Sound'}).click();
  const volume = settings.getByRole('slider',{name:'Music volume'});
  await volume.fill('60');
  await expect.poll(music,{timeout:15000}).toBeCloseTo(.6 ** 1.661,2);
  await settings.getByRole('switch',{name:'Play music'}).click();
  await expect.poll(music).toBe(null);
  // Moving the volume says that the player wants to hear it.
  await volume.fill('30');
  await expect(settings.getByRole('switch',{name:'Play music'})).toHaveAttribute('aria-checked','true');
  await expect.poll(music,{timeout:15000}).toBeCloseTo(.3 ** 1.661,2);
});
