import { expect, test } from '@playwright/test';
import { mockAssets } from './mock-assets.mjs';

for (const tv of [0,1]) {
  test('lighting settings control the live overlay with tv=' + tv, async ({page}) => {
    if (tv) await page.setViewportSize({width:1280,height:720});
    for (const [name,body] of Object.entries(mockAssets)) {
      await page.route('**/assets/760/' + name, route => route.fulfill({body}));
    }
    await page.goto('/jamera.html?tv=' + tv + '&autologin=0&telemetry=0&proxy=ws://127.0.0.1:18090');
    await page.getByLabel('Account number',{exact:true}).fill('1');
    await page.getByLabel('Password',{exact:true}).fill('1');
    await page.getByRole('button',{name:'Log in'}).click();
    await page.getByRole('button',{name:/Trinity/}).click();
    await page.waitForFunction(() => window.jameraPixi?.stage.children[0]?.children.length);
    await page.locator('.game-menu-btn').click();
    await page.locator('.game-menu-pane').getByRole('button',{name:'Settings',exact:true}).click();
    await page.getByRole('tab',{name:'Display',exact:true}).click();
    const day = page.getByRole('group',{name:'Day and night'});
    const follow = day.getByRole('button',{name:'Follow the game'});
    const level = page.getByRole('slider', {name:'Brightness',exact:true});
    await expect(follow).toHaveAttribute('aria-pressed','true');
    await expect(page.getByRole('slider',{name:'Brightness at night'})).toHaveValue('20');
    const overlay = () => page.evaluate(() => window.jameraPixi.stage.children[0].children.some(c => c.blendMode === 'multiply'));
    await expect.poll(overlay).toBe(true);
    // A TV shows only the chosen option; Right on it asks for the next one.
    if (tv) { await follow.focus(); await page.keyboard.press('ArrowRight'); }
    else await day.getByRole('button',{name:'Fixed',exact:true}).click();
    await expect(day.locator('[aria-pressed=true]')).toHaveText('Fixed');
    await expect.poll(overlay).toBe(false);
    await level.focus();
    await page.keyboard.press('Home');
    await expect(level).toHaveValue('0');
    await expect.poll(overlay).toBe(true);
    // A world-light change while the level is fixed must keep the same overlay.
    expect(await page.evaluate(() => {
      const world = window.jameraWorld;
      const light = () => window.jameraPixi.stage.children[0].children.find(c => c.blendMode === 'multiply');
      const before = light();
      world.worldLight = {level:40,color:215};
      world.onChange();
      return light() === before;
    })).toBe(true);
  });
}
