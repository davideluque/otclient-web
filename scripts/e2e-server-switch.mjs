import { expect, test } from '@playwright/test';
import { fakeController, press, select, tap } from './controller-flow.mjs';
import { mockAssets } from './mock-assets.mjs';

// The dev server is configured with the 7.6 mock as "live" and the 8.60 mock's proxy as "local".
const LIVE = 'ws://127.0.0.1:18090/', LOCAL = 'ws://127.0.0.1:28090/';

test('a controller switches between the live and local server, and the device remembers it', async ({page}) => {
  await page.setViewportSize({width:1280,height:720});
  await page.addInitScript(fakeController);
  const sockets = [];
  page.on('websocket', ws => { const at = ws.url().split('?')[0]; if (/\/(login|game)$/.test(at)) sockets.push(at); });
  await page.goto('/jamera.html?gamepad=1&autologin=0&telemetry=0');
  await page.waitForFunction(() => window.padPolls > 2);
  await tap(page,9);
  await expect(page.getByRole('button',{name:'Server: Live'})).toBeVisible();
  // The press reloads the page, which can end the helper's own evaluate call.
  await select(page,'.jamera-login','Server: Live').catch(error => { if (!/navigation/.test(error.message)) throw error; });
  const local = page.getByRole('button',{name:'Server: Local'});
  await expect(local).toBeVisible();

  await page.goto('/jamera.html?autologin=0&telemetry=0');
  await expect(local).toBeVisible();
  await page.getByLabel('Account number',{exact:true}).fill('1');
  await page.getByLabel('Password',{exact:true}).fill('mock');
  await page.getByRole('button',{name:'Log in'}).click();
  // This server does not know the account's protocol: the page keeps trying.
  await expect.poll(() => sockets.length).toBeGreaterThan(0);
  expect(sockets[0].startsWith(LOCAL)).toBe(true);
});

// #894: the small switch sits at the right end of its row, and going down went past it.
for (const [width, height] of [[1280,720], [1920,1080]]) test('the D-pad reaches every row of the TV login at ' + width, async ({page}, info) => {
  await page.setViewportSize({width,height});
  await page.addInitScript(fakeController);
  // Without these files the page also shows a report about the missing graphics, with its own buttons.
  for (const [file, body] of Object.entries(mockAssets)) await page.route('**/assets/760/'+file, route => route.fulfill({body}));
  await page.goto('/jamera.html?tv=1&autologin=0&telemetry=0');
  await page.waitForFunction(() => window.padPolls > 2);
  await tap(page,9);
  const at = () => page.evaluate(() => {
    const el = document.activeElement;
    return el.name || el.getAttribute('aria-label') || el.textContent;
  });
  await expect.poll(at).toBe('Edit Account number');
  const rows = [], UP = 12, DOWN = 13;
  for (let i = 0; i < 4; i++) { await tap(page,DOWN); rows.push(await at()); }
  expect(rows).toEqual(['Edit Password', 'remember', 'Log in', 'Server: Live']);
  for (let i = 0; i < 4; i++) { await tap(page,UP); rows.push(await at()); }
  expect(rows.slice(4)).toEqual(['Log in', 'remember', 'Edit Password', 'Edit Account number']);
  await tap(page,DOWN); await tap(page,DOWN);
  const remember = page.locator('.login-remember input'), before = await remember.isChecked();
  await page.screenshot({path:info.outputPath('remember-' + width + '.png')});
  await tap(page,0);
  expect(await remember.isChecked()).toBe(!before);
});

test('the live server is the default, never logs in by itself and hides the button in the game', async ({page}) => {
  for (const [file, body] of Object.entries(mockAssets)) await page.route('**/assets/760/'+file, route => route.fulfill({body}));
  const sockets = [], telemetry = [];
  page.on('websocket', ws => { const at = ws.url().split('?')[0]; if (/\/(login|game)$/.test(at)) sockets.push(at); });
  page.on('request', request => { if (request.url().endsWith('/telemetry')) telemetry.push(request.url()); });
  // No autologin=0 or telemetry=0: live must stay quiet on a dev server.
  await page.goto('/jamera.html');
  await expect(page.getByRole('button',{name:'Server: Live'})).toBeVisible();
  await page.waitForTimeout(3000);
  expect(sockets).toEqual([]);
  expect(await page.getByLabel('Password',{exact:true}).inputValue()).toBe('');
  await page.getByLabel('Account number',{exact:true}).fill('1');
  await page.getByLabel('Password',{exact:true}).fill('mock');
  await page.getByRole('button',{name:'Log in'}).click();
  await expect(page.getByRole('button',{name:/Trinity/})).toBeVisible();
  await expect(page.getByRole('button',{name:/^Server:/})).toBeVisible();
  await page.getByRole('button',{name:/Trinity/}).click();
  await page.waitForFunction(() => window.jameraWorld?.playerCreatureId);
  await expect(page.getByRole('button',{name:/^Server:/})).toHaveCount(0);
  expect(sockets).toEqual([LIVE + 'login', LIVE + 'game']);
  expect(telemetry).toEqual([]);
});

test('an explicit ?proxy= hides the server button', async ({page}) => {
  await page.goto('/jamera.html?autologin=0&telemetry=0&server=local&proxy=ws://127.0.0.1:18090');
  await expect(page.getByRole('button',{name:'Log in'})).toBeVisible();
  await expect(page.getByRole('button',{name:/^Server:/})).toHaveCount(0);
});

const shell = new URL('../platforms/webos/shell/index.html',import.meta.url).href;
const ENTER = 'https://game.example/enter/mock-enter-key-0123';

async function launcher(page, live = {}) {
  await page.addInitScript(fakeController);
  await page.addInitScript(live => {
    if (location.protocol !== 'file:') return;
    window.testPad.connected = false; // Browsers announce a pad with its first press.
    const packaged = {origin:'https://game.example',enterKey:'mock-enter-key-0123',
      local:{origin:'http://127.0.0.1:15180',proxyPort:'18090'},...live};
    Object.defineProperty(window,'tvDefaults',{get:() => packaged,set() {}});
  }, live);
  const seen = [];
  page.on('request', request => { if (/^https?:/.test(request.url())) seen.push(request.url()); });
  await page.route('https://game.example/**', route => route.request().url().includes('/icon-180.png')
    ? route.fulfill({status:401,headers:{'WWW-Authenticate':'Basic realm="x"'},body:''})
    : route.fulfill({contentType:'text/html',body:'<title>Live game</title>'}));
  await page.route('http://127.0.0.1:15180/jamera.html*', route => route.fulfill({contentType:'text/html',body:'<title>Local game</title>'}));
  return seen;
}

test('the TV launcher opens the protected live server by itself after the countdown', async ({page}) => {
  await launcher(page);
  await page.goto(shell);
  await expect(page.locator('#message')).toContainText('Opening Live server in');
  await expect(page.getByRole('button',{name:'Live server'})).toBeFocused();
  await expect(page).toHaveTitle('Live game',{timeout:6000});
  expect(page.url()).toBe(ENTER + '?tv=1&proxy=wss%3A%2F%2Fgame.example%2Fws');
});

test('the TV launcher chooses with the controller, remembers it and keeps the key from the local server', async ({page}) => {
  const seen = await launcher(page);
  await page.goto(shell);
  await page.evaluate(() => new Promise(done => setTimeout(done,600)));
  await page.evaluate(() => { window.testPad.connected = true; });
  await press(page,15);
  await expect(page.getByRole('button',{name:'Local server'})).toBeFocused();
  await page.waitForTimeout(2500); // Moving stops the countdown.
  await expect(page.locator('#message')).toHaveText('Choose a server.');
  await press(page,15,false);
  await page.evaluate(() => { window.testPad.buttons[0].pressed = true; });
  await expect(page).toHaveTitle('Local game');
  expect(seen.some(url => url.includes('mock-enter-key'))).toBe(false);
  // Next time the last choice is preselected; the remote changes it with arrows and OK.
  await page.goto(shell);
  await expect(page.locator('#message')).toContainText('Opening Local server in');
  await page.keyboard.press('ArrowLeft');
  await expect(page.getByRole('button',{name:'Live server'})).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page).toHaveTitle('Live game');
});

test('a button held since before the TV launcher started chooses nothing', async ({page}) => {
  await launcher(page);
  await page.addInitScript(() => {
    if (location.protocol !== 'file:') return;
    window.testPad.connected = true;
    window.testPad.buttons[0].pressed = true;
  });
  await page.goto(shell);
  await page.waitForTimeout(700);
  await expect(page.locator('#message')).toContainText('Opening Live server in');
});

test('the TV launcher skips the choice with one server or a launch from the computer', async ({page}) => {
  await launcher(page, {local:null});
  const shown = [];
  await page.exposeFunction('launcherStatus', text => { shown.push(text); });
  // A report still under way is lost when the page leaves, so the server answers after it.
  await page.route('https://game.example/**', async route => {
    await expect.poll(() => shown.length).toBeGreaterThan(0);
    await route.fallback();
  });
  await page.addInitScript(() => {
    if (location.protocol !== 'file:') return;
    document.addEventListener('DOMContentLoaded', () => {
      const report = () => window.launcherStatus(document.querySelector('#servers').hidden + ' ' + document.querySelector('#message').textContent);
      report();
      new MutationObserver(report).observe(document.body,{childList:true,subtree:true,attributes:true,characterData:true});
    });
  });
  await page.goto(shell);
  await expect(page).toHaveTitle('Live game');
  // Straight to connecting: no choice and no countdown before the first request.
  expect(new Set(shown)).toEqual(new Set(['true Connecting to game.example…']));

  const other = await page.context().newPage();
  await launcher(other);
  await other.addInitScript(() => {
    window.webOSSystem = {launchParams:JSON.stringify({origin:'http://127.0.0.1:15180',proxyPort:'18090'})};
  });
  await other.goto(shell);
  await expect(other).toHaveTitle('Local game');
});

test('a wrong live setting never opens the server that was tried before', async ({page}) => {
  const seen = await launcher(page,{proxyPath:'not a path'});
  await page.route('http://127.0.0.1:15180/icon-180.png*', () => {}); // The local server does not answer yet.
  await page.goto(shell);
  await page.getByRole('button',{name:'Local server'}).click();
  await expect(page.locator('#message')).toContainText('Connecting to 127.0.0.1:15180');
  seen.length = 0;
  await page.getByRole('button',{name:'Live server'}).click();
  await expect(page.locator('#message')).toContainText('settings for this server are not valid');
  await page.waitForTimeout(500);
  expect(seen).toEqual([]);
});
