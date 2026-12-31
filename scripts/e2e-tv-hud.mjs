/* global console, process, URL, window, document, localStorage, performance, getComputedStyle,
   MessageEvent, MutationObserver, requestAnimationFrame, setInterval, clearInterval */
// #693: the TV HUD while playing with a controller, in every state the player meets.
// What the server would say is written straight into the game socket, so each state is exact.
import {expect, test} from '@playwright/test';
import {expectLines} from './lib/chat.mjs';
import {mockAssets} from './mock-assets.mjs';
import {fakeController, openMenu, openPhrases, press, select, tap, saveHotkeys} from './controller-flow.mjs';

const CROSS = 0, L1 = 4, L2 = 6, OPTIONS = 9;
const spells = ['exori','exura gran','action:next','utani hur','utamo vita','exevo flam hur',
  'exura vita','exevo gran mas vis','exura','','action:stop','exori vis',
  '','','','','','',
  '','','','','',''];
const u16 = n => [n & 255, n >> 8];
const str = s => [...u16(s.length), ...Array.from(s, c => c.charCodeAt(0))];
const stats = ({hp = 185, max = 185, level = 8, percent = 63, mana = 90, maxMana = 90}) =>
  [0xa0, ...u16(hp), ...u16(max), ...u16(400), ...u16(4200), 0, 0, ...u16(level), percent, ...u16(mana), ...u16(maxMana), 2, 20, 100];

async function hear(page, ...payload) {
  await page.evaluate(bytes => window.gameSocket.dispatchEvent(new MessageEvent('message',
    {data: new Uint8Array([bytes.length & 255, bytes.length >> 8, ...bytes]).buffer})), payload);
}

async function enter(page, width, height, query = 'tv=1') {
  await page.setViewportSize({width,height});
  await page.addInitScript(fakeController);
  await page.addInitScript(saveHotkeys, {words:spells});
  await page.addInitScript(() => {
    const Pad = window.WebSocket;
    window.WebSocket = class extends Pad {
      constructor(url, protocols) { super(url, protocols); if (new URL(url).pathname === '/game') window.gameSocket = this; }
    };
  });
  for (const [file,body] of Object.entries(mockAssets)) await page.route('**/assets/760/' + file,r => r.fulfill({body}));
  await page.goto('/play.html?' + query + '&autologin=0&telemetry=0&proxy=ws://127.0.0.1:18090');
  if (query === 'tv=1') {
    await expect.poll(() => page.evaluate(() => window.padPolls)).toBeGreaterThan(0);
    await tap(page,OPTIONS);
  }
  await page.getByLabel('Account number',{exact:true}).fill('1');
  await page.getByLabel('Password',{exact:true}).fill('mock');
  await page.getByRole('button',{name:'Log in'}).click();
  await page.getByRole('button',{name:/Trinity/}).click();
  await page.waitForFunction(() => window.jameraWorld?.getCreature(window.jameraWorld.playerCreatureId));
  await page.evaluate(() => document.fonts.ready);
  if (query === 'tv=1') await expect(page.locator('.controller-hud')).toBeVisible();
}
const box = locator => locator.boundingBox();
const overlap = (a, b) => a.x < b.x + b.width - .5 && b.x < a.x + a.width - .5 && a.y < b.y + b.height - .5 && b.y < a.y + a.height - .5;

for (const [width,height] of [[1280,720],[1920,1080]]) {
  test('spell buttons show ready, held, pressed, cooling, out of mana and empty at ' + width, async ({page}, info) => {
    test.setTimeout(120_000); // Many pictures: close to a minute on a busy machine.
    const shot = name => page.screenshot({path:info.outputPath(name + '-' + width + '.png')});
    await enter(page,width,height);
    await hear(page, ...stats({mana:850, maxMana:900}));
    const slot = key => page.locator('.controller-hud ul.on li[data-key=' + key + ']');
    await expect(page.locator('.controller-hud ul.on li')).toHaveText(
      ['✕ exori','○ exura gran','□ Next target','△ utani hur','R1 utamo vita','R2 Attack']);
    await shot('spells-ready');

    // Everything stays inside the TV's safe area, and no symbol touches another button.
    const boxes = await page.locator('.controller-hud ul.on .pad-ring, .controller-hud ul.on .pad-key, .controller-hud-set')
      .evaluateAll(all => all.map(el => { const r = el.getBoundingClientRect(); return {x:r.x, y:r.y, right:r.right, bottom:r.bottom}; }));
    for (const b of boxes) {
      expect(b.x).toBeGreaterThan(width * .5);
      expect(b.right).toBeLessThanOrEqual(width * .95 + 1);
      expect(b.bottom).toBeLessThanOrEqual(height * .95 + 1);
    }

    await press(page,L1);
    await expect(page.locator('.controller-hud strong')).toHaveText('L1');
    await expect(slot('triangle')).toHaveAttribute('data-empty','true');
    await expect(slot('circle')).toHaveAttribute('data-unusable','false');
    await hear(page, ...stats({mana:62, maxMana:900}));
    await expect(slot('circle')).toHaveAttribute('data-unusable','true');
    await expect(slot('square')).toHaveAttribute('data-unusable','false');
    await shot('spells-no-mana');
    // This spell is back in a second, less than an assertion can take: note each state as it comes.
    await slot('square').evaluate(li => {
      window.seen = [];
      new MutationObserver(all => { for (const {attributeName:name} of all) if (li.getAttribute(name) === 'true') window.seen.push(name); })
        .observe(li, {attributes:true, attributeFilter:['data-pressed','data-cooling']});
    });
    await press(page,2);
    await expect(slot('square')).toHaveAttribute('data-pressed','true');
    await expect.poll(() => page.evaluate(() => window.seen)).toContain('data-cooling');
    await shot('spells-pressed');
    await press(page,2,false);
    await expect(slot('square')).toHaveAttribute('data-cooling','false');
    // The short flash when a spell is ready again is left out when a frame comes late, as on a busy
    // machine, so only the unit tests check it (controllerSpellSets, with their own clock).
    await press(page,L1,false);

    await hear(page, ...stats({mana:850, maxMana:900}));
    await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
    await tap(page,CROSS);
    await expect(slot('cross').locator('.pad-seconds')).toHaveAttribute('data-seconds',/^[1-4]$/);
    // The sweep runs on transform alone, for the whole 4 seconds of the spell.
    expect(await slot('cross').locator('.pad-sweep i').evaluateAll(all => all.map(i => {
      const [animation] = i.getAnimations();
      return [animation.effect.getTiming().duration, animation.effect.getKeyframes().every(k => Object.keys(k).every(p => ['transform','offset','computedOffset','easing','composite'].includes(p)))];
    }))).toEqual([[4000,true],[4000,true],[4000,true]]);
    await shot('spells-cooling');
    await press(page,L2);
    await expect(page.locator('.controller-hud ul.on li[data-empty=true]')).toHaveCount(6);
    await expect(page.locator('.controller-hud')).not.toContainText('No hotkeys');
    await shot('spells-empty-set');
    await press(page,L2,false);
  });
}

for (const [width,height] of [[1280,720],[1920,1080]]) {
  test('player status shows bars, experience, a hit, low health and conditions at ' + width, async ({page}, info) => {
    test.setTimeout(120_000); // Pictures at 1920: close to a minute on a busy machine.
    const shot = name => page.screenshot({path:info.outputPath(name + '-' + width + '.png')});
    const icons = mask => hear(page, 0xa2, mask);
    await enter(page,width,height);
    await hear(page, ...stats({hp:185, percent:63}));
    await icons(64);
    await expect(page.locator('.hud .hud-level')).toHaveText('8');
    await expect(page.locator('.hud .xp .num')).toHaveText('63% XP');
    const chip = page.locator('.status-bar .chip.on');
    await expect(chip.locator('b')).toHaveText('Hasted');
    await expect(chip.locator('b')).toBeVisible();
    await page.waitForTimeout(400);
    await shot('status-calm');
    for (const part of ['.hud .hp', '.hud .hud-level', '.status-bar']) {
      const b = await box(page.locator(part));
      expect(b.x).toBeGreaterThanOrEqual(width * .05 - 1);
      expect(b.y).toBeGreaterThanOrEqual(height * .05 - 1);
    }
    await expect(chip.locator('b')).toBeHidden({timeout:4000});
    await expect(chip).toBeVisible();

    await hear(page, ...stats({hp:171, max:445, level:60, percent:37, mana:62, maxMana:1420}));
    await page.waitForTimeout(1200);
    await expect(page.locator('.hud-danger')).toBeHidden();
    // The bar drops at once; what was lost stays in view for a moment. That moment is held still here. It also lasts longer:
    // on a slow machine it can be over within one frame, and then there is nothing left to hold.
    await page.addStyleTag({content:'.hud .hp .trail { transition-duration: 60s !important }'});
    await page.evaluate(() => {
      document.querySelector('.hud .hp .trail').addEventListener('transitionrun', event => {
        window.heldTrail = event.target.getAnimations()[0];
        window.heldTrail.pause();
        window.heldTrail.currentTime = 0;
      }, {once:true});
    });
    await hear(page, ...stats({hp:97, max:445, level:60, percent:37, mana:62, maxMana:1420}));
    await icons(1 | 128);
    const wide = part => page.locator('.hud .hp ' + part).evaluate(el => el.getBoundingClientRect().width);
    await page.waitForFunction(() => window.heldTrail);
    await expect.poll(async () => await wide('.trail') - await wide('.fill')).toBeGreaterThan(10);
    expect(await page.evaluate(() => window.heldTrail.effect.getTiming().delay)).toBeGreaterThanOrEqual(300);
    await expect(page.locator('.hud-heart')).toBeVisible();
    await expect(page.locator('.hud-danger')).toBeVisible();
    await shot('status-low');
    await page.evaluate(() => { window.heldTrail.effect.updateTiming({duration:500}); window.heldTrail.play(); });
    await expect.poll(async () => Math.abs(await wide('.trail') - await wide('.fill'))).toBeLessThan(1);
    await expect(chip.locator('b').first()).toBeHidden({timeout:4000});
    await shot('status-icons');
  });
}

for (const [width,height] of [[1280,720],[1920,1080]]) {
  test('the minimap is framed at the right, under open panels, and the menu button is Options at ' + width, async ({page}, info) => {
    await enter(page,width,height);
    const map = page.locator('.minimap');
    await expect(map).toBeVisible();
    const b = await box(map);
    expect(b.width).toBeGreaterThan(width * .12);
    expect(b.x + b.width).toBeLessThanOrEqual(width * .95 + 1);
    expect(b.y).toBeGreaterThanOrEqual(height * .05 - 1);
    await expect(map.locator('.close-btn')).toBeHidden();
    await expect(page.locator('.game-menu-btn')).toBeHidden();
    await tap(page,OPTIONS);
    await expect(page.locator('.game-menu-pane.open')).toBeVisible();
    // Whatever opens lies over the map.
    const top = await page.evaluate(([x,y]) => !!document.elementFromPoint(x,y).closest('.minimap'), [b.x + b.width/2, b.y + b.height/2]);
    expect(top).toBe(false);
    await page.screenshot({path:info.outputPath('menu-over-map-' + width + '.png')});
    // The old equipment panel stays away: the menu opens the controller's own inventory.
    await expect(page.locator('.inventory-pane')).toBeHidden();
    const inventory = page.locator('.inventory-screen');
    await page.locator('.game-menu-pane').getByRole('button',{name:'Inventory',exact:true}).click();
    await expect(inventory).toBeVisible();
    await expect(page.locator('.inventory-pane')).toBeHidden();
    await tap(page,1); // Circle is Back.
    await expect(inventory).toBeHidden();
  });
}

test('a phone with a pad shows every spell button and the notes, wide and tall', async ({page}, info) => {
  await enter(page,844,390,'gamepad=1');
  await tap(page,1); // The client takes the pad at its first press.
  const hud = page.locator('.controller-hud');
  for (const [width,height] of [[844,390],[390,844]]) {
    await page.setViewportSize({width,height});
    await press(page,L1); await press(page,L2);
    // Nothing to say here right now: only its place counts.
    const note = page.locator('.controller-world-action');
    await note.evaluate(el => { el.textContent = 'This object is too heavy for you to carry.'; el.hidden = false; });
    await expect(note).toBeVisible();
    await page.waitForTimeout(300);
    await page.screenshot({path:info.outputPath('phone-pad-' + width + '.png')});
    // Only the controller's buttons show; what a finger needs comes back with the first touch.
    await expect(page.locator('.touch-hotkeys:visible,.game-menu-btn:visible,.chat-open-btn:visible,.menu-quick-btn:visible')).toHaveCount(0);
    const ours = await Promise.all((await page.locator('.minimap:visible,.hud:visible,.battle-list:visible').all()).map(box));
    for (const part of [note, ...await hud.locator('ul.on li').all()]) {
      const b = await box(part);
      expect(b.x).toBeGreaterThanOrEqual(0); expect(b.y).toBeGreaterThanOrEqual(0);
      expect(b.x + b.width).toBeLessThanOrEqual(width); expect(b.y + b.height).toBeLessThanOrEqual(height);
      for (const button of ours) expect(overlap(b,button)).toBe(false);
    }
    await press(page,L1,false); await press(page,L2,false);
  }
});

test('mouse play with a filled screen has the arrangement of the TV, without its margins and with a menu button', async ({page}) => {
  await page.addInitScript(() => localStorage.setItem('otclient.settings.device.fillWorld', 'true')); // Without it the computer has its columns.
  await enter(page,1280,720,'tv=0');
  await expect(page.locator('html.tv-layout.computer')).toHaveCount(1);
  await expect(page.locator('.game-menu-btn')).toBeVisible();
  const map = await box(page.locator('.minimap'));
  const menu = await box(page.locator('.game-menu-btn')), hud = await box(page.locator('.hud'));
  expect(overlap(map,menu)).toBe(false);
  expect(map.x).toBeGreaterThan(1280 * .75); expect(map.y).toBeLessThan(720 * .04);
  expect(hud.x).toBeLessThan(1280 * .04); expect(hud.y).toBeLessThan(720 * .04);
  await expect(page.locator('.minimap .close-btn')).toBeVisible();
});

for (const size of ['medium','large']) test('the open chat leaves what is happening to the character in view, in ' + size, async ({page}, info) => {
  await page.addInitScript(value => { localStorage.setItem('otclient.display.size', value); }, size);
  await enter(page,1280,720,'tv=0');
  await hear(page, 0xa2, 255); // Everything at once.
  const chips = page.locator('.status-bar .chip.on'), quick = page.locator('.quick-chat'), full = page.locator('.full-chat-card');
  await expect(chips).toHaveCount(8);
  /** No icon is behind the chat or over it: they stand in the column beside it. */
  const apart = async chat => {
    const at = await box(chat);
    for (const chip of await chips.all()) {
      const icon = await box(chip);
      expect(overlap(icon,at)).toBe(false);
    }
  };
  for (const [width,height] of [[1280,720],[900,500],[1920,1080]]) {
    await page.setViewportSize({width,height});
    if (height < 630) await quick.getByRole('button',{name:'Unfold chat'}).click();
    await expect(quick.locator('input')).toBeVisible();
    await apart(quick);
    const small = await box(quick);
    const world = await box(page.locator('body > canvas').first());
    expect(Math.abs(small.x - world.x)).toBeLessThan(4); expect(Math.abs(small.width - world.width)).toBeLessThan(8); // As wide as the world above it.
    for (const part of ['.hud','.minimap']) expect(overlap(small,await box(page.locator(part)))).toBe(false); // and so do these.
    expect(small.y + small.height).toBeLessThanOrEqual(height);
    await expectLines(quick.locator('.quick-chat-messages'), height < 768 ? 2 : 3); // The world comes first where there is less room.
    await page.screenshot({path:info.outputPath('icons-small-chat-' + size + '-' + width + '.png')});
    await quick.getByRole('button',{name:'Expand to full chat',exact:true}).click();
    await expect(full).toBeVisible();
    await apart(full);
    const above = await page.evaluate(() => getComputedStyle(document.querySelector('.status-bar')).zIndex);
    expect(Number(above)).toBeGreaterThan(60); // In front of the shade.
    await page.screenshot({path:info.outputPath('icons-full-chat-' + size + '-' + width + '.png')});
    await full.getByRole('button',{name:'Make the chat small',exact:true}).click();
    await expect(full).toBeHidden();
    await expect(quick).toBeVisible();
    await expect(quick.locator('input')).toBeVisible();
  }
});

const PINGS = ['9 ms','99 ms','999 ms','12.8 s'];
const say = (line, ping) => line.evaluate((el, words) => { el.querySelectorAll('b')[1].textContent = words; }, ping);
/** Right under the map, and always as wide, whatever the ping is (#1226). */
async function lineUnderMap(page) {
  const line = page.locator('.game-metrics');
  await expect(line).toBeVisible();
  const first = await box(line);
  for (const ping of PINGS) {
    await say(line,ping);
    const under = await box(line), map = await box(page.locator('.minimap'));
    expect(under.y).toBeGreaterThanOrEqual(map.y + map.height);
    expect(Math.abs(under.x + under.width - map.x - map.width)).toBeLessThan(2);
    expect(under.x).toBeGreaterThanOrEqual(map.x - 1);
    expect([under.x,under.width,under.height]).toEqual([first.x,first.width,first.height]);
    expect(await line.evaluate(el => [...el.children].every(row => row.scrollWidth <= row.clientWidth + 1))).toBe(true);
  }
}
const withMetrics = page => page.addInitScript(() => { localStorage.setItem('otclient.settings.device.showMetrics', 'true'); });

test('frame rate and ping belong to the small map with a controller', async ({page}, info) => {
  await withMetrics(page);
  await enter(page,1280,720);
  await lineUnderMap(page);
  await page.screenshot({path:info.outputPath('fps-line-tv.png')});
  await page.setViewportSize({width:560,height:800}); // Here the map is lower.
  // The margins of the TV follow the page a moment later.
  await expect.poll(() => page.evaluate(() => document.documentElement.style.getPropertyValue('--game-inset-right'))).toBe('28px');
  await lineUnderMap(page);
});

test('frame rate and ping belong to the small map, or stand beside the menu button without it', async ({page}, info) => {
  await withMetrics(page);
  await page.addInitScript(() => localStorage.setItem('otclient.settings.device.fillWorld', 'true')); // Without it the computer has its columns.
  await enter(page,1280,720,'tv=0');
  const line = page.locator('.game-metrics'), menu = await box(page.locator('.game-menu-btn')), map = await box(page.locator('.minimap'));
  expect(Math.abs(map.y - menu.y)).toBeLessThan(2);
  expect(map.x + map.width).toBeLessThanOrEqual(menu.x);
  await lineUnderMap(page);
  await page.screenshot({path:info.outputPath('fps-line-map.png')});
  await page.locator('.minimap .close-btn').click();
  await expect(page.locator('.minimap')).toBeHidden();
  const b = await box(line);
  expect(Math.abs(b.y + b.height / 2 - menu.y - menu.height / 2)).toBeLessThan(3);
  expect(b.x + b.width).toBeLessThanOrEqual(menu.x);
  expect(menu.x - b.x - b.width).toBeLessThan(20);
  // As wide as it gets, it covers neither the bars nor the battle list.
  if (!await page.locator('.battle-list').isVisible()) {
    await page.locator('.game-menu-btn').click();
    await page.locator('.game-menu-pane').getByRole('button',{name:'Battle',exact:true}).click();
  }
  await expect(page.locator('.battle-list')).toBeVisible();
  await expect(line).toBeVisible(); // The menu hides it, and gives it back a moment after it closes.
  await say(line,PINGS[3]);
  for (const other of ['.hud','.battle-list']) expect(overlap(await box(line), await box(page.locator(other))), other).toBe(false);
  await page.screenshot({path:info.outputPath('fps-line.png')});
  // A popup leaves all of them free.
  await openMenu(page);
  await page.locator('.game-menu-pane').getByRole('button',{name:'Character',exact:true}).click();
  await page.locator('.game-menu-pane').getByRole('button',{name:'Skills',exact:true}).click();
  await expect(page.locator('.skill-pane')).toBeVisible();
  await page.evaluate(async () => (await import('/src/lib/ui/popup.ts')).showPopup('Connect it again and press a button, or go on with mouse and keyboard.',{ms:60_000}));
  await expect(line).toBeVisible();
  await say(line,PINGS[3]);
  for (const other of ['.game-metrics','.battle-list','.skill-pane']) expect(overlap(await box(page.locator('.gp-popup')), await box(page.locator(other))), other).toBe(false);
});

for (const [width,height] of [[1280,720],[1920,1080]]) {
  test('the chat stays in view, small and off the fight, and fades only when asked to at ' + width, async ({page}, info) => {
    await enter(page,width,height);
    const say = (name,text) => hear(page, 0xaa, ...str(name), 1, ...u16(100), ...u16(100), 7, ...str(text));
    const chat = page.locator('.chat-glance-stack');
    await say('Other player','Anyone for a hunt? The bridge north of town is full of trolls again.');
    await expect(chat).toContainText('Welcome to the mock server.');
    await say('Wolf','Grrr');
    await expect(chat).toContainText('Anyone for a hunt?');
    await page.waitForTimeout(400);
    await page.screenshot({path:info.outputPath('chat-' + width + '.png')});
    const b = await box(chat);
    expect(b.x).toBeGreaterThanOrEqual(width * .05 - 1);
    expect(b.y + b.height).toBeLessThanOrEqual(height * .95 + 1);
    expect(overlap(b, await box(page.locator('.controller-hud')))).toBe(false);
    // Whole stories: at most seven rows, clear of the middle of the screen, and no line cut in half.
    for (let i=0; i<6; i++) await say('Other player','Story ' + i + ': ' + 'then the dragon came back and we all had to run for the boat. '.repeat(i % 2 ? 6 : 1));
    const full = await box(chat);
    expect(overlap(full, {x:width * .42, y:height * .2, width:width * .16, height:height * .6})).toBe(false);
    expect(full.y).toBeGreaterThan(height * .6);
    for (const other of ['.controller-hud','.minimap','.hud']) expect(overlap(full, await box(page.locator(other)))).toBe(false);
    const rows = await chat.locator('.chat-glance-msg').evaluateAll((rows, right) => rows.map(row => row.getBoundingClientRect())
      .filter(r => r.left < right).map(r => ({left:r.left, top:r.top, bottom:r.bottom})), full.x + full.width);
    expect(rows.length).toBeGreaterThan(0);
    expect(new Set(rows.map(row => row.left)).size).toBe(1); // One column.
    for (const row of rows) { expect(row.top).toBeGreaterThanOrEqual(full.y); expect(row.bottom).toBeLessThanOrEqual(full.y + full.height); }
    await page.screenshot({path:info.outputPath('chat-full-' + width + '.png')});
    await page.waitForTimeout(8500);
    await expect(chat).toBeVisible();
    await openMenu(page);
    await expect(chat).toBeHidden(); // Under a panel it would stick out.
    await page.locator('.game-menu-pane').getByRole('button',{name:'Settings',exact:true}).click();
    await page.getByRole('tab',{name:'Display',exact:true}).click();
    await page.getByRole('switch',{name:'Keep chat in view'}).click();
    await tap(page,1);
    await expect(page.locator('.settings-pane')).toBeHidden();
    await expect(chat).toBeHidden();
    await say('Other player','Hello again');
    await expect(chat).toBeVisible();
    await expect(chat).toContainText('Hello again');
  });

  test('outlined messages wrap over the world and stay clear of the controls at ' + width, async ({page}, info) => {
    test.setTimeout(120_000);
    await enter(page,width,height);
    const server = (kind,text) => hear(page, 0xb4, kind, ...str(text));
    const notice = page.locator('.game-message-overlay .answer'), chat = page.locator('.chat-glance-stack');
    await hear(page, ...stats({hp:20}));
    await hear(page, 0xaa, ...str('Other player'), 1, ...u16(100), ...u16(100), 7, ...str('Anyone for a hunt? The bridge north of town is full of trolls again.'));
    await server(0x16,'You see a very long description of a sword, which nobody could read in two seconds.');
    // What you look at is green in the middle, and not in the lines of the chat (#952).
    const look = page.locator('.look-text .message');
    await expect(look).toContainText('You see a very long');
    await expect(chat).not.toContainText('You see a very long');
    await expect(look).toHaveCSS('font-size','22px');
    await expect(look).toHaveCSS('font-family',/Game Messages/);
    await expect(look).toHaveCSS('background-color','rgba(0, 0, 0, 0)');
    await expect(look).not.toHaveCSS('text-shadow','none');
    const offMiddle = async () => { const box = await look.boundingBox(); return Math.max(Math.abs(box.x + box.width / 2 - width / 2), Math.abs(box.y + box.height / 2 - height / 2)); };
    await expect.poll(offMiddle).toBeLessThan(2);
    await server(0x16,'You see a book.\nYou read: ' + 'Long ago a king lived in these hills. '.repeat(45));
    await expect(look).toContainText('Long ago a king');
    const fits = await look.evaluate(el => el.scrollHeight <= el.clientHeight + 1);
    if (!fits) await expect(page.locator('.look-text .rest')).toContainText('Server Log');
    await page.screenshot({path:info.outputPath('look-book-' + width + '.png')});
    await expect(notice).toHaveCount(0);
    const longest = 'You cannot put any more objects in here, says Sam Li';
    expect(longest).toHaveLength(52);
    await server(0x17,'You are exhausted.');
    await server(0x17,longest);
    await server(0x17,longest);
    await expect(notice).toHaveCount(1);
    await expect(notice).toHaveText(longest);
    const {b, cut, others} = await page.evaluate(() => {
      const plain = el => { const r = el.getBoundingClientRect(); return {x:r.x, y:r.y, width:r.width, height:r.height}; };
      const line = document.querySelector('.game-message-overlay .answer');
      return {b:plain(line), cut:line.scrollWidth - line.clientWidth, others:['.hud','.minimap','.controller-hud','.chat-glance-stack','.controller-world-action','.controller-r3']
        .map(s => document.querySelector(s)).filter(el => el && el.getClientRects().length).map(plain)};
    });
    expect(cut).toBeLessThanOrEqual(0);
    expect(b.height).toBeLessThanOrEqual(3 * 22 * 1.35 + 1);
    expect(b.y).toBeGreaterThan(height * .6);
    for (const other of others) expect(overlap(b,other)).toBe(false);
    expect(b.y + b.height).toBeLessThanOrEqual(height * .95);
    await expect(notice).toHaveCount(0,{timeout:4000});
    await page.waitForTimeout(2100); // after that a repeat is news again
    await page.evaluate(() => {
      const later = window.setTimeout;
      window.setTimeout = (run, ms, ...rest) => later(run, ms === 2000 ? 15000 : ms, ...rest); // Time for the picture.
    });
    await server(0x17,'You are exhausted.');
    await expect(notice).toBeVisible();
    await server(0x16,'You see a book.\nYou read: ' + 'A story about a dragon. '.repeat(60));
    await page.screenshot({path:info.outputPath('notice-' + width + '.png')});
    // An ordinary warning wraps below the neighbouring tiles. It leaves the short answer in place.
    const news = 'Warning! ' + 'The harbour closes for the night soon, find a safe place. ' + 'x'.repeat(80);
    await server(0x12,news);
    await server(0x17,'There is no way.');
    const warning = page.locator('.game-message-overlay .warning.important');
    await expect(warning).toHaveText(news);
    await expect(warning).toBeVisible();
    await expect(warning).toHaveCSS('border-top-width','0px');
    await expect(warning).toHaveCSS('background-color','rgba(0, 0, 0, 0)');
    const where = await page.evaluate(() => {
      const plain = el => { const r = el.getBoundingClientRect(); return {x:r.x, y:r.y, width:r.width, height:r.height}; };
      const box = document.querySelector('.game-message-overlay .warning');
      return {b:plain(box), cut:Math.max(box.scrollWidth - box.clientWidth, box.scrollHeight - box.clientHeight),
        others:['.hud','.minimap','.controller-hud','.chat-glance-stack'].map(s => document.querySelector(s)).filter(el => el && el.getClientRects().length).map(plain)};
    });
    expect(where.cut).toBeLessThanOrEqual(1);
    for (const other of where.others) expect(overlap(where.b,other)).toBe(false);
    expect(where.b.y).toBeGreaterThan(height / 2 + 1.5 * width / 15);
    expect(overlap(where.b, await box(look))).toBe(false);
    await page.screenshot({path:info.outputPath('notice-important-' + width + '.png')});
    await warning.click();
    await expect(warning).toHaveCount(0);
    await openMenu(page);
    await select(page,'.game-menu-pane.open','Chat');
    await tap(page,5); // R1 from Default.
    const logged = page.locator('.full-chat-messages .system').filter({hasText:news});
    await expect(logged).toHaveAttribute('aria-expanded','false');
    await logged.focus();
    await tap(page,CROSS);
    await expect(logged).toHaveAttribute('aria-expanded','true');
    await expect(logged.locator('.text')).toHaveCSS('white-space','pre-wrap');
  });

  test('the target has thin red corners and damage numbers stay off names at ' + width, async ({page}, info) => {
    await enter(page,width,height);
    // The Wolf steps out onto free ground, left of the player.
    const wolf = await page.evaluate(() => {
      const w = window.jameraWorld, c = [...w.creatures.values()].find(c => c.name === 'Wolf');
      return {from:[c.x,c.y], at:[w.playerX - 2,w.playerY + 1], id:c.id};
    });
    const pos = ([x,y]) => [...u16(x), ...u16(y), 7];
    await hear(page, 0x6d, ...pos(wolf.from), 1, ...pos(wolf.at));
    await tap(page,2); // Square is Target next: first the Rat, then the Wolf.
    await tap(page,2);
    await expect(page.locator('.chat-glance-stack')).toContainText('Target ' + wolf.id);
    // A hit every quarter second, so that a picture always shows some on their way.
    await page.evaluate(([packet]) => {
      window.hits = setInterval(() => window.gameSocket.dispatchEvent(new MessageEvent('message',
        {data:new Uint8Array([packet.length,0,...packet]).buffer})),250);
    }, [[0x84, ...pos(wolf.at), 180, ...str('25')]]);
    await page.waitForTimeout(1000);
    await page.screenshot({path:info.outputPath('fight-' + width + '.png')});
    await page.evaluate(() => clearInterval(window.hits));
  });
}

test('walking changes nothing in the HUD and adds no layout work', async ({page}, info) => {
  test.setTimeout(120_000);
  await enter(page,1280,720);
  await openMenu(page);
  await page.locator('.game-menu-pane').getByRole('button',{name:'Chat',exact:true}).click();
  if (await page.locator('.quick-chat-expand').isVisible()) await page.locator('.quick-chat-expand').click(); // Without a controller it opens small.
  await page.locator('.full-chat-input-row input').fill('fixture record steps');
  await page.locator('.full-chat-input-row button').click();
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => window.jameraWorld.getTile(100,100,7)?.items[0]?.id === 101);
  await page.waitForTimeout(9000); // The chat preview has settled.
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Performance.enable');
  const metrics = async () => Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map(m => [m.name,m.value]));
  async function walk(direction) {
    const before = await metrics();
    const seen = await page.evaluate(direction => new Promise(done => {
      const world = window.jameraWorld, from = world.playerY;
      const parts = ['.hud','.status-bar','.minimap','.controller-hud','.controller-hud-notes','.chat-glance-stack'];
      const changes = [];
      const watch = new MutationObserver(list => list.forEach(m => changes.push(m.type + ' ' + (m.target.className || m.target.nodeName) + ' ' + (m.attributeName ?? ''))));
      for (const part of parts) for (const el of document.querySelectorAll(part)) watch.observe(el,{subtree:true,childList:true,characterData:true,attributes:true});
      const button = window.testPad.buttons[direction];
      Object.assign(button,{pressed:true,value:1});
      const start = performance.now();
      let frames = 0;
      requestAnimationFrame(function frame() {
        frames++;
        if (performance.now() - start < 5000) { requestAnimationFrame(frame); return; }
        Object.assign(button,{pressed:false,value:0});
        watch.disconnect();
        const moving = document.getAnimations().flatMap(a => a.effect.getKeyframes().flatMap(k => Object.keys(k)));
        done({tiles:Math.abs(world.playerY - from),frames,changes,moving:[...new Set(moving)]});
      });
    }),direction);
    const after = await metrics();
    await page.waitForTimeout(1500);
    return {...seen, layouts:after.LayoutCount - before.LayoutCount, layoutMs:(after.LayoutDuration - before.LayoutDuration) * 1000,
      styleMs:(after.RecalcStyleDuration - before.RecalcStyleDuration) * 1000};
  }
  const shown = await walk(12);
  await page.addStyleTag({content:'.hud,.status-bar,.minimap,.controller-hud,.controller-hud-notes,.chat-glance-stack{display:none!important}'});
  const hidden = await walk(13);
  console.log(JSON.stringify({shown,hidden}));
  await info.attach('walking',{body:JSON.stringify({shown,hidden}),contentType:'application/json'});
  expect(shown.tiles).toBeGreaterThan(2);
  // The minimap repaints its canvas; no element changes, except the short prompt that belongs to the tile ahead.
  expect(shown.changes.filter(c => !c.includes('controller-world-action') && !c.includes('controller-r3'))).toEqual([]);
  expect(shown.moving.filter(p => !['transform','opacity','offset','computedOffset','easing','composite'].includes(p))).toEqual([]);
});

test('a cooldown sweep keeps its place while the player uses the mouse', async ({page}) => {
  await enter(page,1280,720);
  await hear(page, ...stats({mana:850, maxMana:900}));
  await tap(page,CROSS);
  await expect(page.locator('.controller-hud ul.on li[data-key=cross]')).toHaveAttribute('data-cooling','true');
  // Away and back in one go, so that a slow machine cannot outlast the four seconds.
  expect(await page.evaluate(() => {
    const root = document.documentElement, hud = document.querySelector('.controller-hud');
    const sweep = hud.querySelector('ul.on li[data-key=cross] .pad-sweep i').getAnimations()[0];
    root.classList.remove('pad-input');
    const away = getComputedStyle(hud).visibility;
    const kept = hud.querySelector('ul.on li[data-key=cross] .pad-sweep i').getAnimations()[0] === sweep;
    root.classList.add('pad-input');
    return {away, kept, back:getComputedStyle(hud).visibility, state:sweep.playState};
  })).toEqual({away:'hidden', kept:true, back:'visible', state:'running'});
});

for (const [width,height,size] of [[1280,720,15],[390,844,14],[844,390,14]]) {
  test('messages follow the player with the chat open and closed at ' + width, async ({page},info) => {
    await enter(page,width,height,'tv=0');
    const server = (kind,text) => hear(page, 0xb4, kind, ...str(text));
    const look = page.locator('.look-text .message'), log = page.locator('.quick-chat');
    await page.evaluate(() => {
      const later = window.setTimeout;
      window.setTimeout = (run, ms, ...args) => later(run, ms >= 2000 && ms < 20000 ? 30000 : ms, ...args);
    });
    const text = 'Loot of an orc: 47 gold coins, 2 meat, a machete, 2 small rubies, leather boots.';
    await server(0x16, text);
    await server(0x16,'You see a dead orc.');
    await server(0x15,'Sorry, not possible.');
    await server(0x13,'You advanced from Level 45 to Level 46.');
    await server(0x12,'The server restarts in 5 minutes. Please go to a safe place.');
    await server(0x12,'The server restarts in 42 seconds. Log out now!');
    await page.evaluate(() => document.fonts.ready);
    await expect(look).toHaveCSS('font-size',size + 'px');
    await expect(page.locator('.game-message-overlay .warning')).toHaveCount(1);
    for (const open of [false,true]) {
      if (await log.locator('input').isVisible() !== open) await page.locator(width === 1280 ? '.quick-chat-close' : '.chat-open-btn').click();
      await expect(log.locator('input')).toBeVisible({visible:open});
      if (open) await log.getByRole('button',{name:'Server Log',exact:true}).click();
      const {y,tile,end} = await page.evaluate(() => {
        const app = window.jameraPixi, tile = app.stage.scale.x * 32;
        const {top, bottom: end} = app.canvas.getBoundingClientRect(), middle = (top + end) / 2;
        return {tile,end,y:window.innerHeight > window.innerWidth ? Math.min(middle, 5.5 * tile) : middle};
      });
      const line = async kind => {
        const item = page.locator('.game-message-overlay .' + kind);
        await expect(item).toBeVisible();
        await expect(item).toHaveCSS('background-color','rgba(0, 0, 0, 0)');
        return box(item);
      };
      const green = await box(look), loot = await line('loot'), news = await line('news');
      const red = await line('restart'), answer = await line('answer');
      expect(Math.abs(green.x + green.width / 2 - width / 2)).toBeLessThan(1);
      expect(Math.abs(green.y + green.height / 2 - y)).toBeLessThan(1);
      expect(loot.y + loot.height).toBeLessThan(green.y);
      expect(news.y).toBeGreaterThanOrEqual(y + 1.5 * tile);
      expect(red.y).toBeGreaterThan(news.y + news.height);
      expect(answer.y + answer.height).toBeLessThanOrEqual(end);
      expect(overlap(answer, red)).toBe(false);
      await page.screenshot({path:info.outputPath('messages-' + width + '-' + open + '.png')});
    }
    const long = width === 1280 ? text.repeat(4) : text;
    if (width === 1280) await server(0x16,long);
    const row = log.locator('.msg.system').filter({hasText:long});
    await expect(row.locator('.timestamp')).toHaveText(/^\d\d:\d\d$/);
    await expect(row.locator('.text')).toHaveCSS('text-overflow','ellipsis');
    const before = await box(row);
    await row.click();
    await expect(row).toHaveAttribute('aria-expanded','true');
    expect((await box(row)).height).toBeGreaterThan(before.height);
  });
}

test('on a phone held sideways the skills, the conditions and the chat stand below each other', async ({page}, info) => {
  await page.addInitScript(() => localStorage.setItem('otclient.hud.skills', JSON.stringify({first:'auto',second:'auto',capacity:true})));
  await enter(page,844,390,'tv=0');
  await hear(page, ...stats({hp:1185, max:1185, mana:850, maxMana:900}));
  await hear(page, 0xa1, 12,5, 11,5, 71,40, 10,0, 14,0, 68,20, 10,0);
  await hear(page, 0xa2, 255);
  await expect(page.locator('.chat-glance-stack .chat-glance-msg').first()).toBeVisible();
  const [facts, icons, chat] = [await box(page.locator('.hud-facts')), await box(page.locator('.status-bar')), await box(page.locator('.chat-glance-stack .chat-glance-msg').first())];
  await page.screenshot({path:info.outputPath('phone-sideways-facts.png')});
  expect(overlap(facts, icons)).toBe(false);
  expect(overlap(facts, chat)).toBe(false);
  expect(overlap(icons, chat)).toBe(false);
  expect(overlap(await box(page.locator('.minimap')), chat)).toBe(false);
});

test('two skills and the capacity stand in a line under the bars', async ({page}) => {
  await page.addInitScript(() => localStorage.setItem('otclient.hud.skills', JSON.stringify({first:'auto',second:'auto',capacity:true})));
  await enter(page,1280,720);
  await hear(page, ...stats({hp:1185, max:1185, mana:850, maxMana:900}));
  await hear(page, 0xa1, 12,5, 11,5, 71,40, 10,0, 14,0, 68,20, 10,0); // Magic level 2: no mage.
  await hear(page, 0xa2, 255);
  const line = page.locator('.hud-facts');
  await expect(line.locator('span')).toHaveText(['Sword 71','Shielding 68','Cap 400']);
  const [facts, bars, icons] = [await box(line), await box(page.locator('.hud .xp .track')), await box(page.locator('.status-bar'))];
  expect(facts.y).toBeGreaterThan(bars.y + bars.height);
  expect(icons.y).toBeGreaterThanOrEqual(facts.y + facts.height - 1);
  if (process.env.SHOT) await page.screenshot({path:process.env.SHOT.replace('.png','-facts.png')});
});

test('buttons pressed in a menu never light the hotkeys, also not the press that closes it', async ({page}) => {
  await enter(page,1280,720);
  await page.evaluate(() => {
    window.lit = [];
    const watch = () => { for (const el of document.querySelectorAll('.controller-hud li[data-pressed=true]')) window.lit.push(el.textContent); requestAnimationFrame(watch); };
    watch();
  });
  await openMenu(page);
  const menu = page.locator('.game-menu-pane.open');
  await expect(menu).toBeVisible();
  await select(page,'.game-menu-pane.open','Character'); // The only entry whose press keeps the menu open.
  for (let i = 0; i < 4 && await menu.count(); i++) {
    await press(page,1);
    await page.waitForFunction(from => window.padPolls > from + 6, await page.evaluate(() => window.padPolls));
    await press(page,1,false);
    await page.waitForFunction(from => window.padPolls > from + 2, await page.evaluate(() => window.padPolls));
  }
  await expect(menu).toHaveCount(0);
  expect(await page.evaluate(() => window.lit)).toEqual([]);
  await press(page,CROSS);
  await expect(page.locator('.controller-hud li[data-pressed=true]')).toHaveCount(1);
  await press(page,CROSS,false);
});

test('circle closes a pane only right after it was opened', async ({page}) => {
  await enter(page,1280,720);
  await hear(page, ...stats({mana:850, maxMana:900}));
  const said = () => page.evaluate(() => window.mockReplies.messages.filter(m => m.includes('exura gran')).length);
  const settle = () => page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
  const entry = name => page.locator('.game-menu-pane').getByRole('button',{name,exact:true});
  for (const [name, selector] of [['Battle','.battle-list'],['Skills','.skill-pane']]) {
    const pane = page.locator(selector);
    const toggle = async on => {
      await openMenu(page);
      if (name === 'Skills') await select(page,'.game-menu-pane.open','Character');
      await expect(entry(name)).toHaveAttribute('aria-pressed', String(!on));
      if (process.env.SHOT && !on) await page.screenshot({path:process.env.SHOT.replace('.png', '-' + name + '.png')});
      await select(page,'.game-menu-pane.open',name);
      if (on) await expect(pane).toBeVisible(); else await expect(pane).toBeHidden();
      await settle();
    };
    if (name === 'Battle') {
      // A rat two steps away is a fight: there circle stays a hotkey.
      await toggle(true);
      await expect(page.locator('.controller-hud')).not.toContainText('○ Close');
      await toggle(false);
      await hear(page, 0x6c, ...u16(100), ...u16(102), 7, 1); // The rat leaves.
      expect(await page.evaluate(() => window.jameraWorld.getAllCreatures().map(c => c.name))).not.toContain('Rat');
    }
    const before = await said();
    await toggle(true);
    await expect(pane.locator('button:not(.entry):visible')).toHaveCount(0); // No ✕ to click with a controller.
    // The battle list says nothing about its button (#948).
    const says = expect(page.locator('.controller-hud'));
    await (name === 'Skills' ? says : says.not).toContainText('○ Close');
    await tap(page,1);
    await expect(pane).toBeHidden();
    await settle();
    expect(await said()).toBe(before);
    // Walking gives circle back to its hotkey, and the pane stays.
    await toggle(true);
    await page.evaluate(() => { window.testPad.buttons[15].pressed = true; });
    await settle(); await settle();
    await page.evaluate(() => { window.testPad.buttons[15].pressed = false; });
    await expect(page.locator('.controller-hud')).not.toContainText('○ Close');
    await tap(page,1);
    await expect.poll(said).toBe(before + 1);
    await expect(pane).toBeVisible();
    await toggle(false);
    // So does walking with a keyboard or the remote.
    await toggle(true);
    await (name === 'Skills' ? says : says.not).toContainText('○ Close');
    await page.keyboard.press('ArrowRight');
    await expect(page.locator('.controller-hud')).not.toContainText('○ Close');
    await toggle(false);
    await page.waitForTimeout(1500); // The spell's own cooldown.
  }
});

test('an open Skills panel lies over the spell buttons', async ({page}) => {
  await enter(page,1280,720);
  await tap(page,OPTIONS);
  await expect(page.locator('.game-menu-pane.open')).toBeVisible();
  await page.locator('.game-menu-pane').getByRole('button',{name:'Character',exact:true}).click();
  await page.locator('.game-menu-pane').getByRole('button',{name:'Skills',exact:true}).click();
  await expect(page.locator('.skill-pane')).toBeVisible();
  const layer = selector => page.locator(selector).evaluate(el => Number(getComputedStyle(el).zIndex));
  expect(await layer('.skill-pane')).toBeGreaterThan(await layer('.controller-hud'));
});

test('the spell buttons stay under the minimap in a wide, low window', async ({page}, info) => {
  await enter(page,1920,650);
  await page.screenshot({path:info.outputPath('low-window-1920.png')});
  const map = await box(page.locator('.minimap'));
  for (const slot of await page.locator('.controller-hud ul.on li').all()) expect(overlap(await box(slot), map)).toBe(false);
});

test('quick phrase editing fits a phone after switching to the mouse', async ({page}) => {
  await enter(page,390,844,'gamepad=1');
  await page.evaluate(() => localStorage.setItem('otclient.pad.phrases', JSON.stringify(['go', 'wait for me at the bank'])));
  await tap(page,1);
  await openPhrases(page);
  await page.mouse.move(10,10);
  await page.mouse.move(100,10);
  const bar = page.locator('.phrase-bar'), line = bar.locator('.phrase-line');
  await expect(line.getByRole('button',{name:'Edit'})).toBeVisible();
  const go = bar.getByRole('button',{name:'go',exact:true});
  for (const count of [4,5]) {
    if (count === 5) await go.focus();
    await expect(line.getByRole('button')).toHaveCount(count);
    expect((await box(line.getByRole('textbox'))).width).toBeGreaterThan(100);
    expect(await line.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  }
  await line.getByRole('button',{name:'Edit'}).click();
  await expect(line.getByRole('button',{name:'Edit'})).toHaveAttribute('aria-pressed','true');
  // Leave the short button near the right edge, with more words beyond it.
  await go.evaluate(el => { el.parentElement.scrollLeft = el.offsetLeft + el.offsetWidth - el.parentElement.clientWidth + 4; });
  await go.click();
  await expect(line.getByRole('textbox')).toHaveValue('go');
});

