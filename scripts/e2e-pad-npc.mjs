import { expect, test } from '@playwright/test';
import { fakeController, openMenu, tap } from './controller-flow.mjs';
import { mockAssets } from './mock-assets.mjs';

// #694: with only the controller, walk up to an NPC, see the prompt, talk,
// trade, buy one item, sell one item and leave. Logging in and placing the
// NPC fixture use the page as setup; the NPC flow itself is pad input only.

const prompt = '.controller-r3 .action:first-child';
const message = '.controller-world-action';

async function enter(page, width = 1280, height = 720) {
  await page.setViewportSize({width,height});
  await page.addInitScript(fakeController);
  // Keep the game socket, so a test can have the mock hit the player at an exact moment.
  await page.addInitScript(() => {
    const Pad = window.WebSocket;
    window.WebSocket = class extends Pad {
      constructor(url, protocols) { super(url, protocols); if (new URL(url).pathname === '/game') window.gameSocket = this; }
    };
  });
  for (const [name,body] of Object.entries(mockAssets)) await page.route('**/assets/760/' + name, r => r.fulfill({body}));
  await page.goto('/play.html?tv=1&autologin=0&telemetry=0&proxy=ws://127.0.0.1:18090');
  await expect.poll(() => page.evaluate(() => window.padPolls)).toBeGreaterThan(0);
  await tap(page,9);
  await page.getByLabel('Account number',{exact:true}).fill('1');
  await page.getByLabel('Password',{exact:true}).fill('1');
  await page.getByRole('button',{name:'Log in'}).click();
  await page.getByRole('button',{name:/Trinity/}).click();
  await page.waitForFunction(() => window.jameraWorld?.getCreature(window.jameraWorld.playerCreatureId));
}

/** One D-pad press a tile, so a slow machine never walks past `x`. */
async function walkEastTo(page, x) {
  const at = () => page.evaluate(() => window.jameraWorld.playerX);
  for (let from = await at(), tries = 0; from < x; from = await at()) {
    expect(++tries, 'presses to walk east').toBeLessThan(20);
    await tap(page, 15);
    // A press can fall in the frame in which the game takes over the controller: press again then.
    const moved = await page.waitForFunction(from => window.jameraWorld.playerX > from, from, {timeout:2500}).then(() => true, () => false);
    if (moved) await page.waitForTimeout(600);
  }
  return page.evaluate(() => window.jameraWorld.playerX);
}

async function sayThroughChat(page, text) {
  await openMenu(page);
  await page.getByRole('button',{name:'Chat',exact:true}).click();
  if (await page.locator('.quick-chat-expand').isVisible()) await page.locator('.quick-chat-expand').click(); // Without a controller it opens small.
  await page.locator('.full-chat-input-row input').fill(text);
  await page.locator('.full-chat-input-row button').click();
  await page.keyboard.press('Escape');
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

/** D-pad right, and down at the end of a row, until `answer` is selected. */
async function choose(page, answer) {
  for (let i = 0; i < 24; i++) {
    const before = await focused(page);
    if (before === answer) return;
    await tap(page, 15);
    if (await focused(page) !== before) continue;
    await tap(page, 13);
    for (let j = 0; j < 8 && await focused(page) !== answer; j++) await tap(page, 14); // back to the row's start
  }
  expect(await focused(page)).toBe(answer);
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
  await expect(page.locator(prompt)).toHaveText('R3 · Talk: Sam');

  await r3(page);
  const talk = page.locator('.npc-talk');
  await expect(talk).toBeVisible();
  await insideSafeArea(page, '.npc-talk');
  await expect(talk.locator('.npc-talk-log')).toContainText('Sam: Hello, Trinity!');
  await expect.poll(() => focused(page)).toBe('bags'); // the first word, as the NPC wrote it
  await expect(talk.locator('.gp-hints')).toBeVisible();
  await expect(page.locator('.tv-button-guide')).toBeHidden(); // one line of hints only
  await expect(page.locator('.chat-glance-stack')).not.toContainText('Hello, Trinity!'); // said once, in the panel

  await choose(page, 'trade');
  await page.waitForTimeout(300); // a press right after new answers is ignored
  // ✕ on trade: the shop opens with its first entry selected.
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

  // ○ closes the shop and the conversation comes back with nothing selected; ○ again says bye.
  await tap(page, 1);
  await expect(shop).toBeHidden();
  await expect(talk).toBeVisible();
  await expect(talk.locator('.npc-talk-answers button:focus')).toHaveCount(0);
  await tap(page, 1);
  await expect(talk).toHaveCount(0);
  await page.waitForFunction(() => window.mockReplies.messages.some(m => m.endsWith('Good bye, Trinity.')));
  await expect(page.locator('.chat-glance-stack')).toContainText('Good bye, Trinity.'); // its window is gone, so the chat says it

  // Talk again; this time the NPC walks off and the conversation closes by itself.
  await expect(page.locator(prompt)).toHaveText('R3 · Talk: Sam');
  await page.waitForTimeout(700); // past the double-press window
  await r3(page);
  await expect(talk).toBeVisible();
  await sayRaw(page, 'no'); // the fixture NPC leaves on this
  await expect(talk).toHaveCount(0);
  await expect(page.locator(message)).toHaveText('Sam is too far away to talk.');
});

test('a controller without L1, R1, L2 and R2 buys and sells in the shop (#781)', async ({page}, info) => {
  await enter(page);
  await page.evaluate(async () => {
    const {saveProfile, standardProfile} = await import('/src/lib/gamepad/device.ts');
    saveProfile(window.testPad.id, {...standardProfile(), l1:null, r1:null, l2:null, r2:null});
  });
  await enter(page);
  const x = await walkEastTo(page, 104);
  await sayThroughChat(page, 'fixture npc');
  await page.waitForFunction(x => window.jameraWorld.getAllCreatures().some(c => c.name === 'Sam' && c.x === x + 3), x);
  await walkEastTo(page, x + 1);
  await expect(page.locator(prompt)).toHaveText('R3 · Talk: Sam');
  await r3(page);
  await expect(page.locator('.npc-talk')).toBeVisible();
  await choose(page, 'trade');
  await page.waitForTimeout(300); // a press right after new answers is ignored
  await tap(page, 0);
  const shop = page.locator('.shop-pane');
  await expect(shop).toBeVisible();
  // No names of buttons this pad does not have: arrows stand at the amount.
  await expect(shop.locator('.gp-tabs .gp-key')).toHaveCount(0);
  await expect(shop.locator('.row[aria-selected=true] .gp-stepper .gp-key')).toHaveText(['←','→']);
  await page.waitForTimeout(300); // a press right after opening is not a purchase
  await tap(page, 15);
  await expect(shop.locator('output')).toHaveText('2');
  await tap(page, 14);
  await tap(page, 0);
  await expect(shop.locator('.money')).toHaveText('Gold 46');
  // Up from the first row stands on Buy; Right is Sell; ✕ goes into its list.
  await tap(page, 12);
  await expect(shop.locator('[data-shop-side="buy"]')).toBeFocused();
  await tap(page, 15);
  await expect(shop.locator('[data-shop-side="sell"]')).toBeFocused();
  await expect(shop.locator('[data-shop-side="sell"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(shop.locator('.gp-hints')).toContainText('To the list');
  await page.screenshot({path:info.outputPath('shop-without-shoulders.png')});
  await tap(page, 0);
  await expect(shop.locator('.gp-list')).toBeFocused();
  await expect(shop.locator('.money')).toHaveText('Gold 46'); // Nothing was sold by that press.
  await tap(page, 0);
  await expect(shop.locator('.money')).toHaveText('Gold 48');
});

test('the Talk panel scrolls back with the right stick and only ever grows (#774, #953)', async ({page}, info) => {
  test.setTimeout(180_000); // Pictures at 1920 take a busy machine long.
  await enter(page, 1920, 1080);
  const x = await walkEastTo(page, 104);
  await sayRaw(page, 'fixture npc');
  await expect(page.locator(prompt)).toHaveText('Move closer to talk to Sam');
  await tap(page, 2); // the first pad press after the pointer setup, as in the test above
  await walkEastTo(page, x + 1);
  await expect(page.locator(prompt)).toHaveText('R3 · Talk: Sam');
  await r3(page);
  const talk = page.locator('.npc-talk'), log = talk.locator('.npc-talk-log'), news = talk.locator('.gp-new');
  await expect.poll(() => focused(page)).toBe('bags');
  let size = await talk.boundingBox();
  expect(size.width).toBeLessThan(await page.evaluate(() => innerWidth * .6));
  /** It stands where it stood, and is as big as before or bigger. */
  const grown = async () => {
    const now = await talk.boundingBox();
    expect(now.width).toBeGreaterThanOrEqual(size.width - 1);
    expect(now.height).toBeGreaterThanOrEqual(size.height - 1);
    expect(Math.abs(now.y + now.height - size.y - size.height)).toBeLessThanOrEqual(1);
    size = now;
  };
  await page.screenshot({path:info.outputPath('talk-first.png')});
  for (const [answer, reply] of [['bags', 'They carry'], ['bread', 'Baked this'], ['bags', 'They carry']]) {
    await choose(page, answer);
    await page.waitForTimeout(300); // a press right after new answers is ignored
    const before = await log.locator('p').count();
    await tap(page, 0);
    await expect(log.locator('p')).toHaveCount(before + 2);
    await expect(log.locator('p').last()).toContainText(reply);
    await grown();
  }
  await page.screenshot({path:info.outputPath('talk-many-answers.png')});
  const bottom = () => log.evaluate(el => el.scrollHeight - el.scrollTop - el.clientHeight);
  const stick = value => page.evaluate(value => { window.testPad.axes[3] = value; }, value);
  expect(await bottom()).toBeLessThanOrEqual(2);
  const answer = await focused(page);
  await stick(-1);
  // A frame scrolls 35 px at most, and a busy machine draws few of them at this size.
  await expect.poll(() => log.evaluate(el => el.scrollTop), {timeout:30_000}).toBe(0);
  await stick(0);
  expect(await focused(page)).toBe(answer); // the stick leaves the answer alone
  await expect(news).toBeHidden();
  await sayRaw(page, 'yes');
  await expect(news).toBeVisible();
  expect(await log.evaluate(el => el.scrollTop)).toBe(0);
  await grown();
  await page.screenshot({path:info.outputPath('talk-new-message.png')});
  // A short server message stands on the panel, not on its text (#773).
  const above = await page.evaluate(() => {
    const later = window.setTimeout;
    window.setTimeout = (run, ms, ...rest) => later(run, ms === 2000 ? 15000 : ms, ...rest); // Time for the picture.
    const text = 'You are exhausted.';
    window.gameSocket.dispatchEvent(new MessageEvent('message',
      {data:new Uint8Array([text.length + 4, 0, 0xb4, 0x17, text.length, 0, ...Array.from(text, c => c.charCodeAt(0))]).buffer}));
    return document.querySelector('.game-message-overlay .answer').getBoundingClientRect().bottom;
  });
  await page.screenshot({path:info.outputPath('talk-notice.png')});
  expect(above).toBeLessThanOrEqual(size.y);
  await stick(1);
  await expect(news).toBeHidden({timeout:30_000});
  await stick(0);
  expect(await bottom()).toBeLessThanOrEqual(2);
  await choose(page, 'monsters');
  const box = await talk.locator('.npc-talk-answers').boundingBox(), button = await page.locator('.npc-talk-answers button:focus').boundingBox();
  expect(button.y).toBeGreaterThanOrEqual(box.y);
  expect(button.y + button.height).toBeLessThanOrEqual(box.y + box.height);
  await page.screenshot({path:info.outputPath('talk-last-answer.png')});
});

test('taking damage in the shop drops the shop and conversation and gives walking back', async ({page}) => {
  await enter(page);
  const x = await walkEastTo(page, 104);
  await sayThroughChat(page, 'fixture npc');
  await page.waitForFunction(x => window.jameraWorld.getAllCreatures().some(c => c.name === 'Sam' && c.x === x + 3), x);
  await expect(page.locator(prompt)).toHaveText('Move closer to talk to Sam');
  await tap(page, 2); // the first pad press after the pointer setup, as in the test above
  await walkEastTo(page, x + 1);
  await expect(page.locator(prompt)).toHaveText('R3 · Talk: Sam');
  await r3(page);
  await expect(page.locator('.npc-talk')).toBeVisible();
  await expect.poll(() => focused(page)).toBe('bags');
  await choose(page, 'trade');
  await page.waitForTimeout(300); // a press right after new answers is ignored
  await tap(page, 0);
  await expect(page.locator('.shop-pane')).toBeVisible();
  // Life and mana stay in view over the shop too (#775).
  expect(await page.evaluate(() => document.querySelector('.shop-pane').getBoundingClientRect().top - Math.max(...[...document.querySelectorAll('.hud .num')].map(el => el.getBoundingClientRect().bottom)))).toBeGreaterThanOrEqual(0);
  // Poison keeps naming the snake that is long gone: the shop stays.
  await sayRaw(page, 'fixture npc poison');
  await expect.poll(() => page.evaluate(() => /120\s*\/\s*185/.test(document.body.textContent))).toBe(true);
  await expect(page.locator('.shop-pane')).toBeVisible();
  // A hit lands: everything closes without a word, and the left stick walks again.
  await sayRaw(page, 'fixture npc hit');
  await expect(page.locator('.shop-pane')).toBeHidden();
  await expect(page.locator('.npc-talk')).toHaveCount(0);
  await expect(page.locator(message)).toHaveText('Under attack: left the conversation.');
  const said = await page.evaluate(() => window.mockReplies.messages.filter(m => m.endsWith('bye')).length);
  expect(said).toBe(0);
  const before = await page.evaluate(() => window.jameraWorld.playerX);
  await page.evaluate(() => { window.testPad.axes[0] = -1; });
  try { await page.waitForFunction(x => window.jameraWorld.playerX < x, before); }
  finally { await page.evaluate(() => { window.testPad.axes[0] = 0; }); }
});
