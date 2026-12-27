// "On a TV" with only a phone and a controller (#1018): a phone on its side shows the same game as a computer.
import {expect, test} from '@playwright/test';
import {mockAssets} from './mock-assets.mjs';
import {fakeController, openHotkeys, openMenu, tap} from './controller-flow.mjs';

/** Pixels: 1280 wide on the computer, and what a phone makes of its own size. */
const SCREENS = {
  computer: {viewport:{width:1280,height:590}},
  iphone: {viewport:{width:852,height:393},screen:{width:393,height:852},hasTouch:true,isMobile:true,deviceScaleFactor:3},
  android: {viewport:{width:915,height:360},screen:{width:412,height:915},hasTouch:true,isMobile:true,deviceScaleFactor:2.625},
};

async function start(page, size) {
  await page.addInitScript(fakeController);
  await page.addInitScript(size => { localStorage.setItem('jamera.play.style','tv'); localStorage.setItem('jamera.display.size',size); },size);
  for (const [file,body] of Object.entries(mockAssets)) await page.route('**/assets/760/' + file,r => r.fulfill({body}));
  await page.goto('/jamera.html?autologin=0&telemetry=0&proxy=ws://127.0.0.1:18090');
  await expect(page.locator('html.tv-layout.computer')).toHaveCount(1);
}
async function login(page) {
  await page.getByLabel('Account number',{exact:true}).fill('1');
  await page.getByLabel('Password',{exact:true}).fill('1');
  await page.getByRole('button',{name:'Log in'}).click();
  await page.getByRole('button',{name:/Trinity/}).click();
  await expect(page.locator('.hud')).toBeVisible();
  await page.waitForFunction(() => window.jameraWorld?.playerCreatureId);
  await tap(page,4);
}
/** Whatever lies outside the page, and text that is too small to read on a TV. */
const wrong = page => page.evaluate(() => {
  const {clientWidth:w, clientHeight:h} = document.documentElement, found = [];
  for (const el of document.querySelectorAll('body *')) {
    const box = el.getBoundingClientRect(), style = getComputedStyle(el);
    if (!box.width || !box.height || style.visibility !== 'visible' || Number(style.opacity) === 0) continue;
    if (![...el.childNodes].some(node => node.nodeType === 3 && node.textContent.trim())) continue;
    if (box.left < -1 || box.right > w + 1) found.push('outside: ' + el.textContent.trim().slice(0,40));
    if (parseFloat(style.fontSize) < 10.9) found.push('small: ' + el.textContent.trim().slice(0,40));
  }
  return found;
});

for (const [name,options] of Object.entries(SCREENS)) test.describe(name,() => {
  test.use(options);
  for (const size of ['small','medium','large']) test('shows the arrangement of a TV at ' + size + ' (#1018)',async ({page},info) => {
    test.slow();
    const picture = async part => info.attach(name + ' ' + size + ' ' + part,{body:await page.screenshot(),contentType:'image/png'});
    await start(page,size);
    const seen = await page.evaluate(() => ({w:innerWidth,h:innerHeight}));
    expect(seen.w).toBeGreaterThanOrEqual(1280);
    if (options.isMobile) expect(seen.h).toBeGreaterThanOrEqual(615);
    await picture('login');
    await login(page);
    await expect(page.locator('.controller-hud')).toBeVisible();
    await expect(page.locator('.joystick:visible,.touch-hotkeys:visible,.chat-open-btn:visible')).toHaveCount(0);
    // The drawing has the pixels of the screen, not those of the wider page.
    const drawn = await page.evaluate(() => document.querySelector('canvas').width);
    expect(Math.abs(drawn - options.viewport.width * (options.deviceScaleFactor ?? 1))).toBeLessThan(6);
    expect(await wrong(page)).toEqual([]);
    await picture('game');
    await openMenu(page);
    await picture('menu');
    await page.getByRole('button',{name:'Settings',exact:true}).click();
    await expect(page.locator('.settings-pane.open')).toBeVisible();
    expect(await wrong(page)).toEqual([]);
    await picture('settings');
    await page.evaluate(() => document.querySelector('[aria-label="Close settings"]').click());
    await openHotkeys(page);
    expect(await wrong(page)).toEqual([]);
    await picture('hotkeys');
  });
});

test.describe('a phone',() => {
  test.use(SCREENS.iphone);
  test('changes to the arrangement of a TV in the running game and back (#1018)',async ({page}) => {
    await start(page,'medium');
    await login(page);
    const choose = async (from,to) => {
      await openMenu(page);
      await page.getByRole('button',{name:'Settings',exact:true}).click();
      const row = page.locator('.settings-pane.open .settings-row',{hasText:'How are you playing?'});
      await page.locator('.settings-pane.open').getByRole('tab',{name:'Gameplay'}).click();
      const chosen = row.locator('.settings-choice button[aria-pressed=true]'), step = row.locator('.settings-step').last();
      await expect(chosen).toHaveText(from);
      for (let i = 0; i < 6 && await chosen.textContent() !== to; i++) await (await step.count() ? step : chosen).click();
      await expect(chosen).toHaveText(to);
      await page.evaluate(() => document.querySelector('[aria-label="Close settings"]').click());
    };
    await choose('On a TV','Phone with controller');
    await expect(page.locator('html.tv-layout')).toHaveCount(0);
    await expect.poll(() => page.evaluate(() => innerWidth)).toBe(852);
    await expect(page.locator('.joystick')).toBeVisible();
    await choose('Phone with controller','On a TV');
    await expect(page.locator('html.tv-layout.computer')).toHaveCount(1);
    await expect.poll(() => page.evaluate(() => innerWidth)).toBeGreaterThanOrEqual(1280);
    await expect(page.locator('.joystick')).toBeHidden();
  });
});
