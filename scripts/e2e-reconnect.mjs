import { expect, test } from '@playwright/test';
import { fakeController, select, tap } from './controller-flow.mjs';
import { mockAssets } from './mock-assets.mjs';

async function enter(page, account = '1', tv = false, gamepad = false) {
  for (const [file, body] of Object.entries(mockAssets)) await page.route('**/assets/760/'+file, route => route.fulfill({body}));
  await page.goto('/jamera.html?autologin=0&telemetry=0&proxy=ws://127.0.0.1:18090&tv='+Number(tv)+'&gamepad='+Number(gamepad));
  await page.getByLabel('Account number').fill(account);
  await page.getByLabel('Password',{exact:true}).fill('mock-session-only');
  await page.getByRole('button',{name:'Log in'}).click();
  await page.getByRole('button',{name:/Trinity/}).click();
  await page.waitForFunction(() => window.jameraWorld?.playerCreatureId);
}

async function drop(page, reason = 'fixture drop session') {
  await page.locator('.game-menu-btn').click();
  await page.locator('.game-menu-pane').getByRole('button',{name:'Chat',exact:true}).click();
  await page.locator('.full-chat-input-row input').fill(reason);
  await page.locator('.full-chat-input-row button').click();
  await expect(page.locator('.jamera-login')).toBeVisible();
}

test('login field lifetime across visibility changes, an actual drop, logout and account edits', async ({page}) => {
  await enter(page);
  const existingPassword = () => page.getByLabel('Password',{exact:true}).evaluate(el => el.value === 'mock-session-only');
  expect(await existingPassword()).toBe(true);
  await page.evaluate(() => {
    document.dispatchEvent(new Event('visibilitychange'));
    window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }));
    window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
  });
  expect(await existingPassword()).toBe(true);
  await drop(page);
  expect(await existingPassword()).toBe(true);
  await page.getByLabel('Account number').fill('2');
  await expect(page.getByRole('button',{name:'Reconnect'})).toHaveCount(0);
  expect(await existingPassword()).toBe(true);
  await page.getByRole('button',{name:'Log in'}).click();
  await page.getByRole('button',{name:/Trinity/}).click();
  await page.locator('.game-menu-btn').click();
  await page.getByRole('button',{name:'Log out',exact:true}).click();
  await expect(page.locator('.jamera-login')).toBeVisible();
  expect(await existingPassword()).toBe(true);
  await expect(page.getByRole('button',{name:'Reconnect'})).toHaveCount(0);
  await page.reload();
  expect(await existingPassword()).toBe(false);
});

test('an unexpected loss offers a report on the recovery screen and reconnect clears it', async ({page}) => {
  await enter(page);
  await drop(page);
  const link = page.locator('.jamera-login').getByRole('link', {name:'Save diagnostics'});
  await expect(link).toBeVisible();
  const [download] = await Promise.all([page.waitForEvent('download'), link.click()]);
  expect(download.suggestedFilename()).toMatch(/diagnostic/);
  await page.getByRole('button',{name:'Reconnect'}).click();
  await expect(page.locator('.game-menu-btn')).toBeVisible();
  await expect(page.getByRole('link',{name:'Save diagnostics'})).toHaveCount(0);
  await page.locator('.game-menu-btn').click();
  await page.getByRole('button',{name:'Log out',exact:true}).click();
  await expect(page.locator('.jamera-login')).toBeVisible();
  await expect(page.getByRole('link',{name:'Save diagnostics'})).toHaveCount(0);
});

test('mock drop reconnects to the second character originally selected', async ({page}) => {
  await enter(page,'46811');
  await drop(page);
  await page.getByRole('button',{name:/Reconnect/}).click({timeout:4000});
  await expect(page.locator('.jamera-login')).toBeHidden();
  await page.waitForFunction(() => window.jameraWorld?.getCreature(window.jameraWorld.playerCreatureId)?.name === 'Trinity');
});


test('a refusal backs off and stops after three attempts without storing the credential', async ({page}) => {
  await enter(page,'46803');
  await drop(page,'fixture refuse reconnect');
  const retry = page.getByRole('button',{name:'Reconnect',exact:true});
  for (let i = 0; i < 3; i++) {
    await retry.click();
    if (i < 2) {
      await expect(page.getByText('Mock login refused.')).toBeVisible();
      await expect(retry).toBeDisabled();
      await expect(retry).toBeEnabled();
    }
  }
  await expect(page.getByText(/Reconnect attempts exhausted/)).toBeVisible();
  await expect(retry).toHaveCount(0);
  expect(await page.evaluate(() => [localStorage,sessionStorage].every(storage =>
    Object.values(storage).every(value => !value.includes('mock-session-only'))))).toBe(true);
});

test('controller Reconnect returns to the same character and subsequent deliberate logout stays logged out', async ({page}) => {
  await page.setViewportSize({width:1280,height:720});
  await page.addInitScript(fakeController);
  await enter(page,'46804',true);
  await page.waitForFunction(() => window.padPolls > 2);
  await tap(page,10);
  await drop(page);
  await select(page,'[data-pad-dialog]', 'Reconnect');
  await expect(page.locator('.jamera-login')).toBeHidden();
  await page.waitForFunction(() => window.jameraWorld?.playerCreatureId);
  await page.locator('.game-menu-btn').click();
  await page.getByRole('button',{name:'Log out',exact:true}).click();
  await expect(page.locator('.jamera-login')).toBeVisible();
  await expect(page.getByRole('button',{name:'Reconnect'})).toHaveCount(0);
});

test.describe('touchscreen', () => {
  test.use({hasTouch:true,isMobile:true});
  test('a close delivered just after the page becomes visible still reconnects once', async ({page}) => {
    let games = 0;
    page.on('websocket', ws => { if (ws.url().endsWith('/game')) games++; });
    await page.addInitScript(fakeController);
    await enter(page,'46807',false,true);
    await page.evaluate(() => {
      Object.defineProperty(document,'hidden',{value:true,configurable:true});
      document.dispatchEvent(new Event('visibilitychange'));
      Object.defineProperty(document,'hidden',{value:false,configurable:true});
      document.dispatchEvent(new Event('visibilitychange'));
      window.dropMockSession();
    });
    await expect.poll(() => games).toBe(2);
    await expect(page.locator('.jamera-login')).toBeHidden();
    await expect(page.getByRole('dialog',{name:/Game connection closed/})).toHaveCount(0);
    await page.evaluate(() => window.dropMockSession());
    await expect(page.getByRole('dialog',{name:/Game connection closed/})).toBeVisible();
    expect(games).toBe(2);
  });

  test('returning to the page makes only one automatic attempt',async ({page}) => {
    let logins = 0;
    page.on('websocket', ws => { if (ws.url().endsWith('/login')) logins++; });
    await enter(page,'46805');
    await drop(page,'fixture refuse reconnect');
    const visible = () => page.evaluate(() => {
      Object.defineProperty(document,'hidden',{value:true,configurable:true});
      document.dispatchEvent(new Event('visibilitychange'));
      Object.defineProperty(document,'hidden',{value:false,configurable:true});
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await visible();
    await expect(page.getByText('Mock login refused.')).toBeVisible();
    await expect(page.getByRole('button',{name:'Reconnect'})).toBeEnabled();
    await visible();
    await page.waitForTimeout(250);
    expect(logins).toBe(2);
  });
});


test('a game-handshake refusal during TV reconnect leaves the backoff and exit on screen', async ({page}) => {
  await page.setViewportSize({width:1280,height:720});
  await page.addInitScript(fakeController);
  await enter(page,'46808',true);
  await page.waitForFunction(() => window.padPolls > 2);
  await tap(page,10);
  await drop(page,'fixture refuse game reconnect');
  await select(page,'[data-pad-dialog]','Reconnect');
  await expect(page.getByText('Mock character refused.')).toBeVisible();
  await expect(page.getByRole('dialog',{name:/Game connection closed/})).toHaveCount(0);
  await select(page,'.jamera-login','Return to login');
  await expect(page.getByRole('button',{name:'Reconnect'})).toHaveCount(0);
});

test('give up while the login request is awaiting a character list never re-enters a game', async ({page}) => {
  let games = 0, logins = 0, held;
  page.on('websocket', ws => { if (ws.url().endsWith('/game')) games++; });
  await page.routeWebSocket(/\/login$/, route => {
    if (++logins === 1) { route.connectToServer(); return; }
    held = route;
  });
  await enter(page,'46809');
  await drop(page);
  await page.getByRole('button',{name:'Reconnect'}).click();
  await expect.poll(() => Boolean(held)).toBe(true);
  await page.getByRole('button',{name:'Return to login'}).click();
  await expect(page.getByRole('button',{name:'Log in'})).toBeEnabled();
  await expect(page.getByRole('button',{name:'Reconnect'})).toHaveCount(0);
  expect(games).toBe(1);
});


test('cancelling a queued reconnect returns to the login form and disarms every retry', async ({page}) => {
  let gameConnections = 0;
  page.on('websocket', ws => { if (ws.url().endsWith('/game')) gameConnections++; });
  await enter(page, '46810');
  await drop(page);
  await page.getByRole('button', {name: 'Reconnect', exact: true}).click();
  await expect(page.getByRole('button', {name: 'Cancel queue'})).toBeVisible();
  await page.getByRole('button', {name: 'Cancel queue'}).click();
  await expect(page.getByRole('button', {name: 'Log in'})).toBeEnabled();
  await expect(page.getByRole('button', {name: 'Reconnect', exact: true})).toHaveCount(0);
  await expect(page.getByRole('button', {name: 'Return to login'})).toHaveCount(0);
  await page.waitForTimeout(4500);
  expect(gameConnections).toBe(2); // initial admission and queued reconnect
});
