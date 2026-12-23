import {expect, test} from '@playwright/test';
import {mockAssets} from './mock-assets.mjs';
import {fakeController, press, tap, tapStick} from './controller-flow.mjs';

for (const [width, height] of [[1280,720], [390,844], [844,390]]) {
  test('Settings opens on the section list, Display has live choices at ' + width, async ({page}, info) => {
    const tv = width === 1280;
    await page.setViewportSize({width,height});
    if (tv) await page.addInitScript(fakeController);
    for (const [filename, body] of Object.entries(mockAssets)) {
      await page.route('**/assets/760/' + filename, route => route.fulfill({body}));
    }
    const fonts = [];
    page.on('request', request => {
      if (request.resourceType() === 'font') fonts.push(new URL(request.url()).origin);
    });
    await page.goto('/jamera.html?tv='+(tv?'1':'0')+'&autologin=0&telemetry=0&proxy=ws://127.0.0.1:18090');
    if (tv) { await expect.poll(() => page.evaluate(() => window.padPolls)).toBeGreaterThan(0); await tap(page,9); }
    await page.getByLabel('Account number').fill('1');
    await page.getByLabel('Password',{exact:true}).fill('mock');
    await page.getByRole('button',{name:'Log in'}).click();
    await page.getByRole('button',{name:/Trinity/}).click();
    await page.locator('.game-menu-btn').click();
    await page.getByRole('button',{name:'Settings',exact:true}).click();
    const settings = page.locator('.settings-pane');
    await expect(settings).toBeVisible();
    // Settings opens on the section list, on the first section (Gameplay holds touch options).
    const first = settings.getByRole('tab',{name:tv ? 'Combat' : 'Gameplay',exact:true});
    await expect(first).toBeFocused();
    await expect(first).toHaveAttribute('aria-selected','true');
    await expect(settings).toHaveAttribute('data-focus','sections');
    const display = settings.getByRole('tab',{name:'Display'});
    const minimap = settings.getByRole('switch',{name:'Minimap',exact:true});
    const day = settings.getByRole('group',{name:'Day and night'});
    const follow = day.getByRole('button',{name:'Follow the game'});
    if (tv) {
      await tapStick(page,13); // down: the panel follows the section list
      await expect(display).toBeFocused();
      await expect(display).toHaveAttribute('aria-selected','true');
      await expect(settings.locator('.settings-legend')).toContainText('Open');
      await tapStick(page,15); // right goes in
      await expect(minimap).toBeFocused();
      await expect(settings).toHaveAttribute('data-focus','options');
      await tapStick(page,14); // left on a switch comes back out, changing nothing
      await expect(display).toBeFocused();
      await expect(minimap).toHaveAttribute('aria-checked','true');
      await tap(page,0); // ✕ goes in too
      await expect(minimap).toBeFocused();
      for (let i=0;i<3;i++) await tapStick(page,13);
      await expect(follow).toBeFocused();
      await expect(settings.locator('.settings-help')).toContainText('nights get dark');
      await expect(settings.locator('.settings-legend')).toBeVisible();
      await expect(page.locator('.tv-button-guide')).toBeHidden();
      await tapStick(page,14); // left on the first option returns to the list
      await expect(display).toBeFocused();
      await expect(follow).toHaveAttribute('aria-pressed','true');
      await tapStick(page,15); // back in on the row it left
      await expect(follow).toBeFocused();
      await tapStick(page,13);
      const darkness = settings.getByRole('slider',{name:'Night darkness'});
      await expect(darkness).toBeFocused();
      await expect(darkness).toHaveValue('100');
      // Holding left stops at the minimum; only a new press returns to the list.
      await press(page,14,true);
      await expect(darkness).toHaveValue('0',{timeout:15000});
      await page.waitForTimeout(400);
      await expect(darkness).toBeFocused();
      await press(page,14,false);
      await tapStick(page,14);
      await expect(display).toBeFocused();
      await expect(darkness).toHaveValue('0');
      await tapStick(page,15);
      await tap(page,3); // △ resets it
      await expect(darkness).toHaveValue('100');
      await tap(page,1); // ○ returns to the list, then closes
      await expect(display).toBeFocused();
    } else {
      await display.click();
      await expect(minimap).toBeVisible();
    }
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({path:info.outputPath('display-'+width+'x'+height+'.png')});
    await day.getByRole('button',{name:'Fixed',exact:true}).click();
    await expect(settings.getByRole('slider',{name:'Brightness',exact:true})).toBeVisible();
    await day.getByRole('button',{name:'Follow the game'}).click();
    await expect(settings.getByRole('slider',{name:'Night darkness'})).toBeVisible();
    expect(fonts.length).toBeGreaterThan(0);
    expect(new Set(fonts)).toEqual(new Set([new URL(page.url()).origin]));
    if (tv) {
      await settings.getByRole('tab',{name:'Controller',exact:true}).click();
      await page.evaluate(()=>{window.testPad.connected=false;});
      const recover=page.getByRole('button',{name:'Continue without controller'});
      await expect(recover).toBeFocused();
      await recover.click();
      await expect(display).toBeFocused();
      await page.keyboard.press('ArrowRight');
      await expect(follow).toBeFocused(); // the row last used in Display, this visit
      await page.keyboard.press('ArrowLeft');
      await expect(display).toBeFocused();
    } else {
      await settings.getByText('Minimap',{exact:true}).click();
      expect(await settings.evaluate(el=>el.contains(document.activeElement))).toBe(true);
      await page.keyboard.press('Escape');
      await expect(display).toBeFocused();
    }
  });
}

test('every Settings hint fits the help strip in two lines at each TV text size', async ({page}, info) => {
  await page.setViewportSize({width:1280,height:720});
  await page.addInitScript(fakeController);
  for (const [filename, body] of Object.entries(mockAssets)) {
    await page.route('**/assets/760/' + filename, route => route.fulfill({body}));
  }
  await page.goto('/jamera.html?tv=1&autologin=0&telemetry=0&proxy=ws://127.0.0.1:18090');
  await expect.poll(() => page.evaluate(() => window.padPolls)).toBeGreaterThan(0);
  await tap(page,9);
  await page.getByLabel('Account number').fill('1');
  await page.getByLabel('Password',{exact:true}).fill('mock');
  await page.getByRole('button',{name:'Log in'}).click();
  await page.getByRole('button',{name:/Trinity/}).click();
  await page.locator('.game-menu-btn').click();
  // The game menu explains the entries whose names are not enough.
  await expect(page.locator('.game-menu-pane').getByRole('button',{name:'Focus next pane'})).toContainText('next open backpack');
  await page.getByRole('button',{name:'Settings',exact:true}).click();
  const settings = page.locator('.settings-pane');
  const sizes = settings.getByRole('group',{name:'Text size'});
  for (const size of ['Small','Medium','Large']) {
    await settings.getByRole('tab',{name:'Display'}).click();
    await sizes.getByRole('button',{name:size}).click();
    await page.evaluate(() => document.fonts.ready);
    // Every hint, measured in the help strip with its two-line clamp lifted.
    const lines = await settings.evaluate(pane => {
      const help = pane.querySelector('.settings-help');
      const saved = help.textContent;
      const style = getComputedStyle(help);
      const lineHeight = parseFloat(style.lineHeight);
      const padding = parseFloat(style.paddingTop) + parseFloat(style.paddingBottom);
      help.style.cssText = 'display:block;height:auto;-webkit-line-clamp:none';
      const result = {};
      for (const hint of pane.querySelectorAll('.settings-row .hint')) {
        if (!hint.textContent) continue;
        help.textContent = hint.textContent;
        result[hint.textContent] = Math.round((help.getBoundingClientRect().height - padding) / lineHeight);
      }
      help.style.cssText = '';
      help.textContent = saved;
      return result;
    });
    expect(Object.keys(lines).length).toBeGreaterThan(15);
    for (const [hint, count] of Object.entries(lines)) expect.soft(count, size + ': ' + hint).toBeLessThanOrEqual(2);
    await settings.getByRole('tab',{name:'Controller'}).click();
    await settings.getByRole('switch',{name:'Classic sticks'}).focus();
    await page.screenshot({path:info.outputPath('help-' + size + '.png')});
  }
  await settings.getByRole('tab',{name:'Display'}).click();
  await sizes.getByRole('button',{name:'Medium'}).click();
});
