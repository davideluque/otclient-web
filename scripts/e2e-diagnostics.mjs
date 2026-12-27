import {readFile} from 'node:fs/promises';
import {expect,test} from '@playwright/test';
import {fakeController, openMenu, select, tap} from './controller-flow.mjs';
import {mockAssets} from './mock-assets.mjs';

for (const [width,height] of [[1280,720],[390,844]]) {
  test('a protocol warning stays off the game and can be saved in Settings at '+width, async ({page}) => {
    await page.setViewportSize({width,height});
    for (const [filename,body] of Object.entries(mockAssets)) {
      await page.route('**/assets/760/'+filename,r=>r.fulfill({body}));
    }
    await page.goto('/jamera.html?tv='+(width===1280?'1':'0')+'&autologin=0&telemetry=0&proxy=ws://127.0.0.1:18090');
    await page.getByLabel('Account number',{exact:true}).fill('1');
    await page.getByLabel('Password',{exact:true}).fill('mock');
    await page.getByRole('button',{name:'Log in'}).click();
    await page.getByRole('button',{name:/Trinity/}).click();
    await openMenu(page);
    await page.getByRole('button',{name:'Chat',exact:true}).click();
    if (await page.locator('.quick-chat-expand').isVisible()) await page.locator('.quick-chat-expand').click(); // Without a controller it opens small.
    await page.locator('.full-chat-input-row input').fill('fixture diagnostics warning');
    await page.locator('.full-chat-input-row button').click();
    await page.keyboard.press('Escape');
    await openMenu(page);
    await page.getByRole('button',{name:'Settings',exact:true}).click();
    await page.getByRole('tab',{name:'Advanced',exact:true}).click();
    const advanced = page.getByRole('tabpanel',{name:'Advanced'});
    await expect(advanced).toContainText(/[1-9][0-9]* entr/);
    await expect(page.getByRole('link',{name:'Save diagnostics'})).toHaveCount(0);
    await advanced.getByRole('button',{name:'Save diagnostics'}).click(); // It asks first.
    const [download] = await Promise.all([
      page.waitForEvent('download'), page.getByRole('button',{name:'Save the file',exact:true}).click(),
    ]);
    const entries = JSON.parse(await readFile(await download.path(),'utf8'));
    expect(entries).toContainEqual({level:'warn',message:expect.stringMatching(/^Unhandled opcode 0xfe after 0x[0-9a-f]{2}$/),time:expect.any(String)});
    if (width === 1280) await page.keyboard.press('Escape'); // A TV has no close button.
    else await page.getByRole('button',{name:'Close settings'}).click();
    // Simulate renderer failure after admission, while chat is still usable.
    await page.evaluate(async () => (await import('/src/lib/diagnostics.ts')).recordFailure('Game renderer failed to start'));
    await expect(page.getByRole('link',{name:'Save diagnostics'})).toBeVisible();
    await openMenu(page);
    await page.getByRole('button',{name:'Chat',exact:true}).click();
    if (await page.locator('.quick-chat-expand').isVisible()) await page.locator('.quick-chat-expand').click(); // Without a controller it opens small.
    const header = page.locator('.full-chat-card .gp-tabs'); // The chat's top row: tabs, + and #.
    await expect(header).toBeVisible();
    expect(await header.evaluate(el => {
      const r=el.getBoundingClientRect();
      return el.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2));
    })).toBe(true);

  });
}

test('an account-server refusal offers no report, and records it without its message',async ({page}) => {
  for (const [filename,body] of Object.entries(mockAssets)) {
    await page.route('**/assets/760/'+filename,r=>r.fulfill({body}));
  }
  await page.addInitScript(fakeController);
  await page.goto('/jamera.html?tv=1&autologin=0&telemetry=0&proxy=ws://127.0.0.1:18090');
  await expect.poll(()=>page.evaluate(()=>window.padPolls)).toBeGreaterThan(0);
  await tap(page,9);
  await page.getByLabel('Account number',{exact:true}).fill('58401');
  await page.getByLabel('Password',{exact:true}).fill('mock');
  await page.getByRole('button',{name:'Log in'}).click();
  await expect(page.locator('[data-role=error]')).toHaveText('Mock login refused.');
  await expect(page.getByRole('link',{name:'Save diagnostics'})).toHaveCount(0);
  const text=await page.evaluate(async () => (await import('/src/lib/diagnostics.ts')).diagnosticsText());
  expect(JSON.parse(text)).toContainEqual({level:'error',message:'Account login refused',time:expect.any(String)});
  expect(text).not.toContain('Mock login refused');
});

test('controller can download and dismiss a report on the login page',async ({page}) => {
  await page.addInitScript(fakeController);
  await page.goto('/jamera.html?tv=1&autologin=0&telemetry=0&proxy=ws://127.0.0.1:18090');
  await expect.poll(()=>page.evaluate(()=>window.padPolls)).toBeGreaterThan(0);
  await tap(page,9);
  await expect(page.getByRole('button',{name:'Edit Account number'})).toBeFocused();
  await page.evaluate(async () => (await import('/src/lib/diagnostics.ts')).recordFailure('Asset loading failed'));
  const link=page.getByRole('link',{name:'Save diagnostics'});
  await expect(link).toBeVisible();
  // A report must leave the parent login controls reachable without dismissing it.
  await tap(page,13);
  await expect(page.getByRole('button',{name:'Edit Password'})).toBeFocused();
  const [download]=await Promise.all([page.waitForEvent('download'),select(page,'.jamera-login','Save diagnostics')]);
  expect(await readFile(await download.path(),'utf8')).toContain('Asset loading failed');
  await tap(page,1);
  await expect(link).toHaveCount(0);
});

test('a short phone can reach both failure actions below the character list', async ({page}) => {
  await page.setViewportSize({width:844,height:390});
  for (const [file,body] of Object.entries(mockAssets)) {
    await page.route('**/assets/760/'+file, route=>route.fulfill({body}));
  }
  await page.goto('/jamera.html?tv=0&autologin=0&telemetry=0&proxy=ws://127.0.0.1:18090');
  await page.getByLabel('Account number',{exact:true}).fill('1');
  await page.getByLabel('Password',{exact:true}).fill('mock');
  await page.getByRole('button',{name:'Log in'}).click();
  await expect(page.getByRole('button',{name:/Trinity/})).toBeVisible();
  await page.evaluate(async () => (await import('/src/lib/diagnostics.ts')).recordFailure('Game renderer failed to start'));
  const login = page.locator('.jamera-login');
  await expect(login.getByRole('link',{name:'Save diagnostics'})).toBeInViewport({ratio:1});
  await expect(login.getByRole('button',{name:'Dismiss diagnostics'})).toBeInViewport({ratio:1});
  await login.getByRole('button',{name:'Dismiss diagnostics'}).click();
  await expect(login.getByRole('link',{name:'Save diagnostics'})).toHaveCount(0);
});
