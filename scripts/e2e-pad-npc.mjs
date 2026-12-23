import { expect, test } from '@playwright/test';
import { fakeController, tap } from './controller-flow.mjs';
import { mockAssets } from './mock-assets.mjs';

// #694: with only the controller, walk up to an NPC, see the prompt, talk,
// trade, buy one item, sell one item and leave. Logging in and placing the
// NPC fixture use the page as setup; the NPC flow itself is pad input only.

const prompt = '.controller-world-action';

async function enter(page) {
  await page.setViewportSize({width:1280,height:720});
  await page.addInitScript(fakeController);
  // Keep the game socket, so a test can have the mock hit the player at an exact moment.
  await page.addInitScript(() => {
    const Pad = window.WebSocket;
    window.WebSocket = class extends Pad {
      constructor(url, protocols) { super(url, protocols); if (new URL(url).pathname === '/game') window.gameSocket = this; }
    };
  });
  for (const [name,body] of Object.entries(mockAssets)) await page.route('**/assets/760/' + name, r => r.fulfill({body}));
  await page.goto('/jamera.html?tv=1&autologin=0&telemetry=0&proxy=ws://127.0.0.1:18090');
  await expect.poll(() => page.evaluate(() => window.padPolls)).toBeGreaterThan(0);
  await tap(page,9);
  await page.getByLabel('Account number').fill('1');
  await page.getByLabel('Password',{exact:true}).fill('1');
  await page.getByRole('button',{name:'Log in'}).click();
  await page.getByRole('button',{name:/Trinity/}).click();
  await page.waitForFunction(() => window.jameraWorld?.getCreature(window.jameraWorld.playerCreatureId));
}

/** Left stick east until the server confirms `x`, then let go and wait for the step to settle. */
async function walkEastTo(page, x) {
  await page.evaluate(() => { window.testPad.axes[0] = 1; });
  try { await page.waitForFunction(x => window.jameraWorld.playerX >= x, x); }
  finally { await page.evaluate(() => { window.testPad.axes[0] = 0; }); }
  await page.waitForTimeout(600);
  return page.evaluate(() => window.jameraWorld.playerX);
}

async function sayThroughChat(page, text) {
  await page.locator('.game-menu-btn').click();
  await page.getByRole('button',{name:'Chat',exact:true}).click();
  await page.locator('.full-chat-input-row input').fill(text);
  await page.locator('.full-chat-input-row button').click();
  await page.locator('.full-chat-close').click();
}

/** A say packet straight on the game socket (0x96, type 1, text): no UI involved. */
async function sayRaw(page, text) {
  await page.evaluate(text => {
    const payload = [0x96, 1, text.length & 0xff, text.length >> 8, ...Array.from(text, c => c.charCodeAt(0))];
    window.gameSocket.send(new Uint8Array([payload.length & 0xff, payload.length >> 8, ...payload]));
  }, text);
}

async function r3(page) {
  await page.evaluate(() => new Promise(done => {
    const button = window.testPad.buttons[11];
    button.value = 1; button.pressed = true;
    requestAnimationFrame(() => { button.value = 0; button.pressed = false; requestAnimationFrame(done); });
  }));
}

const focused = page => page.evaluate(() => document.activeElement?.textContent?.trim() ?? '');

async function insideSafeArea(page, selector) {
  const box = await page.locator(selector).boundingBox();
  expect(box).not.toBeNull();
  expect(box.x).toBeGreaterThanOrEqual(1280 * .05 - 2);
  expect(box.y).toBeGreaterThanOrEqual(720 * .05 - 2);
  expect(box.x + box.width).toBeLessThanOrEqual(1280 * .95 + 2);
  expect(box.y + box.height).toBeLessThanOrEqual(720 * .95 + 2);
}

test('controller talks to an NPC, buys and sells one item and leaves', async ({page}) => {
  await enter(page);
  // Leave the Rat two tiles south behind: a monster close by keeps the combat HUD.
  const x = await walkEastTo(page, 104);
  await sayThroughChat(page, 'fixture npc');
  await page.waitForFunction(x => window.jameraWorld.getAllCreatures().some(c => c.name === 'Sam' && c.x === x + 3), x);

  await expect(page.locator(prompt)).toHaveText('Move closer to talk to Sam');
  await insideSafeArea(page, prompt);

  // Spells keep their buttons while the prompt shows.
  const words = await page.locator('.controller-hud li').nth(2).getAttribute('data-words');
  expect(words).toBeTruthy();
  await tap(page, 2); // □
  await page.waitForFunction(words => window.mockReplies.messages.some(m => m.endsWith(words)), words);
  await expect(page.locator(prompt)).toHaveText('Move closer to talk to Sam');

  await walkEastTo(page, x + 1);
  await expect(page.locator(prompt)).toHaveText('R3 · Talk to Sam');

  await r3(page);
  const talk = page.locator('.npc-talk');
  await expect(talk).toBeVisible();
  await insideSafeArea(page, '.npc-talk');
  await expect(talk.locator('.npc-talk-log')).toContainText('Sam: Hello, Trinity!');
  await expect.poll(() => focused(page)).toBe('Trade');
  await expect(talk.locator('.gp-hints')).toBeVisible();
  await expect(page.locator('.tv-button-guide')).toBeHidden(); // one line of hints only
  await expect(page.locator('.chat-glance-stack')).not.toContainText('Hello, Trinity!'); // said once, in the panel

  // ✕ on Trade: the shop opens with its first entry selected.
  await tap(page, 0);
  const shop = page.locator('.shop-pane');
  const chosen = shop.locator('.row[aria-selected=true]');
  await expect(shop).toBeVisible();
  await expect(talk).toBeHidden();
  await insideSafeArea(page, '.shop-pane');
  await expect(shop.locator('.gp-hints')).toBeVisible();
  await expect(page.locator('.tv-button-guide')).toBeHidden(); // one line of hints only
  await expect(chosen).toContainText('Bag');
  await expect(shop.locator('.money')).toHaveText('Gold 50');

  // R2 and L2 change the amount, ✕ buys it.
  await page.waitForTimeout(300); // a press right after opening is not a purchase
  await tap(page, 7);
  await expect(shop.locator('output')).toHaveText('2');
  await tap(page, 6);
  await expect(shop.locator('output')).toHaveText('1');
  await tap(page, 0);
  await expect(shop.locator('.money')).toHaveText('Gold 46');
  await expect(chosen).toContainText('Bag');

  // R1 switches to Sell; sell the bag just bought.
  await tap(page, 5);
  await expect(shop.locator('[data-shop-side="sell"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(chosen).toContainText('Bag');
  await tap(page, 0);
  await expect(shop.locator('.money')).toHaveText('Gold 48');

  // ○ closes the shop and the conversation comes back on Trade; ○ again says bye.
  await tap(page, 1);
  await expect(shop).toBeHidden();
  await expect(talk).toBeVisible();
  await expect.poll(() => focused(page)).toBe('Trade');
  await tap(page, 1);
  await expect(talk).toHaveCount(0);
  await page.waitForFunction(() => window.mockReplies.messages.some(m => m.endsWith('Good bye, Trinity.')));

  // Talk again; this time the NPC walks off and the conversation closes by itself.
  await expect(page.locator(prompt)).toHaveText('R3 · Talk to Sam');
  await page.waitForTimeout(700); // past the double-press window
  await r3(page);
  await expect(talk).toBeVisible();
  await sayRaw(page, 'no'); // the fixture NPC leaves on this
  await expect(talk).toHaveCount(0);
  await expect(page.locator(prompt)).toHaveText('Sam is too far away to talk.');
});

test('taking damage in the shop drops the shop and conversation and gives walking back', async ({page}) => {
  await enter(page);
  const x = await walkEastTo(page, 104);
  await sayThroughChat(page, 'fixture npc');
  await page.waitForFunction(x => window.jameraWorld.getAllCreatures().some(c => c.name === 'Sam' && c.x === x + 3), x);
  await expect(page.locator(prompt)).toHaveText('Move closer to talk to Sam');
  await tap(page, 2); // the first pad press after the pointer setup, as in the test above
  await walkEastTo(page, x + 1);
  await expect(page.locator(prompt)).toHaveText('R3 · Talk to Sam');
  await r3(page);
  await expect(page.locator('.npc-talk')).toBeVisible();
  await expect.poll(() => focused(page)).toBe('Trade');
  await tap(page, 0);
  await expect(page.locator('.shop-pane')).toBeVisible();
  // Poison keeps naming the snake that is long gone: the shop stays.
  await sayRaw(page, 'fixture npc poison');
  await expect.poll(() => page.evaluate(() => document.body.textContent.includes('attack by a snake'))).toBe(true);
  await expect(page.locator('.shop-pane')).toBeVisible();
  // A hit lands: everything closes without a word, and the left stick walks again.
  await sayRaw(page, 'fixture npc hit');
  await expect(page.locator('.shop-pane')).toBeHidden();
  await expect(page.locator('.npc-talk')).toHaveCount(0);
  await expect(page.locator(prompt)).toHaveText('Under attack: left the conversation.');
  const said = await page.evaluate(() => window.mockReplies.messages.filter(m => m.endsWith('bye')).length);
  expect(said).toBe(0);
  const before = await page.evaluate(() => window.jameraWorld.playerX);
  await page.evaluate(() => { window.testPad.axes[0] = -1; });
  try { await page.waitForFunction(x => window.jameraWorld.playerX < x, before); }
  finally { await page.evaluate(() => { window.testPad.axes[0] = 0; }); }
});
