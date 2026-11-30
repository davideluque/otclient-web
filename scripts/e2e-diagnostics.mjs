import {readFile} from 'node:fs/promises';
import {expect,test} from '@playwright/test';
import {mockAssets} from './mock-assets.mjs';

for (const [width,height] of [[1280,720],[390,844]]) {
  test('a protocol warning stays off the game and can be saved in Settings at '+width, async ({page}) => {
    await page.setViewportSize({width,height});
    for (const [filename,body] of Object.entries(mockAssets)) {
      await page.route('**/assets/760/'+filename,r=>r.fulfill({body}));
    }
    await page.goto('/jamera.html?tv='+(width===1280?'1':'0')+'&autologin=0&telemetry=0&proxy=ws://127.0.0.1:18090');
    await page.getByLabel('Account number').fill('1');
    await page.getByLabel('Password',{exact:true}).fill('mock');
    await page.getByRole('button',{name:'Log in'}).click();
    await page.getByRole('button',{name:/Trinity/}).click();
    await page.locator('.game-menu-btn').click();
    await page.getByRole('button',{name:'Chat',exact:true}).click();
    await page.locator('.full-chat-input-row input').fill('fixture diagnostics warning');
    await page.locator('.full-chat-input-row button').click();
    await page.locator('.full-chat-close').click();
    await page.locator('.game-menu-btn').click();
    await page.getByRole('button',{name:'Settings',exact:true}).click();
    const advanced = page.locator('.settings-section').filter({has:page.getByRole('heading',{name:'Advanced'})});
    await expect(advanced).toContainText(/[1-9][0-9]* recorded entr/);
    await expect(page.getByRole('link',{name:'Save diagnostics'})).toHaveCount(0);
    const [download] = await Promise.all([
      page.waitForEvent('download'), advanced.getByRole('button',{name:'Save diagnostics'}).click(),
    ]);
    const entries = JSON.parse(await readFile(await download.path(),'utf8'));
    expect(entries).toContainEqual({level:'warn',message:'Unhandled opcode 0xfe',time:expect.any(String)});
  });
}
