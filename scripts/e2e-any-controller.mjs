import {expect, test} from '@playwright/test';
import {mockAssets} from './mock-assets.mjs';
import {fakeController, tap} from './controller-flow.mjs';

const xbox = 'Xbox Wireless Controller (STANDARD GAMEPAD Vendor: 045e Product: 0b13)';

// #707: no ?gamepad=1 and no ?tv=1. The first button press loads controller
// support, Xbox names show, and the screen follows the input used last.
test('a pad pressed on a computer loads controller support with its own button names', async ({page}, info) => {
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  const paths = [];
  page.on('request', r => paths.push(new URL(r.url()).pathname));
  await page.setViewportSize({width:1920,height:1080});
  await page.addInitScript(() => localStorage.setItem('jamera.display.size','small'));
  await page.addInitScript(fakeController);
  await page.addInitScript(id => { window.testPad.id = id; window.testPad.connected = false; }, xbox);
  for (const [file,body] of Object.entries(mockAssets)) await page.route('**/assets/760/' + file,r => r.fulfill({body}));
  await page.goto('/jamera.html?autologin=0&telemetry=0&proxy=ws://127.0.0.1:18090');
  await page.getByLabel('Account number',{exact:true}).fill('1');
  await page.getByLabel('Password',{exact:true}).fill('1');
  await page.getByRole('button',{name:'Log in'}).click();
  await page.getByRole('button',{name:/Trinity/}).click();
  await expect(page.locator('.hud')).toBeVisible();
  // Nothing extra before a pad is used: one look while the page loads, no polling, no controller or TV modules.
  expect(await page.evaluate(() => window.padPolls)).toBe(1);
  expect(paths.filter(p => /\/lib\/(gamepad|tv)\//.test(p))).toEqual([]);
  await expect(page.locator('.pad-active,.tv-layout,.controller-hud')).toHaveCount(0);

  // The browser announces a pad on its first button press. Release it at once:
  // that press alone must connect the pad, before controller support has loaded.
  await page.evaluate(() => {
    const pad = window.testPad;
    pad.connected = true;
    pad.buttons[0].pressed = true; pad.buttons[0].value = 1;
    const event = new Event('gamepadconnected');
    Object.defineProperty(event,'gamepad',{value:pad});
    window.dispatchEvent(event);
    pad.buttons[0].pressed = false; pad.buttons[0].value = 0;
  });
  await expect(page.locator('html.pad-active')).toHaveCount(1);
  await expect.poll(() => page.evaluate(() => window.padPolls)).toBeGreaterThan(1);
  await expect(page.locator('.controller-hud')).toBeVisible();
  await expect(page.locator('.controller-hud li').first()).toHaveText(/^A /);
  await expect(page.locator('.controller-hud li').nth(4)).toHaveText(/^RB /);
  // The controller changes who plays, never the size, and adds no TV margins.
  await expect(page.locator('html.pad-input:not(.tv-layout)')).toHaveCount(1);
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--game-inset-left').trim())).toBe('0px');

  // Menu opens the game menu, whose button guide uses Xbox names.
  await tap(page,9);
  await expect(page.locator('.game-menu-pane.open')).toBeVisible();
  await expect(page.locator('.tv-button-guide')).toHaveText('BBackASelect');
  await expect(page.locator('.game-menu-pane.open button',{hasText:'Hotkeys'})).toBeVisible();
  await expect(page.locator('.game-menu-pane.open').getByRole('button',{name:'Full screen',exact:true})).toBeVisible();
  await tap(page,9);
  await expect(page.locator('.game-menu-pane.open')).toHaveCount(0);

  // A slight touch of the mouse leaves the controller in use; clear movement takes over.
  await page.mouse.move(600,500);
  await page.mouse.move(610,505);
  await expect(page.locator('html.pad-input')).toHaveCount(1);
  await page.mouse.move(900,700,{steps:4});
  await expect(page.locator('html.pad-input')).toHaveCount(0);
  await expect(page.locator('.controller-hud')).toBeHidden();
  // The pad brings it back, and the world was not lost on the way.
  await tap(page,1);
  await expect(page.locator('html.pad-input:not(.tv-layout)')).toHaveCount(1);
  await expect(page.locator('.hud')).toBeVisible();
  // Holding a shoulder while using the mouse does not take it back.
  await page.evaluate(() => { window.testPad.buttons[4].pressed = true; window.testPad.buttons[4].value = 1; });
  await page.mouse.move(300,300,{steps:4});
  await expect(page.locator('html.pad-input')).toHaveCount(0);
  await page.waitForTimeout(300);
  await expect(page.locator('html.pad-input')).toHaveCount(0);
  await page.evaluate(() => { window.testPad.buttons[4].pressed = false; window.testPad.buttons[4].value = 0; });
  // Unplugging on a computer: keyboard and mouse, no blocking dialog.
  await tap(page,1);
  await expect(page.locator('html.pad-input:not(.tv-layout)')).toHaveCount(1);
  await page.evaluate(() => { window.testPad.connected = false; });
  await expect(page.locator('html.pad-input')).toHaveCount(0);
  await expect(page.locator('html.tv-layout')).toHaveCount(0);
  await expect(page.getByRole('dialog',{name:/Controller disconnected/})).toHaveCount(0);
  // A note says it, without standing in the way, until the controller is back or a key or click.
  const gone = page.getByRole('status').filter({hasText:'Controller disconnected'});
  await expect(gone).toBeVisible();
  await page.screenshot({path:info.outputPath('pad-gone.png')});
  await page.evaluate(() => { window.testPad.connected = true; });
  await tap(page,1);
  await expect(gone).toHaveCount(0);
  await expect(page.locator('html.pad-input:not(.tv-layout)')).toHaveCount(1);
  await page.evaluate(() => { window.testPad.connected = false; });
  await expect(gone).toBeVisible();
  // Escape closes the panel in front, and the note goes with that key as well.
  await page.evaluate(() => { window.testPad.connected = true; });
  await tap(page,1); await tap(page,9);
  await expect(page.locator('.game-menu-pane.open')).toBeVisible();
  await page.evaluate(() => { window.testPad.connected = false; });
  await expect(gone).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(gone).toHaveCount(0);
  await page.evaluate(() => { window.testPad.connected = true; });
  await tap(page,1);
  await page.evaluate(() => { window.testPad.connected = false; });
  await expect(gone).toBeVisible();
  await page.mouse.click(600,500);
  await expect(gone).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('a pad that connects without a press (stick drift) loads support but leaves the desktop look', async ({page}) => {
  await page.setViewportSize({width:1920,height:1080});
  await page.addInitScript(() => localStorage.setItem('jamera.display.size','small'));
  await page.addInitScript(fakeController);
  await page.addInitScript(id => { window.testPad.id = id; window.testPad.connected = false; }, xbox);
  for (const [file,body] of Object.entries(mockAssets)) await page.route('**/assets/760/' + file,r => r.fulfill({body}));
  await page.goto('/jamera.html?autologin=0&telemetry=0&proxy=ws://127.0.0.1:18090');
  await page.getByLabel('Account number',{exact:true}).fill('1');
  await page.getByLabel('Password',{exact:true}).fill('1');
  await page.getByRole('button',{name:'Log in'}).click();
  await page.getByRole('button',{name:/Trinity/}).click();
  await expect(page.locator('.hud')).toBeVisible();
  await page.evaluate(() => {
    window.testPad.connected = true;
    window.testPad.axes[0] = .2; // drift inside the dead zone, no button
    const event = new Event('gamepadconnected');
    Object.defineProperty(event,'gamepad',{value:window.testPad});
    window.dispatchEvent(event);
  });
  await expect(page.locator('html.pad-active')).toHaveCount(1);
  await expect.poll(() => page.evaluate(() => window.padPolls)).toBeGreaterThan(5);
  await expect(page.locator('html.pad-input,html.tv-layout')).toHaveCount(0);
  await expect(page.locator('.controller-hud')).toBeHidden();
  // A real press from the pad switches to it.
  await tap(page,0);
  await expect(page.locator('html.pad-input:not(.tv-layout)')).toHaveCount(1);
  await expect(page.locator('.controller-hud li').first()).toHaveText(/^A /);
});

// #852: a browser reports a controller only after its first button press.
test('the TV login asks for a button press, then names the buttons of the controller it found', async ({page}) => {
  await page.setViewportSize({width:1920,height:1080});
  await page.addInitScript(() => localStorage.setItem('jamera.display.size','small'));
  await page.addInitScript(fakeController);
  await page.addInitScript(() => { window.testPad.connected = false; });
  for (const [file,body] of Object.entries(mockAssets)) await page.route('**/assets/760/' + file,r => r.fulfill({body}));
  await page.goto('/jamera.html?autologin=0&telemetry=0&tv=1&proxy=ws://127.0.0.1:18090');
  const ask = page.getByText('Press any button on your controller.');
  await expect(ask).toBeVisible();
  // No button is named for a controller nobody has seen: not even by its place ("Bottom").
  await expect(page.locator('.jamera-login .gp-key')).toHaveCount(0);
  await expect(page.locator('.jamera-login')).not.toContainText('Bottom');

  await page.evaluate(() => {
    const pad = window.testPad;
    pad.connected = true;
    pad.buttons[1].pressed = true; pad.buttons[1].value = 1;
    const event = new Event('gamepadconnected');
    Object.defineProperty(event,'gamepad',{value:pad});
    window.dispatchEvent(event);
  });
  await expect(page.locator('.jamera-login .gp-key').first()).toHaveText('✕');
  await expect(ask).toBeHidden();
  await page.evaluate(() => { const b = window.testPad.buttons[1]; b.pressed = false; b.value = 0; });
  await expect(page.locator('.jamera-login')).not.toContainText('Bottom');
});
