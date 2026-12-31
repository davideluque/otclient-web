import { expect, test } from '@playwright/test';
import { mockAssets } from './mock-assets.mjs';

test('creature markers appear and clear in Battle text and as map icons', async ({page}, testInfo) => {
  for (const [name, body] of Object.entries(mockAssets)) {
    await page.route('**/assets/760/' + name, route => route.fulfill({body}));
  }
  await page.goto('/play.html?autologin=0&telemetry=0&proxy=ws://127.0.0.1:18090');
  await page.getByLabel('Account number',{exact:true}).fill('1');
  await page.getByLabel('Password').fill('1');
  await page.getByRole('button', {name:'Log in'}).click();
  await page.getByRole('button', {name:/Trinity/}).click();
  const player = page.locator('.side-right .battle-list button.entry').filter({hasText:'Other player'});
  await expect(player).toBeVisible();
  const mapName = () => page.evaluate(() => {
    const labels = [];
    function visibleText(node) {
      if (!node.visible || !node.renderable) return;
      if (typeof node.text === 'string' && node.text.startsWith('Other player')) {
        const bounds = node.getBounds();
        const {width,height} = window.jameraPixi.screen;
        if (bounds.x >= 0 && bounds.y >= 0 && bounds.right <= width && bounds.bottom <= height) labels.push(node.text);
      }
      node.children?.forEach(visibleText);
    }
    visibleText(window.jameraPixi.stage);
    return labels;
  });
  const mapIcons = () => page.evaluate(() => {
    const found = [];
    function walk(node) {
      if (!node.visible || !node.renderable) return;
      if (node.label === 'skull-icon' || node.label === 'shield-icon') found.push(node.label);
      node.children?.forEach(walk);
    }
    walk(window.jameraPixi.stage);
    return found.sort();
  });
  await expect.poll(mapName).toEqual(['Other player']);
  await expect.poll(mapIcons).toEqual([]);
  await player.scrollIntoViewIfNeeded();
  await page.screenshot({ path: testInfo.outputPath('before-markers.png') });
  for (const enabled of [true, false]) {
    await page.locator('.side-right .game-menu-btn').click();
    await page.locator('.game-menu-pane').getByRole('button', {name:'Chat',exact:true}).click();
    await page.locator('.quick-chat.strip .quick-chat-expand').click();
    await page.locator('.full-chat-input-row input').fill('fixture markers ' + (enabled ? 'on' : 'off'));
    await page.locator('.full-chat-input-row button').click();
    await page.keyboard.press('Escape');
    if (enabled) {
      await expect(player.locator('.markers')).toHaveText('☠ Red ⛨ Leader');
      await expect.poll(mapName).toEqual(['Other player']);
      await expect.poll(mapIcons).toEqual(['shield-icon', 'skull-icon']);
      await player.scrollIntoViewIfNeeded();
      await page.screenshot({ path: testInfo.outputPath('marked-player.png') });
    } else {
      await expect(player.locator('.markers')).toHaveCount(0);
      await expect.poll(mapName).toEqual(['Other player']);
      await expect.poll(mapIcons).toEqual([]);
      await player.scrollIntoViewIfNeeded();
      await page.screenshot({ path: testInfo.outputPath('cleared-player.png') });
    }
  }
});
