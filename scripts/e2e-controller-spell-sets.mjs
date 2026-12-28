// #695: the L1 / L2 spell sets on the controller HUD and the Hotkeys page.
import {expect, test} from '@playwright/test';
import {lettersRead} from './letters-read.mjs';
import {mockAssets} from './mock-assets.mjs';
import {fakeController, openHotkeys, press, select, tap, saveHotkeys} from './controller-flow.mjs';

const L1 = 4, L2 = 6, OPTIONS = 9, CIRCLE = 1, UP = 12;
// L1 partly filled, L2 full, L1 + L2 empty: every state of a set on one profile.
const spells = ['exura','exura gran','utevo lux','exana pox','utamo vita','utani hur',
  'exura gran','','exura','','action:next','',
  'exura vita','exura','exura gran','utevo lux','utani hur','exana pox',
  '','','','','',''];

for (const [width,height] of [[1280,720],[1920,1080]]) test('spell sets are shown at rest, light up when held at ' + width, async ({page}, info) => {
  test.setTimeout(90000);
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.setViewportSize({width,height});
  await page.addInitScript(fakeController);
  await page.addInitScript(saveHotkeys, {words:spells});
  for (const [file,body] of Object.entries(mockAssets)) await page.route('**/assets/760/' + file,r => r.fulfill({body}));
  await page.goto('/play.html?tv=1&autologin=0&telemetry=0&proxy=ws://127.0.0.1:18090');
  await expect.poll(() => page.evaluate(() => window.padPolls)).toBeGreaterThan(0);
  await tap(page,OPTIONS);
  await page.getByLabel('Account number',{exact:true}).fill('1');
  await page.getByLabel('Password',{exact:true}).fill('mock');
  await page.getByRole('button',{name:'Log in'}).click();
  await page.getByRole('button',{name:/Trinity/}).click();
  await page.waitForFunction(() => window.jameraWorld?.playerCreatureId);
  const hud = page.locator('.controller-hud');
  const tag = set => hud.locator('.controller-hud-set[data-set="' + set + '"]');
  await expect(hud).toBeVisible();

  // At rest: the base set, and two tags that say what to hold.
  await expect(hud.locator('strong').first()).toHaveText('Base');
  await expect(tag(1)).toHaveText('L1');
  await expect(tag(1)).toHaveAttribute('aria-label','L1: Intense Healing, Light Healing, Next target');
  await expect(tag(2)).toHaveAttribute('data-held','false');

  await press(page,UP);
  await page.waitForFunction(() => window.jameraWorld.playerY <= 97);
  await press(page,UP,false);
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
  await shot('rest');

  // Resetting tips marks every letter unread.
  await openHotkeys(page);
  const hotkeys = page.locator('.pad-hotkeys');
  await shot('hotkeys');
  await select(page,'.pad-hotkeys','Show the tips again');
  await expect(hotkeys).toContainText('You see the tips while you play');
  await tap(page,OPTIONS);
  await expect(hotkeys).toHaveCount(0);
  const saved = await page.evaluate(key => JSON.parse(localStorage.getItem(key)), lettersRead.name);
  expect(Object.keys(saved.letters)).toEqual(Object.keys(JSON.parse(lettersRead.value).letters));
  expect(Object.values(saved.letters).every(read => !read)).toBe(true);
  expect(errors).toEqual([]);
});
