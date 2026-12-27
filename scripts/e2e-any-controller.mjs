import {expect, test} from '@playwright/test';
import {mockAssets} from './mock-assets.mjs';
import {fakeController, hotkeyFiles, tap} from './controller-flow.mjs';

const xbox = 'Xbox Wireless Controller (STANDARD GAMEPAD Vendor: 045e Product: 0b13)';

// #707: no ?gamepad=1 and no ?tv=1. The first button press loads controller
// support, Xbox names show, and the screen follows the input used last.
test('a pad pressed on a computer loads controller support with its own button names', async ({page}) => {
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  const paths = [];
  page.on('request', r => paths.push(new URL(r.url()).pathname));
  await page.setViewportSize({width:1920,height:1080});
  await page.addInitScript(fakeController);
  await page.addInitScript(id => { window.testPad.id = id; window.testPad.connected = false; }, xbox);
  for (const [file,body] of Object.entries(mockAssets)) await page.route('**/assets/760/' + file,r => r.fulfill({body}));
  await page.goto('/jamera.html?autologin=0&telemetry=0&proxy=ws://127.0.0.1:18090');
  await page.getByLabel('Account number',{exact:true}).fill('1');
  await page.getByLabel('Password',{exact:true}).fill('1');
  await page.getByRole('button',{name:'Log in'}).click();
  await page.getByRole('button',{name:/Trinity/}).click();
  await expect(page.locator('.hud')).toBeVisible();
  // Nothing extra before a pad is used: one look while the page loads, no polling, no controller modules, and of the TV's only the arrangement.
  expect(await page.evaluate(() => window.padPolls)).toBe(1);
  expect(paths.filter(p => /\/lib\/(gamepad|tv)\//.test(p) && !/\/tv\/(bigScreen\.ts|tv\.css)$/.test(p) && !hotkeyFiles.test(p))).toEqual([]);
  await expect(page.locator('.pad-active,.controller-hud')).toHaveCount(0);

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
  await expect(page.locator('html.pad-input.computer')).toHaveCount(1);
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
  await expect(page.locator('html.pad-input.computer')).toHaveCount(1);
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
  await expect(page.locator('html.pad-input.computer')).toHaveCount(1);
  await page.evaluate(() => { window.testPad.connected = false; });
  await expect(page.locator('html.pad-input')).toHaveCount(0);
  await expect(page.locator('html.tv-layout.computer')).toHaveCount(1);
  await expect(page.getByRole('dialog',{name:/Controller disconnected/})).toHaveCount(0);
  // A popup says it, and is gone when the controller is back (e2e-controller-popup.mjs).
  const gone = page.getByRole('status').filter({hasText:'Controller disconnected'});
  await expect(gone).toBeVisible();
  await page.evaluate(() => { window.testPad.connected = true; });
  await tap(page,1);
  await expect(gone).toHaveCount(0);
  await expect(page.locator('html.pad-input.computer')).toHaveCount(1);
  expect(errors).toEqual([]);
});

test('a pad that connects without a press (stick drift) loads support but leaves the desktop look', async ({page}) => {
  await page.setViewportSize({width:1920,height:1080});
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
  await expect(page.locator('html.pad-input')).toHaveCount(0);
  await expect(page.locator('.controller-hud')).toBeHidden();
  // A real press from the pad switches to it.
  await tap(page,0);
  await expect(page.locator('html.pad-input.computer')).toHaveCount(1);
  await expect(page.locator('.controller-hud li').first()).toHaveText(/^A /);
});

// #852: a browser reports a controller only after its first button press.
test('the TV login asks for a button press, then names the buttons of the controller it found', async ({page}) => {
  await page.setViewportSize({width:1920,height:1080});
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

test('calibrating an unknown controller asks first, and a held button gets out of it without the mouse', async ({page}) => {
  // One script: the order of several is not fixed.
  await page.addInitScript('(' + fakeController + ')(); window.testPad.id = "Unknown pad"; window.testPad.mapping = "";');
  for (const [file,body] of Object.entries(mockAssets)) await page.route('**/assets/760/' + file,r => r.fulfill({body}));
  await page.goto('/jamera.html?autologin=0&telemetry=0&proxy=ws://127.0.0.1:18090');
  await expect(page.locator('html.pad-active')).toHaveCount(1);
  const wizard = page.getByRole('dialog',{name:'Calibrate controller'});
  await tap(page,5);
  await expect(wizard).toContainText('Press any button to start');
  await tap(page,5);
  await expect(wizard).toContainText('1 of ');
  const button = down => page.evaluate(down => { const b = window.testPad.buttons[5]; b.pressed = down; b.value = down ? 1 : 0; }, down);
  await button(true);
  await expect(wizard).toHaveCount(0);
  // The same press does not open it again. A new one asks again.
  await page.waitForTimeout(500);
  await expect(wizard).toHaveCount(0);
  await button(false);
  await page.waitForTimeout(200);
  await tap(page,5);
  await expect(wizard).toContainText('Press any button to start');
  expect(await page.evaluate(() => localStorage.getItem('jamera.pad.Unknown pad'))).toBeNull();
});

test('How are you playing: a fixed choice wins, with and without a controller', async ({page}) => {
  await page.addInitScript(fakeController);
  for (const [file,body] of Object.entries(mockAssets)) await page.route('**/assets/760/' + file,r => r.fulfill({body}));
  await page.goto('/jamera.html?autologin=0&telemetry=0&proxy=ws://127.0.0.1:18090');
  const look = page.locator('html.pad-input');
  const choose = async name => {
    await page.getByRole('button',{name:'Settings',exact:true}).click();
    const row = page.getByRole('group',{name:'How are you playing?'});
    await row.getByRole('button',{name,exact:true}).click();
    await expect(row.getByRole('button',{name,exact:true})).toHaveAttribute('aria-pressed','true');
    await page.getByRole('button',{name:'Done',exact:true}).click();
  };
  await expect(look).toHaveCount(0);
  // No controller was touched yet: its look comes anyway, and the mouse does not end it.
  await choose('Controller');
  await expect(look).toHaveCount(1);
  await expect(page.locator('.jamera-login .gp-hints')).toContainText('Select');
  await page.mouse.click(5,5);
  await expect(look).toHaveCount(1);
  await page.reload();
  await expect(look).toHaveCount(1);
  await choose('Keyboard and mouse');
  await expect(look).toHaveCount(0);
  await tap(page,3);
  await page.waitForTimeout(200);
  await expect(look).toHaveCount(0);
  await choose('Automatic');
  await tap(page,3);
  await expect(look).toHaveCount(1);
});
