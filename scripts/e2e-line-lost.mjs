import { expect, test } from '@playwright/test';
import { carriedAssets } from './mock-assets.mjs';
import { fakeController, openMenu, tap } from './controller-flow.mjs';

// #1296: a character that stayed in the game goes on where it was, with its target and its open bags.

const RAT = 0x40000001, ATTACK = 0xa1, CLOSE = 0x87;
const kinds = {
  computer: { viewport: { width: 1280, height: 720 } },
  phone: { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true },
  controller: { viewport: { width: 1280, height: 720 } },
};

for (const [i, [kind, use]] of Object.entries(kinds).entries()) test.describe(kind, () => {
  test.use(use);
  test('the fight and the open bags are there again after a lost connection', async ({ page }, info) => {
    test.setTimeout(120_000);
    const phone = kind === 'phone', pad = kind === 'controller';
    /** What each game connection sent. */
    const lines = [];
    let holdLogin = null;
    await page.routeWebSocket(/\/login(\?|$)/, route => {
      const server = route.connectToServer();
      route.onMessage(async data => { await holdLogin; server.send(data); });
    });
    await page.routeWebSocket(/\/game(\?|$)/, route => {
      const server = route.connectToServer(), sent = [];
      lines.push(sent);
      route.onMessage(message => { if (Buffer.isBuffer(message)) sent.push(message); server.send(message); });
    });
    const targets = line => lines[line].filter(m => m[2] === ATTACK).map(m => m.readUInt32LE(3));
    const closed = line => lines[line].filter(m => m[2] === CLOSE).map(m => m[3]);
    const say = text => page.evaluate(words => window.jameraClient.send(window.jameraClient.getProtocol().chat.buildSay(words)), text);
    let step = 0;
    const picture = name => page.screenshot({ path: info.outputPath('final', `${kind}-${++step}-${name}.png`) });
    const inGame = () => page.waitForFunction(() => window.jameraWorld?.playerCreatureId && window.jameraPixi?.stage.children.length && !document.querySelector('.login-backdrop,.last-picture'));

    for (const [file, body] of Object.entries(carriedAssets)) await page.route('**/assets/760/' + file, r => r.fulfill({ body }));
    if (pad) await page.addInitScript(fakeController);
    await page.goto(`/play.html?autologin=0&telemetry=0&tv=0&gamepad=${Number(pad)}&proxy=ws://127.0.0.1:18090`);
    if (pad) { await page.waitForFunction(() => window.padPolls > 2); await tap(page, 9); }
    // The pretend server keeps this character's bags for the next login. No other test may have the account.
    await page.getByLabel('Account number', { exact: true }).fill(String(46830 + Object.keys(kinds).indexOf(kind)));
    await page.getByLabel('Password', { exact: true }).fill('mock');
    await page.getByRole('button', { name: 'Log in' }).click();
    await page.getByRole('button', { name: /Trinity/ }).click();
    await inGame();
    await say('fixture inventory page');
    await page.waitForFunction(() => window.jameraWorld.getTile(101, 100, 7)?.items.some(item => item.id === 113));
    await page.waitForTimeout(1000); // The tidying up at the start is over.

    /** The line is lost and the character stays in the game. Resolves in the next session, with the same things on the screen. */
    async function loseTheLine() {
      let resume;
      holdLogin = new Promise(done => { resume = done; });
      const line = lines.length;
      await say('fixture lose the line');
      await expect(page.locator('.back-soon')).toBeVisible();
      await picture('line-lost');
      resume();
      await expect.poll(() => lines.length).toBe(line + 1);
      await inGame();
      await page.waitForTimeout(2500); // Everything that a new session tidies up is done.
      return line;
    }

    // The nearest monster, and two bags: the backpack and the one in it.
    const windows = page.locator('.container-pane .window');
    const read = () => windows.evaluateAll(all => all.map(el => {
      const { x, y, width, height } = el.getBoundingClientRect();
      return [el.querySelector('.name').textContent, el.querySelectorAll('.cell.filled').length, x, y, width, height].join();
    }));
    if (pad) {
      await tap(page, 7);
    } else if (phone) {
      if (await page.locator('.quick-chat').isVisible()) await page.locator('.chat-open-btn').tap();
      await page.locator('.touch-attack').tap();
      await page.locator('.menu-quick-btn.backpack').tap();
      await expect(windows).toHaveCount(1);
      await page.waitForTimeout(400); // The server ignores a use that comes at once after another.
      await windows.locator('.cell.filled').nth(2).tap();
      await expect(windows.locator('.cell.filled')).toHaveCount(2); // The bag opened in the place of the backpack.
      await page.waitForTimeout(400);
      await windows.getByRole('button', { name: 'Beside the backpack' }).tap();
    } else {
      await page.keyboard.press('Space');
      await openMenu(page);
      await page.locator('.game-menu-pane').getByRole('button', { name: 'Battle', exact: true }).click();
      await page.keyboard.press('i');
      await page.locator('.inventory-pane [data-place="3"]').click();
      await expect(windows).toHaveCount(1);
      await page.waitForTimeout(400);
      await windows.locator('.cell.filled').nth(2).click({ modifiers: ['Control'] });
    }
    await expect.poll(() => targets(0).at(-1)).toBe(RAT);
    const inventory = page.locator('.inventory-screen'), names = inventory.locator('.inv-name');
    if (pad) {
      await tap(page, 17);
      await expect(names).toHaveText(['Equipment', 'Backpack']);
      await page.waitForTimeout(400); // As above: a use that comes at once after another gets no answer.
      await tap(page, 15); await tap(page, 15); await tap(page, 0);
      await expect(names).toHaveText(['Equipment', 'Backpack', 'Bag']);
    } else await expect(windows).toHaveCount(2);
    await page.waitForTimeout(500);
    const before = await read();
    await picture('before');

    let line = await loseTheLine();
    await picture('after');
    expect(targets(line)).toEqual([RAT]); // The same one, asked for once, and never a stop.
    if (pad) {
      await expect(names).toHaveText(['Equipment', 'Backpack', 'Bag']);
      await tap(page, 17);
      await expect(inventory).toBeHidden();
      await expect(windows).toHaveCount(0);
      await picture('closed');
      await tap(page, 17);
      await expect(names.nth(1)).toHaveText('Backpack');
      return;
    }
    expect(await read()).toEqual(before);
    expect(closed(line)).not.toContain(0);
    expect(closed(line)).not.toContain(1);
    if (!phone) await expect(page.locator('.battle-list .entry.targeted')).toHaveCount(1);

    // The things in them still answer, and a second time is like the first.
    line = await loseTheLine();
    expect(await read()).toEqual(before);
    await windows.last().getByRole('button', { name: 'Close' }).click();
    await expect(windows).toHaveCount(1);
    if (phone) {
      // The whole page comes back as the page, not as small windows.
      await page.locator('.menu-quick-btn.inventory').tap();
      const sheet = page.locator('.inventory-page');
      await expect(sheet.locator('.pack .cell.filled')).toHaveCount(3);
      await picture('page-before');
      await loseTheLine();
      await expect(sheet.locator('.pack .cell.filled')).toHaveCount(3);
      await expect(windows.locator('visible=true')).toHaveCount(0);
      await picture('page-after');
    } else {
      // Stopped before the line is lost: nobody is attacked afterwards.
      await page.locator('.battle-list .entry.targeted').click();
      await expect(page.locator('.battle-list .entry.targeted')).toHaveCount(0);
      line = await loseTheLine();
      expect(targets(line).filter(id => id)).toEqual([]);
      await expect(windows).toHaveCount(1);
      await picture('no-fight');
    }
  });
});
