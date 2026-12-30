import { expect, test } from '@playwright/test';
import { fakeController, openMenu, select, tap } from './controller-flow.mjs';
import { mockAssets } from './mock-assets.mjs';

async function enter(page, account = '1', tv = false, gamepad = false) {
  for (const [file, body] of Object.entries(mockAssets)) await page.route('**/assets/760/'+file, route => route.fulfill({body}));
  await page.goto('/play.html?autologin=0&telemetry=0&proxy=ws://127.0.0.1:18090&tv='+Number(tv)+'&gamepad='+Number(gamepad));
  await page.getByLabel('Account number',{exact:true}).fill(account);
  await page.getByLabel('Password',{exact:true}).fill('mock-session-only');
  await page.getByRole('button',{name:'Log in'}).click();
  await page.getByRole('button',{name:/Trinity/}).click();
  await page.waitForFunction(() => window.jameraWorld?.playerCreatureId);
}

async function drop(page, reason = 'fixture drop session') {
  await openMenu(page);
  await page.locator('.game-menu-pane').getByRole('button',{name:'Chat',exact:true}).click();
  if (await page.locator('.quick-chat-expand').isVisible()) await page.locator('.quick-chat-expand').click(); // Without a controller it opens small.
  await page.locator('.full-chat-input-row input').fill(reason);
  // The first new try can succeed before another frame is drawn: every change of the login page counts.
  await page.evaluate(() => {
    const login = document.querySelector('.jamera-login');
    window.lostConnection = new Promise(done => new MutationObserver(() => { if (!login.hidden) done(); }).observe(login,{attributes:true}));
  });
  await page.locator('.full-chat-input-row button').click();
  await page.evaluate(() => window.lostConnection);
}

/** Decide what happens to each account login: pass, stay silent, or close with a proxy code. */
async function gateLogins(page) {
  const gate = { mode: 'pass', logins: 0 };
  await page.routeWebSocket(/\/login(\?|$)/, route => {
    gate.logins++;
    if (gate.mode === 'pass') route.connectToServer();
    else if (gate.mode !== 'silent') setTimeout(() => route.close(gate.mode), 50);
  });
  return gate;
}
const LIMIT = { code: 1013, reason: 'too many logins, wait a minute' };
/** Tried again after 0, 1, 2, 4 and 8 seconds; at a limit at least 5 seconds lie between two tries. */
const RESTARTING = { code: 1012, reason: '' };
const lost = page => page.getByRole('group', { name: 'Connection lost' });
/** The first 8 seconds show only a small line over the game; then the message comes. */
const spoken = {timeout:12_000};
const soon = page => page.locator('.back-soon');
const inGame = page => expect(page.locator('.jamera-login')).toBeHidden();
/** The controller cannot leave the message for its first moment. */
const pastStrayPress = page => page.waitForTimeout(1600);

test('login field lifetime across visibility changes, an actual drop, logout and account edits', async ({page}) => {
  const gate = await gateLogins(page);
  await enter(page);
  const existingPassword = () => page.getByLabel('Password',{exact:true}).evaluate(el => el.value === 'mock-session-only');
  expect(await existingPassword()).toBe(true);
  await page.evaluate(() => {
    document.dispatchEvent(new Event('visibilitychange'));
    window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }));
    window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
  });
  expect(await existingPassword()).toBe(true);
  gate.mode = LIMIT;
  await drop(page);
  await expect(lost(page)).toBeVisible(spoken);
  await page.getByRole('button',{name:'Return to login'}).click();
  gate.mode = 'pass';
  expect(await existingPassword()).toBe(true);
  await page.getByLabel('Account number',{exact:true}).fill('2');
  await page.getByLabel('Password',{exact:true}).fill('mock-session-only');
  await expect(lost(page)).toBeHidden();
  expect(await existingPassword()).toBe(true);
  await page.getByRole('button',{name:'Log in'}).click();
  await page.getByRole('button',{name:/Trinity/}).click();
  await openMenu(page);
  const before = gate.logins;
  await page.getByRole('button',{name:'Log out',exact:true}).click();
  await expect(page.locator('.jamera-login')).toBeVisible();
  expect(await existingPassword()).toBe(true);
  // Logging out leads to the characters, never back into the game.
  await expect(page.getByRole('button',{name:/Trinity/})).toBeVisible();
  await page.waitForTimeout(1500);
  await expect(lost(page)).toBeHidden();
  expect(gate.logins).toBe(before + 1);
  await page.reload();
  expect(await existingPassword()).toBe(false);
});

test('an unexpected loss shows only its own message, without a report', async ({page}) => {
  const gate = await gateLogins(page);
  await enter(page);
  gate.mode = LIMIT;
  await drop(page);
  await expect(lost(page)).toBeVisible(spoken);
  await expect(page.getByRole('link',{name:'Save diagnostics'})).toHaveCount(0);
  gate.mode = 'pass';
  await expect(page.locator('.jamera-login')).toBeHidden({timeout:15_000}); // Turned away once: the next try comes after 5 seconds.
  // The chat was open, and still is.
  await expect(page.locator('.full-chat')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('.full-chat')).toBeHidden();
  await expect(page.getByRole('link',{name:'Save diagnostics'})).toHaveCount(0);
  await openMenu(page);
  await page.getByRole('button',{name:'Log out',exact:true}).click();
  await expect(page.locator('.jamera-login')).toBeVisible();
  await expect(page.getByRole('link',{name:'Save diagnostics'})).toHaveCount(0);
});

test('a drop returns to the second character originally selected without a press', async ({page}) => {
  await enter(page,'46811');
  const dropped = page.waitForEvent('websocket', ws => new URL(ws.url()).pathname === '/game');
  await openMenu(page);
  await page.locator('.game-menu-pane').getByRole('button',{name:'Chat',exact:true}).click();
  if (await page.locator('.quick-chat-expand').isVisible()) await page.locator('.quick-chat-expand').click(); // Without a controller it opens small.
  await page.locator('.full-chat-input-row input').fill('fixture drop session');
  await page.locator('.full-chat-input-row button').click();
  await dropped;
  await inGame(page);
  await page.waitForFunction(() => window.jameraWorld?.getCreature(window.jameraWorld.playerCreatureId)?.name === 'Trinity');
});

test('a busy proxy is retried with a countdown and plain words, without storing the credential', async ({page}) => {
  const gate = await gateLogins(page);
  await enter(page);
  gate.mode = LIMIT;
  await drop(page);
  await expect(lost(page)).toContainText('Too many logins, wait a minute.', spoken);
  await expect(lost(page)).toContainText(/Reconnecting in \d+ s \(attempt [3-9]\)/, {timeout:8000});
  expect(await page.evaluate(() => [localStorage,sessionStorage].every(storage =>
    Object.values(storage).every(value => !value.includes('mock-session-only'))))).toBe(true);
  gate.mode = {code:1011,reason:'target'};
  await page.getByRole('button',{name:'Try now'}).click();
  await expect(lost(page)).toContainText('The game server is not available');
  gate.mode = 'pass';
  const before = gate.logins;
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await inGame(page);
  expect(gate.logins).toBe(before + 1);
});

test('a first login turned away at a connection limit shows only the reason and waits for the player', async ({page}) => {
  const gate = await gateLogins(page);
  gate.mode = LIMIT;
  await page.goto('/play.html?tv=0&autologin=0&telemetry=0&proxy=ws://127.0.0.1:18090');
  await page.getByLabel('Account number',{exact:true}).fill('1');
  await page.getByLabel('Password',{exact:true}).fill('mock-session-only');
  await page.getByRole('button',{name:'Log in'}).click();
  await expect(page.getByText('Too many logins, wait a minute.',{exact:true})).toBeVisible();
  await page.waitForTimeout(2500);
  await expect(page.getByText('Cannot reach the server')).toBeHidden();
  expect(gate.logins).toBe(1);
  gate.mode = 'pass';
  await page.getByRole('button',{name:'Log in'}).click();
  await expect(page.getByRole('button',{name:/Trinity/})).toBeVisible();
});

test('earlier chat messages survive a reconnect, and are gone when the player gives it up', async ({page}) => {
  const gate = await gateLogins(page);
  await enter(page);
  await drop(page);
  await inGame(page);
  const openChat = async () => {
    if (await page.locator('.full-chat').isVisible()) return; // It stays open over a reconnect.
    await openMenu(page);
    await page.locator('.game-menu-pane').getByRole('button',{name:'Chat',exact:true}).click();
    if (await page.locator('.quick-chat-expand').isVisible()) await page.locator('.quick-chat-expand').click(); // Without a controller it opens small.
  };
  const message = page.locator('.full-chat-input-row input'), earlier = page.locator('.full-chat .chat-earlier');
  await openChat();
  await earlier.click();
  await expect(message).toHaveValue('fixture drop session');
  gate.mode = LIMIT;
  await page.locator('.full-chat-input-row button').click();
  await expect(lost(page)).toBeVisible(spoken);
  await page.getByRole('button',{name:'Return to login'}).click();
  gate.mode = 'pass';
  await page.getByRole('button',{name:'Log in'}).click();
  await page.getByRole('button',{name:/Trinity/}).click();
  await inGame(page);
  await openChat();
  await expect(earlier).toBeHidden();
});

test('a final login refusal stops at the form with the server text', async ({page}) => {
  const gate = await gateLogins(page);
  await enter(page,'46803');
  await drop(page,'fixture refuse reconnect');
  await expect(page.getByText('Mock login refused.')).toBeVisible();
  await expect(lost(page)).toBeHidden();
  await expect(page.getByRole('button',{name:'Log in'})).toBeEnabled();
  await page.waitForTimeout(2500);
  expect(gate.logins).toBe(2);
});

for (const [device, size] of Object.entries({ computer: { width: 1280, height: 800 }, 'phone upright': { width: 393, height: 852 }, 'phone on its side': { width: 852, height: 393 }, tv: { width: 1920, height: 1080 } })) {
  test(`a game that the server ends goes to the characters with its words, on ${device} (#1268)`, async ({page}, info) => {
    await page.setViewportSize(size);
    if (device === 'tv') await page.addInitScript(fakeController);
    const gate = await gateLogins(page);
    await enter(page, '1', device === 'tv');
    if (device === 'tv') { await page.waitForFunction(() => window.padPolls > 2); await tap(page, 10); }
    await drop(page, 'fixture training statue');
    await expect(page.getByText('You are training now. Come back after more than 10 minutes to get your skills.')).toBeInViewport({ ratio: 1 });
    await expect(page.getByRole('button', { name: /Trinity/ })).toBeEnabled();
    await expect(lost(page)).toBeHidden();
    await page.waitForTimeout(2500);
    expect(gate.logins).toBe(2); // The list only: the character stays out until the player says so.
    await expect(page.locator('.jamera-login')).toBeVisible();
    await expect(page.getByText('Copy diagnostics')).toBeHidden();
    await page.screenshot({ path: info.outputPath('statue.png') });
    if (device === 'tv') await tap(page, 0); else await page.getByRole('button', { name: /Trinity/ }).click();
    await inGame(page);
  });
}

test('a controller alone waits, tries now, returns to login and stays logged out after logout', async ({page}) => {
  await page.setViewportSize({width:1280,height:720});
  await page.addInitScript(fakeController);
  const gate = await gateLogins(page);
  await enter(page,'46804',true);
  await page.waitForFunction(() => window.padPolls > 2);
  await tap(page,10);
  gate.mode = RESTARTING;
  // Back pressed as the connection drops belongs to the game. Pressed by the
  // page itself: a slow test machine would come after the moment for that.
  await page.evaluate(() => {
    const button = window.testPad.buttons[1];
    const press = () => {
      if (![...document.querySelectorAll('button')].some(b => b.textContent === 'Try now' && b.getClientRects().length)) return requestAnimationFrame(press);
      const until = window.padPolls + 4;
      Object.assign(button,{pressed:true,value:1});
      const release = () => window.padPolls < until ? requestAnimationFrame(release) : (Object.assign(button,{pressed:false,value:0}), window.backPressed = true);
      release();
    };
    press();
  });
  await drop(page);
  const tryNow = page.getByRole('button',{name:'Try now'});
  await expect(tryNow).toBeFocused(spoken);
  const box = await lost(page).boundingBox();
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(1280);
  expect(box.y + box.height).toBeLessThanOrEqual(720);
  await page.waitForFunction(() => window.backPressed);
  await expect(lost(page)).toBeVisible();
  await expect(lost(page)).toContainText(/attempt [4-9]/, {timeout:9000});
  gate.mode = 'pass';
  await tap(page,0);
  await inGame(page);
  await page.waitForFunction(() => window.jameraWorld?.playerCreatureId);
  gate.mode = LIMIT;
  await page.evaluate(() => window.dropMockSession());
  await expect(lost(page)).toBeVisible(spoken);
  await pastStrayPress(page);
  await select(page,'.jamera-login','Return to login');
  await expect(lost(page)).toBeHidden();
  await expect(page.getByRole('button',{name:'Log in'})).toBeFocused();
  gate.mode = 'pass';
  await tap(page,0);
  await expect(page.getByRole('button',{name:/Trinity/})).toBeVisible();
  await page.getByRole('button',{name:/Trinity/}).click();
  await inGame(page);
  await openMenu(page);
  await page.getByRole('button',{name:'Log out',exact:true}).click();
  await expect(page.locator('.jamera-login')).toBeVisible();
  await expect(lost(page)).toBeHidden();
});

test('a button held through the drop presses nothing', async ({page}) => {
  await page.setViewportSize({width:1280,height:720});
  await page.addInitScript(fakeController);
  const gate = await gateLogins(page);
  await enter(page,'46806',true);
  await page.waitForFunction(() => window.padPolls > 2);
  await tap(page,10);
  gate.mode = 'silent';
  await page.evaluate(() => { window.testPad.buttons[0] = {pressed:true,value:1}; window.testPad.timestamp++; });
  await page.evaluate(() => window.dropMockSession());
  await expect(lost(page)).toContainText('attempt 1', spoken);
  await pastStrayPress(page);
  await expect(lost(page)).toContainText('attempt 1');
  expect(gate.logins).toBe(2);
});

test.describe('touchscreen', () => {
  test.use({hasTouch:true,isMobile:true});
  test('returning to the page tries at once', async ({page}) => {
    const gate = await gateLogins(page);
    await page.addInitScript(fakeController);
    await enter(page,'46807',false,true);
    gate.mode = RESTARTING;
    await page.evaluate(() => window.dropMockSession());
    await expect(lost(page)).toContainText(/Reconnecting in \d+ s \(attempt [4-9]\)/, spoken);
    gate.mode = 'pass';
    const before = gate.logins;
    await page.evaluate(() => {
      Object.defineProperty(document,'hidden',{value:true,configurable:true});
      document.dispatchEvent(new Event('visibilitychange'));
      Object.defineProperty(document,'hidden',{value:false,configurable:true});
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await inGame(page);
    expect(gate.logins).toBe(before + 1);
  });
});

test('a final game-login refusal during TV reconnect stops at the form with the server text', async ({page}) => {
  await page.setViewportSize({width:1280,height:720});
  await page.addInitScript(fakeController);
  await enter(page,'46808',true);
  await page.waitForFunction(() => window.padPolls > 2);
  await tap(page,10);
  await drop(page,'fixture refuse game reconnect');
  await expect(page.getByText('Mock character refused.')).toBeVisible();
  await expect(lost(page)).toBeHidden();
  await expect(page.getByRole('button',{name:'Log in'})).toBeEnabled();
});

test('give up while the login request is awaiting a character list never re-enters a game', async ({page}) => {
  let games = 0;
  page.on('websocket', ws => { if (new URL(ws.url()).pathname === '/game') games++; });
  const gate = await gateLogins(page);
  await enter(page,'46809');
  gate.mode = 'silent';
  await drop(page);
  await expect.poll(() => gate.logins).toBe(2);
  await page.getByRole('button',{name:'Return to login'}).click();
  await expect(page.getByRole('button',{name:'Log in'})).toBeVisible();
  await expect(lost(page)).toBeHidden();
  expect(games).toBe(1);
});

test('cancelling a queued reconnect returns to the login form and disarms every retry', async ({page}) => {
  let gameConnections = 0;
  page.on('websocket', ws => { if (new URL(ws.url()).pathname === '/game') gameConnections++; });
  await enter(page, '46810');
  await drop(page);
  await expect(page.getByRole('button', {name: 'Cancel queue'})).toBeVisible();
  await page.getByRole('button', {name: 'Cancel queue'}).click();
  await expect(page.getByRole('button', {name: 'Log in'})).toBeVisible();
  await expect(lost(page)).toBeHidden();
  await page.waitForTimeout(4500);
  expect(gameConnections).toBe(2); // initial admission and queued reconnect
});

/** The game's own line, which can go silent as on a phone that slept: nothing closes it, nothing arrives. */
async function silentLine(page) {
  const line = { silent: false, games: 0 };
  await page.routeWebSocket(/\/game(\?|$)/, route => {
    const server = route.connectToServer(), mine = ++line.games;
    const passes = () => !line.silent || mine > 1;
    route.onMessage(data => { if (passes()) server.send(data); });
    server.onMessage(data => { if (passes()) route.send(data); });
  });
  return line;
}
const surfaces = ['.hud', '.game-menu-btn', '.minimap', '.touch-hotkeys', 'body > canvas'];
/** The game as it was, once, with no login page over it. */
async function stillThere(page) {
  for (const name of surfaces) await expect(page.locator(name)).toHaveCount(1);
  await expect(page.locator('.hud')).toBeVisible();
  await expect(page.locator('.login-backdrop, .last-picture')).toHaveCount(0);
}

for (const [name, viewport] of [['upright', {width:390,height:844}], ['sideways', {width:844,height:390}]]) {
  test.describe('a phone held ' + name, () => {
    test.use({hasTouch:true,isMobile:true,viewport});
    test('keeps the game in view while a lost line comes back (#1221)', async ({page}) => {
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      await page.addInitScript(fakeController);
      const gate = await gateLogins(page);
      await enter(page,'46820',false,true);
      await page.waitForFunction(() => !document.querySelector('.login-backdrop'));
      const modes = await page.evaluate(() => localStorage.getItem('otclient.combatModes'));
      await page.evaluate(() => window.jameraChat.manager.handleMessage({senderName:'Neo',messageType:'say',text:'Are you there?',timestamp:Date.now()}));
      const tabs = () => page.evaluate(() => window.jameraChat.manager.channelList.map(channel => channel.name));
      const before = await tabs();
      gate.mode = RESTARTING;
      await page.evaluate(() => window.dropMockSession());
      await expect(soon(page)).toHaveText('Back in a moment…');
      await stillThere(page);
      await expect(lost(page)).toBeHidden();
      await expect(page.getByRole('button',{name:'Log in'})).toBeHidden();
      // A press on the game does nothing, and breaks nothing.
      const box = await page.locator('.touch-hotkeys').boundingBox();
      await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
      await page.keyboard.press('ArrowUp');
      gate.mode = 'pass';
      await inGame(page);
      await expect(soon(page)).toHaveCount(0);
      await stillThere(page);
      // Lost for longer: the message stands over the game, whole.
      gate.mode = RESTARTING;
      await page.evaluate(() => window.dropMockSession());
      await expect(lost(page)).toBeVisible(spoken);
      const panel = await lost(page).boundingBox();
      expect(panel.y).toBeGreaterThanOrEqual(0);
      expect(panel.y + panel.height).toBeLessThanOrEqual(viewport.height);
      gate.mode = 'pass';
      await page.getByRole('button',{name:'Try now'}).tap();
      await inGame(page);
      await stillThere(page);
      expect(await page.evaluate(() => localStorage.getItem('otclient.combatModes'))).toBe(modes);
      expect(await tabs()).toEqual(before);
      expect(await page.evaluate(() => window.jameraChat.manager.getChannel(0).messages.map(m => m.text))).toContain('Are you there?');
      expect(errors).toEqual([]);
    });
  });
}

test('a line that died while the page was away is found out on the way back (#1221)', async ({page}) => {
  test.setTimeout(60_000);
  const line = await silentLine(page);
  await enter(page,'46821');
  await page.waitForFunction(() => !document.querySelector('.login-backdrop'));
  line.silent = true;
  const show = hidden => page.evaluate(hidden => {
    Object.defineProperty(document,'hidden',{value:hidden,configurable:true});
    document.dispatchEvent(new Event('visibilitychange'));
  }, hidden);
  await show(true);
  await page.waitForTimeout(1000);
  await show(false);
  // This version's server is not asked: its own next ping is waited for, up to 12 seconds, the first 6 without a word.
  await expect(soon(page)).toBeVisible({timeout:12_000});
  await stillThere(page);
  await expect.poll(() => line.games, {timeout:20_000}).toBe(2);
  await inGame(page);
  await expect(soon(page)).toHaveCount(0);
  await stillThere(page);
});

for (const [name, viewport, tv] of [['upright', {width:390,height:844}], ['sideways', {width:844,height:390}], ['computer', {width:1280,height:720}], ['tv', {width:1920,height:1080}, true]]) {
  test.describe('a page that was thrown away, ' + name, () => {
    const touch = viewport.width < 1000;
    test.use({hasTouch:touch,isMobile:touch,viewport});
    test('is one press away from the character played last (#1083)', async ({page}, info) => {
      if (tv) await page.addInitScript(fakeController);
      await enter(page,'46822',!!tv,!!tv);
      await page.reload();
      const back = page.getByRole('button',{name:'Back to Trinity',exact:true}), account = page.getByLabel('Account number',{exact:true});
      await expect(back).toBeInViewport({ratio:1});
      await expect(page.getByRole('button',{name:'Log in',exact:true})).toBeInViewport({ratio:1});
      // An ordinary long name has room too.
      const room = await back.evaluate(el => { const text = el.textContent; el.textContent = 'Back to Brugmar Ironfist'; const room = [el.scrollWidth, el.clientWidth]; el.textContent = text; return room; });
      expect(room[0]).toBeLessThanOrEqual(room[1]);
      await info.attach('login page', {body:await page.screenshot({path:info.outputPath('login.png')}),contentType:'image/png'});
      const press = () => tv ? select(page,'.jamera-login','Back to Trinity') : touch ? back.tap() : back.click();
      await press();
      if (!tv) await expect(account).toBeFocused(); // Nothing filled in yet.
      if (tv) return;
      await account.fill('46822');
      await page.getByLabel('Password',{exact:true}).fill('mock-session-only');
      await press();
      await page.waitForFunction(() => window.jameraWorld?.playerCreatureId);
      await inGame(page);
    });
  });
}
