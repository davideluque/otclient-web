import {expect, test} from '@playwright/test';
import {mockAssets} from './mock-assets.mjs';
import {fakeController, tap} from './controller-flow.mjs';

const dualSense = 'DualSense Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 0ce6)';

/** What the browser does at the first button press. */
const firstPress = page => page.evaluate(() => {
  const pad = window.testPad;
  pad.connected = true;
  pad.buttons[1].pressed = true; pad.buttons[1].value = 1;
  const event = new Event('gamepadconnected');
  Object.defineProperty(event,'gamepad',{value:pad});
  window.dispatchEvent(event);
  pad.buttons[1].pressed = false; pad.buttons[1].value = 0;
});
const isFull = page => page.evaluate(() => !!document.fullscreenElement);

// A computer on the TV by cable, with a controller: the choice of size stays, and no button of the pad leaves full screen.
for (const [width, height] of [[1280,720], [1920,1080]]) {
  test('the size and full screen from the login page stay on through a game with the controller at ' + width, async ({page}, info) => {
    await page.setViewportSize({width,height});
    await page.addInitScript(fakeController);
    await page.addInitScript(id => { window.testPad.id = id; window.testPad.connected = false; }, dualSense);
    for (const [file,body] of Object.entries(mockAssets)) await page.route('**/assets/760/' + file,r => r.fulfill({body}));
    const address = '/play.html?autologin=0&telemetry=0&proxy=ws://127.0.0.1:18090';
    await page.goto(address);
    const shown = name => page.locator('html.tv-layout[data-ui-size=' + name + ']'), settings = page.getByRole('dialog',{name:'Settings',exact:true});
    const size = async name => {
      await page.getByRole('button',{name:'Settings',exact:true}).click();
      await settings.getByRole('button',{name,exact:true}).click();
      await settings.getByRole('button',{name:'Done',exact:true}).click();
      await expect(settings).toBeHidden();
    };
    await size('Small');
    await expect(shown('small')).toHaveCount(1);
    await size('Large');
    await expect(shown('large')).toHaveCount(1);
    await page.reload();
    await expect(shown('large')).toHaveCount(1);
    // The corner stays clear of the login panel and inside the window.
    const panel = await page.locator('.login-panel').boundingBox(), corner = await page.locator('.login-corner').boundingBox();
    expect(corner.x).toBeGreaterThan(panel.x + panel.width);
    expect(corner.x + corner.width).toBeLessThanOrEqual(width);
    expect(corner.y + corner.height).toBeLessThanOrEqual(height);
    await page.getByRole('button',{name:'Full screen',exact:true}).click();
    await expect(page.getByRole('button',{name:'Leave full screen',exact:true})).toBeVisible();
    expect(await isFull(page)).toBe(true);
    await page.screenshot({path:info.outputPath('login-corner-'+width+'.png')});

    // Text by keyboard, then the controller at its first press, with its own names.
    await page.getByLabel('Account number',{exact:true}).fill('1');
    await page.getByLabel('Password',{exact:true}).fill('1');
    await page.keyboard.press('Enter');
    await page.getByRole('button',{name:/Trinity/}).click();
    await expect(page.locator('.hud')).toBeVisible();
    await firstPress(page);
    await expect(page.locator('.controller-hud li').first()).toHaveText(/^✕ /);

    const menu = page.locator('.game-menu-pane.open');
    for (let i = 0; i < 3; i++) await tap(page,1);
    await tap(page,9);
    await expect(menu.getByRole('button',{name:'Leave full screen'})).toBeVisible();
    await tap(page,1);
    await expect(menu).toHaveCount(0);
    await tap(page,9); await expect(menu).toHaveCount(1); await tap(page,9);
    await expect(menu).toHaveCount(0);
    // Safari's engine keeps Escape for itself in full screen: the page never hears it, and full screen ends.
    if (process.env.E2E_BROWSER === 'webkit') return;
    // Escape closes what is open, and only that.
    await tap(page,9);
    await expect(menu).toHaveCount(1);
    // Some programs send it together with the controller's circle: one step back, not two.
    await page.evaluate(() => { const b = window.testPad.buttons[1]; b.pressed = true; b.value = 1; });
    await page.keyboard.press('Escape');
    await page.evaluate(() => { const b = window.testPad.buttons[1]; b.pressed = false; b.value = 0; });
    await expect(menu).toHaveCount(0);
    expect(await isFull(page)).toBe(true);
    // Nothing of the mouse view comes back while a key is used: the size is chosen.
    await page.keyboard.press('ArrowLeft');
    await expect(shown('large')).toHaveCount(1);

    await tap(page,9);
    // A hand moves the mouse to the button: on the way there the screen changes to the one for a mouse.
    await page.mouse.move(5,5); await page.mouse.move(105,105);
    await expect(page.locator('html')).not.toHaveClass(/pad-input/);
    await menu.getByRole('button',{name:'Leave full screen'}).click();
    await expect.poll(() => isFull(page)).toBe(false);
  });
}
