import {expect, test} from '@playwright/test';
import {carriedAssets} from './mock-assets.mjs';

test.use({hasTouch:true, isMobile:true, userAgent:'Mozilla/5.0 (Linux; Android) Mobile', viewport:{width:390,height:844}});

const button = (where, name) => where.getByRole('button',{name,exact:true});
const overlaps = (a,b) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

// Check before a tap or a locator screenshot can scroll the missing part into view.
async function box(el) {
  await expect(el).toBeInViewport({ratio:.999});
  const rect = await el.boundingBox(), view = el.page().viewportSize();
  expect(rect.x, String(el)).toBeGreaterThanOrEqual(0);
  expect(rect.y, String(el)).toBeGreaterThanOrEqual(0);
  expect(rect.x + rect.width, String(el)).toBeLessThanOrEqual(view.width);
  expect(rect.y + rect.height, String(el)).toBeLessThanOrEqual(view.height);
  return rect;
}
async function clearOf(el, ...others) {
  const rect = await box(el);
  for (const other of others) expect(overlaps(rect,await box(other)), el + ' covers ' + other).toBe(false);
}

for (const [width,height] of [[390,844],[390,664],[844,390],[667,375]]) test('walk the phone at ' + width + 'x' + height, async ({page,browserName},info) => {
  test.setTimeout(180_000);
  await page.setViewportSize({width,height});
  let step = 0;
  const picture = name => page.screenshot({path:info.outputPath(String(++step).padStart(2,'0') + '-' + name + '.png')});
  const touch = browserName === 'chromium' && await page.context().newCDPSession(page);
  async function press(el,name) {
    const {x,y,width,height} = await box(el);
    if (!touch) return el.tap();
    await touch.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:x + width/2,y:y + height/2}]});
    await picture(name + '-pressed');
    await touch.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
  }

  for (const [file,body] of Object.entries(carriedAssets)) await page.route('**/assets/760/' + file,r => r.fulfill({body}));
  await page.goto('/play.html?autologin=0&telemetry=0');
  const browser = button(page,'Not working? Play in the browser.');
  await expect(browser).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  await picture('home-screen');
  if (width > height) await browser.scrollIntoViewIfNeeded();
  await picture('browser-option');
  await press(browser,'browser');
  const account = page.getByLabel('Account number',{exact:true}), login = button(page,'Log in');
  const reason = page.locator('.login-panel .error'), character = page.locator('.characters button');
  await expect(login).toBeVisible();
  await picture('login');
  await page.reload();
  await expect(login).toBeVisible();
  await expect(browser).toHaveCount(0);
  await page.evaluate(() => document.fonts.ready);
  await picture('login-again');
  // Give the longer server answer two lines even with a narrow font.
  await reason.evaluate(el => el.style.maxWidth = '14em');
  for (const number of ['58401','49001','1']) {
    await account.tap();
    await account.fill(number);
    await page.getByLabel('Password',{exact:true}).fill('mock');
    await picture('filled');
    await press(login,'login');
    if (number !== '58401') {
      await expect(character).toBeVisible();
      await expect(reason).toBeHidden();
      await picture('characters');
      await character.tap();
    }
    if (number === '1') break;
    await expect(reason).toHaveText(number === '58401' ? 'Mock login refused.' : 'Mock refusal: the server is closed for maintenance.');
    await expect(login).toBeEnabled();
    await picture('refused');
    await clearOf(reason,login);
    expect(await reason.evaluate(el => Math.round(el.offsetHeight / parseFloat(getComputedStyle(el).lineHeight)))).toBe(number === '58401' ? 1 : 2);
  }

  await page.waitForFunction(() => window.jameraWorld?.playerCreatureId && !document.querySelector('.login-backdrop'));
  await expect(page.locator('html')).not.toHaveClass(/tv-layout/);
  if (await page.locator('.quick-chat').isVisible()) await page.locator('.chat-open-btn').tap();
  const menu = page.locator('.game-menu-btn'), pane = page.locator('.game-menu-pane'), bag = page.locator('.menu-quick-btn.inventory');
  const stick = page.locator('.joystick'), keys = page.locator('.touch-hotkeys ul.on li');
  await expect(keys).toHaveCount(6);
  await picture('game');
  // The world moves. Compare the opaque middle of Menu before and after each window.
  const at = await box(menu);
  const menuPicture = () => page.screenshot({clip:{x:at.x + 4,y:at.y + 4,width:at.width - 8,height:at.height - 8}});
  const before = await menuPicture();
  async function closed(name) {
    await expect(page.locator('.game-menu-pane.open,.pad-editor,.skill-pane:visible,.inventory-page:visible,.inventory-pane:visible,.container-pane:visible,.action-sheet,.use-with-hint')).toHaveCount(0);
    await expect(page.locator('.touch-hotkeys [data-pressed=true]')).toHaveCount(0);
    await picture(name + '-closed');
    expect(await box(menu)).toEqual(at);
    expect((await menuPicture()).equals(before)).toBe(true);
  }
  async function openMenu() {
    await press(menu,'menu');
    await expect(pane.locator('.gp-title')).toHaveText('Menu');
    await picture('menu');
  }

  const editor = page.locator('.pad-editor'), slot = editor.locator('[data-spot="0"]');
  const said = editor.getByLabel('Say this'), label = editor.getByLabel('Short name on the button'), use = button(editor,'Use this text');
  for (const round of [1,2]) {
    await openMenu();
    await button(pane,'Hotkeys').tap();
    await expect(slot).toBeVisible();
    await picture('hotkeys');
    await press(slot,'slot');
    const custom = editor.getByRole('tab',{name:'Custom'});
    await expect(custom).toBeVisible();
    await picture('picker');
    await press(custom,'custom');
    await expect(said).toBeVisible();
    await picture('custom');
    if (round === 1) {
      await said.tap();
      await said.fill('fixture inventory');
      await picture('words');
      await clearOf(use,said,label);
      await label.tap();
      await label.fill('Pack');
      await picture('named');
    } else {
      await expect(said).toHaveValue('fixture inventory');
      await expect(label).toHaveValue('Pack');
    }
    await clearOf(use,said,label,button(editor,'Back'));
    await clearOf(said,label);
    await press(round === 1 ? use : button(editor,'Back'),'finish');
    await expect(slot).toHaveAttribute('aria-label',/Pack/);
    await picture('assigned');
    await press(button(editor,'Close'),'close-hotkeys');
    await closed('hotkeys');
  }

  const skills = page.locator('.skill-pane'), close = button(skills,'Close skills');
  for (const round of [1,2]) {
    await openMenu();
    await press(button(pane,'Character'),'character');
    const title = pane.locator('.gp-title'), back = button(pane,'Back to the menu');
    await expect(title).toHaveText('Character');
    await picture('character');
    await clearOf(title,menu,back);
    expect(await title.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    await expect(button(pane,'Skills')).toHaveAttribute('aria-pressed','false');
    if (round === 1) {
      await back.tap();
      await picture('back');
      await button(pane,'Character').tap();
      await picture('character-again');
    }
    await press(button(pane,'Skills'),'skills');
    await expect(skills).toBeVisible();
    await picture('skills');
    await clearOf(skills,stick,page.locator('.hud'),...await keys.all());
    const cross = await box(close);
    expect(Math.min(cross.width,cross.height)).toBeGreaterThanOrEqual(36);
    const level = skills.locator('[data-role=level]'), experience = skills.locator('[data-role=exp]');
    await clearOf(level,experience,close);
    if (width > height) {
      const club = skills.locator('.skill').filter({hasText:'Club'});
      expect((await box(club)).x).toBeGreaterThan((await box(experience)).x);
      // Nothing has to be scrolled.
      await box(skills.locator('.skill').filter({hasText:'Fishing'}));
      expect(await skills.locator('.skill-scroll').evaluate(el => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(1);
    }
    await press(close,'close-skills');
    await closed('skills');
  }

  // The words saved above ask the mock for a backpack with a targetable item.
  await press(page.locator('.touch-hotkeys ul.on [data-key=cross]'),'pack');
  await page.waitForFunction(() => window.jameraWorld.getTile(101,100,7)?.items.some(item => item.id === 113));
  await picture('pack-released');
  const inventory = page.locator('.inventory-page'), pack = inventory.locator('.pack');
  const sheet = page.locator('.action-sheet'), hint = page.locator('.use-with-hint');
  for (const round of [1,2]) {
    await press(bag,'inventory');
    await expect(inventory).toBeVisible();
    await picture('inventory');
    await clearOf(inventory,page.locator('.hud'));
    for (const control of [stick,bag,...await keys.all()]) await expect(control).toBeHidden();
    await expect(inventory.locator('.slot.filled')).toHaveCount(1);
    await inventory.locator('.slot.filled').tap();
    const items = pack.locator('.cell.filled');
    await expect(items).toHaveCount(3);
    await picture('backpack');
    // The chosen thing's name and buttons need room, so the list is shorter now: only the chosen cell has to be whole.
    await clearOf(pack,inventory.locator('.bar'),inventory.locator('.worn .selected'));
    await items.nth(1).tap();
    await inventory.locator('.more').tap();
    await box(sheet);
    await picture('item');
    await press(button(sheet,'Use with…'),'use-with');
    await expect(hint).toContainText('Tap a target');
    await picture('target');
    await clearOf(hint,page.locator('.hud .hp .num'),page.locator('.hud .mp .num'));
    await expect(inventory).toBeHidden();
    await press(button(hint,'Cancel use with'),'cancel');
    await expect(hint).toBeHidden();
    await picture('cancelled');
    await expect(items.nth(1)).toHaveClass(/selected/);
    await press(button(inventory,'Close inventory'),'close-inventory');
    await expect(pack).toBeHidden();
    await picture('backpack-closed');
    await closed('inventory-' + round);
  }
});
