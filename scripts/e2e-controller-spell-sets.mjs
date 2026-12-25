// #695: the L1 / L2 spell sets on the controller HUD, the one-time tip and Create's pad picture.
import {expect, test} from '@playwright/test';
import {mockAssets} from './mock-assets.mjs';
import {fakeController, openMenu, press, tap, openControls} from './controller-flow.mjs';

const L1 = 4, L2 = 6, OPTIONS = 9, CIRCLE = 1, UP = 12;
// L1 partly filled, L2 full, L1 + L2 empty: every state of a set on one profile.
const spells = ['exura','exura gran','utevo lux','exana pox','utamo vita','utani hur',
  'exura gran','','exura','','action:next','',
  'exura vita','exura','exura gran','utevo lux','utani hur','exana pox',
  '','','','','',''];

for (const [width,height] of [[1280,720],[1920,1080]]) test('spell sets are shown at rest, light up when held and are taught once at ' + width, async ({page}, info) => {
  test.setTimeout(90000);
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.setViewportSize({width,height});
  await page.addInitScript(fakeController);
  await page.addInitScript(words => {
    if (!sessionStorage.getItem('seeded')) {
      sessionStorage.setItem('seeded','1');
      localStorage.setItem('jamera.controller.attackTip','seen'); // Else it takes the place of this one.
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
  const tip = hud.locator('.controller-hud-tip');
  const tag = set => hud.locator('.controller-hud-set[data-set="' + set + '"]');
  await expect(hud).toBeVisible();

  // At rest: the base set, and two tags that say what to hold.
  await expect(hud.locator('strong').first()).toHaveText('Base');
  await expect(tag(1)).toHaveText('L1');
  await expect(tag(1)).toHaveAttribute('aria-label','L1: Intense Healing, Light Healing, Next target');
  await expect(tag(2)).toHaveAttribute('data-held','false');

  // A Rat two tiles away is a fight: the tip waits. Walk north out of range and it appears.
  await expect(tip).toBeHidden();
  await press(page,UP);
  await page.waitForFunction(() => window.jameraWorld.playerY <= 97);
  await press(page,UP,false);
  await expect(tip).toBeVisible();
  await expect(tip).toHaveText('Hold L1, L2 or both for more hotkeys. L1 + Create shows all controls.');
  await page.screenshot({path:info.outputPath('rest-tip-' + width + '.png')});

  const shot = name => page.screenshot({path:info.outputPath(name + '-' + width + '.png')});
  // Holding L1 is the lesson: the tip goes for good.
  await press(page,L1);
  await expect(hud.locator('strong').first()).toHaveText('L1');
  await expect(tag(1)).toHaveAttribute('data-held','true');
  await expect(hud.locator('ul.on li')).toHaveText(['L1 + ✕ exura gran','L1 + ○ —','L1 + □ exura','L1 + △ —','L1 + R1 Next target','L1 + R2 —']);
  await expect(tip).toBeHidden();
  await shot('l1-held');
  await press(page,L2);
  // Both held: six faint rings, and one line that says where to fill them.
  await expect(hud.locator('strong').first()).toHaveText('L1 + L2');
  await expect(tag(1)).toHaveAttribute('data-held','true');
  await expect(tag(2)).toHaveAttribute('data-held','true');
  await expect(hud.locator('ul.on li[data-empty=true]')).toHaveCount(6);
  await expect(hud.locator('.controller-hud-empty')).toHaveText('No hotkeys here yet. Options → Hotkeys');
  await shot('both-held-empty');
  await press(page,L1,false);
  await expect(hud.locator('strong').first()).toHaveText('L2');
  await expect(hud.locator('ul.on li').first()).toHaveText('L2 + ✕ exura vita');
  await shot('l2-held');
  await press(page,L2,false);
  await expect(hud.locator('ul.on li').first()).toHaveText('✕ exura');
  await expect(tip).toBeHidden();
  await shot('rest');

  // L1 + Create: the pad picture with all four sets and the sticks.
  await openControls(page);
  const layout = page.locator('[data-pad-dialog][aria-label="Controller layout"]');
  await expect(layout.locator('.pad-map')).toBeVisible();
  await expect(layout.locator('[data-area="cross"] li')).toHaveText(['·exura','L1exura gran','L2exura vita','L1 + L2—']);
  await expect(layout.locator('[data-area="rstick"] p').first()).toHaveText('Press · Interact with tile');
  // The diagonal lines are not cut off.
  for (const area of ['dpad','rdir']) {
    const line = layout.locator('[data-area="'+area+'"] p').last();
    await expect(line).toContainText('Walk diagonally');
    expect(await line.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  }
  // Every card fits on screen without scrolling the dialog.
  expect(await layout.evaluate(el => el.scrollHeight <= el.clientHeight + 1)).toBe(true);
  await shot('full-layout');
  // Nor with the largest text and health bars.
  await page.evaluate(() => { document.documentElement.dataset.tvTextSize = '3'; document.documentElement.style.setProperty('--hud-k', '2'); });
  expect(await layout.evaluate(el => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(1);
  await shot('full-layout-large');
  await page.evaluate(() => { delete document.documentElement.dataset.tvTextSize; document.documentElement.style.removeProperty('--hud-k'); });
  await tap(page,CIRCLE);
  await expect(layout).toHaveCount(0);

  // Settings → Controller shows the tip again; it waits until the menus are closed.
  await openMenu(page);
  await page.getByRole('button',{name:'Settings',exact:true}).click();
  const settings = page.locator('.settings-pane.open');
  await settings.getByRole('tab',{name:'Controller',exact:true}).click();
  await settings.getByRole('button',{name:'Show the tips again'}).click();
  await expect(tip).toBeHidden();
  await tap(page,OPTIONS);
  await expect(settings).toHaveCount(0);
  // With the Rat still in view, the tip for the first fight comes first.
  await expect(tip).toHaveText(/^(Press L3 to attack the nearest monster|Hold L1, L2 or both for more hotkeys)\./);
  expect(errors).toEqual([]);
});
