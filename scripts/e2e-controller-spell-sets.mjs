// #695: the L1 / L2 spell sets on the controller HUD, and the letters again from Hotkeys (#1043).
import {expect, test} from '@playwright/test';
import {mockAssets} from './mock-assets.mjs';
import {fakeController, openHotkeys, press, select, tap} from './controller-flow.mjs';

const L1 = 4, L2 = 6, OPTIONS = 9, CIRCLE = 1;
// L1 partly filled, L2 full, L1 + L2 empty: every state of a set on one profile.
const spells = ['exura','exura gran','utevo lux','exana pox','utamo vita','utani hur',
  'exura gran','','exura','','action:next','',
  'exura vita','exura','exura gran','utevo lux','utani hur','exana pox',
  '','','','','',''];

for (const [width,height] of [[1280,720],[1920,1080]]) test('spell sets are shown at rest and light up when held at ' + width, async ({page}, info) => {
  test.setTimeout(90000);
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.setViewportSize({width,height});
  await page.addInitScript(fakeController);
  await page.addInitScript(words => {
    if (!sessionStorage.getItem('seeded')) {
      sessionStorage.setItem('seeded','1');
      localStorage.setItem('jamera.controllerSpells', JSON.stringify(words));
    }
  }, spells);
  for (const [file,body] of Object.entries(mockAssets)) await page.route('**/assets/760/' + file,r => r.fulfill({body}));
  await page.goto('/jamera.html?tv=1&autologin=0&telemetry=0&proxy=ws://127.0.0.1:18090');
  await expect.poll(() => page.evaluate(() => window.padPolls)).toBeGreaterThan(0);
  await tap(page,OPTIONS);
  await page.getByLabel('Account number',{exact:true}).fill('1');
  await page.getByLabel('Password',{exact:true}).fill('mock');
  await page.getByRole('button',{name:'Log in'}).click();
  await page.getByRole('button',{name:/Trinity/}).click();
  await page.waitForFunction(() => window.jameraWorld?.playerCreatureId);
  const hud = page.locator('.controller-hud');
  const letter = page.locator('.gp-letter');
  const tag = set => hud.locator('.controller-hud-set[data-set="' + set + '"]');
  await expect(hud).toBeVisible();

  // At rest: the base set, and two tags that say what to hold.
  await expect(hud.locator('strong').first()).toHaveText('Base');
  await expect(tag(1)).toHaveText('L1');
  await expect(tag(1)).toHaveAttribute('aria-label','L1: Intense Healing, Light Healing, Next target');
  await expect(tag(2)).toHaveAttribute('data-held','false');

  const shot = name => page.screenshot({path:info.outputPath(name + '-' + width + '.png')});
  await press(page,L1);
  await expect(hud.locator('strong').first()).toHaveText('L1');
  await expect(tag(1)).toHaveAttribute('data-held','true');
  await expect(hud.locator('ul.on li')).toHaveText(['L1 + ✕ exura gran','L1 + ○ —','L1 + □ exura','L1 + △ —','L1 + R1 Next target','L1 + R2 —']);
  await shot('l1-held');
  await press(page,L2);
  // Both held: six faint rings, and no words (#948).
  await expect(hud.locator('strong').first()).toHaveText('L1 + L2');
  await expect(tag(1)).toHaveAttribute('data-held','true');
  await expect(tag(2)).toHaveAttribute('data-held','true');
  await expect(hud.locator('ul.on li[data-empty=true]')).toHaveCount(6);
  await expect(hud.locator('.controller-hud-notes > :not([hidden])')).toHaveCount(0);
  await shot('both-held-empty');
  await press(page,L1,false);
  await expect(hud.locator('strong').first()).toHaveText('L2');
  await expect(hud.locator('ul.on li').first()).toHaveText('L2 + ✕ exura vita');
  await shot('l2-held');
  await press(page,L2,false);
  await expect(hud.locator('ul.on li').first()).toHaveText('✕ exura');
  await expect(letter).toHaveCount(0); // All were read.
  await shot('rest');

  // Hotkeys makes them all new again. They wait until the menus are closed.
  await openHotkeys(page);
  const hotkeys = page.locator('.pad-hotkeys');
  await shot('hotkeys');
  await select(page,'.pad-hotkeys','Show the tips again');
  await expect(hotkeys).toContainText('You see the tips while you play');
  await expect(letter).toHaveCount(0);
  await tap(page,OPTIONS);
  await expect(hotkeys).toHaveCount(0);
  // With the Rat still in view, it is the one about monsters.
  await expect(letter).toContainText('R3 attacks the nearest monster.');
  await expect(letter.locator('.gp-hints')).toHaveText('OptionsOK');
  await page.waitForTimeout(1100);
  await tap(page,OPTIONS);
  await expect(letter).toHaveCount(0);
  await expect(page.locator('.game-menu-pane.open')).toHaveCount(0);
  await tap(page,OPTIONS);
  await expect(page.locator('.game-menu-pane.open').getByRole('button',{name:'Letters, 9 new'})).toBeVisible();
  expect(errors).toEqual([]);
});
