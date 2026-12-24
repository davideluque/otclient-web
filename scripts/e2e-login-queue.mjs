import {expect, test} from '@playwright/test';
import {fakeController, tap} from './controller-flow.mjs';
import {mockAssets} from './mock-assets.mjs';

for (const cancel of [false, true]) {
  test(cancel ? 'a controller can cancel the server queue' : 'the server queue counts down and retries once', async ({page}) => {
    const games = [];
    page.on('websocket', ws => { if (new URL(ws.url()).pathname === '/game') games.push(ws); });
    await page.setViewportSize({width:1280,height:720});
    await page.addInitScript(fakeController);
    for (const [file,body] of Object.entries(mockAssets)) await page.route('**/assets/760/'+file, route => route.fulfill({body}));
    await page.goto('/jamera.html?tv=1&autologin=0&telemetry=0&proxy=ws://127.0.0.1:18090');
    await page.waitForFunction(() => window.padPolls > 2);
    await tap(page,10); // first-press activation
    await page.getByLabel('Account number',{exact:true}).fill(cancel ? '47002' : '47001');
    await page.getByLabel('Password',{exact:true}).fill('mock');
    await page.getByRole('button',{name:'Log in'}).click();
    await page.getByRole('button',{name:/Trinity/}).click();
    await expect(page.locator('[data-role=status]')).toContainText('Mock queue position 3. Retrying in');
    expect(games).toHaveLength(1);
    if (cancel) {
      await expect(page.getByRole('button',{name:'Cancel queue'})).toBeFocused();
      await tap(page,0);
      await expect(page.getByRole('button',{name:'Log in'})).toBeEnabled();
      await page.waitForTimeout(4500);
      expect(games).toHaveLength(1);
    } else {
      await expect(page.locator('.jamera-login')).toBeHidden({timeout:15000});
      await page.waitForFunction(() => window.jameraWorld?.getCreature(window.jameraWorld.playerCreatureId)?.name === 'Trinity');
      expect(games).toHaveLength(2);
    }
  });
}
