// #693: the TV HUD while playing with a controller, in every state the player meets.
// What the server would say is written straight into the game socket, so each state is exact.
import {expect, test} from '@playwright/test';
import {mockAssets} from './mock-assets.mjs';
import {fakeController, press, tap} from './controller-flow.mjs';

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
  await page.addInitScript(words => {
    localStorage.setItem('jamera.controllerSpells', JSON.stringify(words));
    localStorage.setItem('jamera.controller.spellSetsTip', 'seen');
    const Pad = window.WebSocket;
    window.WebSocket = class extends Pad {
      constructor(url, protocols) { super(url, protocols); if (new URL(url).pathname === '/game') window.gameSocket = this; }
    };
  }, spells);
  for (const [file,body] of Object.entries(mockAssets)) await page.route('**/assets/760/' + file,r => r.fulfill({body}));
  await page.goto('/jamera.html?' + query + '&autologin=0&telemetry=0&proxy=ws://127.0.0.1:18090');
  if (query === 'tv=1') {
    await expect.poll(() => page.evaluate(() => window.padPolls)).toBeGreaterThan(0);
    await tap(page,OPTIONS);
  }
  await page.getByLabel('Account number').fill('1');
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
      ['✕ exori','○ exura gran','□ Target next monster','△ utani hur','R1 utamo vita','R2 exevo flam hur']);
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
    await expect(slot('circle')).toHaveAttribute('data-nomana','false');
    await hear(page, ...stats({mana:62, maxMana:900}));
    await expect(slot('circle')).toHaveAttribute('data-nomana','true');
    await expect(slot('square')).toHaveAttribute('data-nomana','false');
    // The drop belongs to one spell: it lies inside that spell's own ring.
    for (const key of ['cross','circle']) {
      const ring = await box(slot(key).locator('.pad-ring')), drop = await box(slot(key).locator('.pad-drop'));
      const dx = drop.x + drop.width/2 - ring.x - ring.width/2, dy = drop.y + drop.height/2 - ring.y - ring.height/2;
      expect(Math.hypot(dx,dy) + drop.width/2).toBeLessThanOrEqual(ring.width/2);
      for (const symbol of await page.locator('.controller-hud ul.on .pad-key').all()) expect(overlap(drop, await box(symbol))).toBe(false);
    }
    await shot('spells-no-mana');
    // This spell is back in a second, less than an assertion can take: note each state as it comes.
    await slot('square').evaluate(li => {
      window.seen = [];
      new MutationObserver(all => { for (const {attributeName:name} of all) if (li.getAttribute(name) === 'true') window.seen.push(name); })
        .observe(li, {attributes:true, attributeFilter:['data-pressed','data-cooling','data-fresh']});
    });
    await press(page,2);
    await expect(slot('square')).toHaveAttribute('data-pressed','true');
    await expect.poll(() => page.evaluate(() => window.seen)).toContain('data-cooling');
    await shot('spells-pressed');
    await press(page,2,false);
    // Again without a picture: one holds the page up, and a flash that would come late is left out.
    await expect(slot('square')).toHaveAttribute('data-cooling','false');
    await page.evaluate(() => { window.seen = []; });
    await tap(page,2);
    await expect.poll(() => page.evaluate(() => window.seen)).toContain('data-fresh');
    expect(await page.evaluate(() => window.seen.indexOf('data-cooling') < window.seen.indexOf('data-fresh'))).toBe(true);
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
    await expect(page.locator('.controller-hud-empty')).toHaveText('No spells here yet. Options → Controller spells');
    await shot('spells-empty-set');
    await press(page,L2,false);
  });
}

for (const [width,height] of [[1280,720],[1920,1080]]) {
  test('player status shows bars, experience, a hit, low health and conditions at ' + width, async ({page}, info) => {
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
    await hear(page, ...stats({hp:97, max:445, level:60, percent:37, mana:62, maxMana:1420}));
    await icons(1 | 128);
    // The bar drops at once; what was lost stays in view for a moment.
    const wide = part => page.locator('.hud .hp ' + part).evaluate(el => el.getBoundingClientRect().width);
    await page.waitForTimeout(300);
    expect(await wide('.trail')).toBeGreaterThan(await wide('.fill'));
    await expect(page.locator('.hud-heart')).toBeVisible();
    await expect(page.locator('.hud-danger')).toBeVisible();
    await shot('status-low');
    await expect.poll(async () => Math.abs(await wide('.trail') - await wide('.fill'))).toBeLessThan(1);
    await expect(chip.locator('b').first()).toBeHidden({timeout:4000});
    await shot('status-icons');
  });
}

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

test('an open Skills panel lies over the spell buttons', async ({page}) => {
  await enter(page,1280,720);
  await tap(page,OPTIONS);
  await expect(page.locator('.game-menu-pane.open')).toBeVisible();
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

test('the notes fit a phone that has the big screen and a pad', async ({page}, info) => {
  await page.addInitScript(() => localStorage.setItem('jamera.display.layout','big'));
  await enter(page,390,844,'gamepad=1');
  await tap(page,1);
  await expect(page.locator('html.tv-layout.pad-input')).toHaveCount(1);
  await press(page,L1); await press(page,L2);
  const note = page.locator('.controller-hud-empty');
  await expect(note).toBeVisible();
  // The longest one there is.
  await note.evaluate(el => { el.textContent = 'Hold a shoulder button for more spells. '.repeat(4); });
  await page.screenshot({path:info.outputPath('phone-big-screen-pad-390.png')});
  const b = await box(note);
  expect(b.x).toBeGreaterThanOrEqual(0);
  expect(b.x + b.width).toBeLessThanOrEqual(390);
  for (const other of ['.chat-glance-stack','.controller-hud-set[data-set="2"]']) expect(overlap(b, await box(page.locator(other)))).toBe(false);
});
