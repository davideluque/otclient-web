import {expect, test} from '@playwright/test';
import {mockAssets} from './mock-assets.mjs';
import {fakeController, tap, tapStick} from './controller-flow.mjs';

for (const [width, height] of [[1280,720], [390,844], [844,390]]) {
  test('Display opens full-screen with live choices at ' + width, async ({page}, info) => {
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
    await expect(settings.getByRole('tab',{name:'Display'})).toHaveAttribute('aria-selected','true');
    const minimap = settings.getByRole('switch',{name:'Minimap',exact:true});
    await expect(minimap).toBeFocused();
    const day = settings.getByRole('group',{name:'Day and night'});
    if (tv) {
      for (let i=0;i<3;i++) await tapStick(page,13);
      await expect(day.getByRole('button',{name:'Follow the game'})).toBeFocused();
      await expect(settings.locator('.settings-legend')).toBeVisible();
      await expect(page.locator('.tv-button-guide')).toBeHidden();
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
      await expect(settings.getByRole('tab',{name:'Display'})).toBeFocused();
      await page.keyboard.press('ArrowRight');
      await expect(minimap).toBeFocused();
    } else {
      await settings.getByText('Minimap',{exact:true}).click();
      expect(await settings.evaluate(el=>el.contains(document.activeElement))).toBe(true);
      await page.keyboard.press('Escape');
      await expect(settings.getByRole('tab',{name:'Display'})).toBeFocused();
    }
  });
}
