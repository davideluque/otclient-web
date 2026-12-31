// One interface size for everything: each text, button, field, picture and bar keeps its share of the whole
// at Small, Medium and Large. A new part that has a size of its own fails here.
import { lettersRead } from './letters-read.mjs';
import {expect, test} from '@playwright/test';
import {waitForBounces} from './lib/pressBounce.mjs';
import {mockAssets} from './mock-assets.mjs';
import {fakeController, openMenu, tap} from './controller-flow.mjs';
import { noPanels } from './lib/sidePanels.mjs';

const OPTIONS = 9, CIRCLE = 1;
/** Their room is what the window leaves: the map, the bags at the edge, the rows of the menu (closer together when all 13 have to fit) and the picture of the outfit. */
const FILLS = ['.map-view canvas', '.container-pane', '.window .grid .cell', '.game-menu-list', '.outfit-picture canvas'];
const SIZES = ['small','medium','large'];
async function open(page, width, height, saved = {}) {
  await page.setViewportSize({width,height});
  await page.addInitScript(fakeController);
  await page.addInitScript(values => {
    localStorage.clear();
    for (const key of Object.keys(values)) localStorage.setItem(key,values[key]);
  }, {[lettersRead.name]:lettersRead.value, ...saved});
  for (const [file,body] of Object.entries(mockAssets)) await page.route('**/assets/760/' + file,r => r.fulfill({body}));
  await page.goto('/play.html?autologin=0&telemetry=0&proxy=ws://127.0.0.1:18090');
  await expect(page.locator('.login-panel')).toBeVisible();
  await expect(page.locator('html.tv-layout')).toHaveCount(1);
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(700); // The page checks once whether the server answers.
}
async function enterGame(page) {
  await page.getByLabel('Account number',{exact:true}).fill('1');
  await page.getByLabel('Password',{exact:true}).fill('1');
  await page.keyboard.press('Enter');
  await page.getByRole('button',{name:/Trinity/}).click();
  await expect(page.locator('.hud')).toBeVisible();
  await expect(page.locator('.login-backdrop')).toHaveCount(0,{timeout:15000});
}
const choose = (page, size) => page.evaluate(size => { document.documentElement.dataset.uiSize = size; }, size);

/** Each visible part: the size of its text, and the box of what has one of its own. Lengths are in units of the interface. */
const measure = (page, unitOf) => page.evaluate(unitOf => {
  const probe = document.body.appendChild(document.createElement('div'));
  probe.style.cssText = 'position:fixed;width:calc(1000*var(' + unitOf + '))';
  const unit = probe.getBoundingClientRect().width / 1000;
  probe.remove();
  const parts = {}, seen = {}, floor = [];
  for (const el of document.querySelectorAll('body *')) {
    if (el.closest('svg') && el.tagName !== 'svg' || !el.checkVisibility({visibilityProperty:true})) continue;
    const box = el.getBoundingClientRect(), css = getComputedStyle(el);
    if (!box.width || !box.height || el.matches('option')) continue;
    // The game view fills the window; it is no part of the interface.
    if (el === window.jameraPixi?.canvas || el.tagName === 'CANVAS' && box.width > innerWidth * .9) continue;
    const path = [];
    for (let at = el; at && at !== document.body && path.length < 4; at = at.parentElement) path.unshift(at.classList[0] ? '.' + at.classList[0] : at.tagName.toLowerCase());
    let name = path.join(' ');
    seen[name] = (seen[name] ?? 0) + 1;
    name += ' ' + seen[name];
    const text = [...el.childNodes].some(node => node.nodeType === 3 && node.data.trim()) || el.matches('input,textarea');
    if (text) parts[name + ' text'] = parseFloat(css.fontSize) / unit;
    if (text && parseFloat(css.fontSize) <= 11) floor.push(name + ' text');
    if (text && parseFloat(css.fontSize) < 11) throw Error(name + ' cannot be read: ' + css.fontSize);
    if (el.matches('button,input,canvas,svg,img,[role=button],.cell,.hud-bar,.gp-key,li[data-key]')) parts[name + ' height'] = box.height / unit;
    if (el.matches('.minimap,.hud-bar,.hud-level,canvas,.battle-list,.skill-pane,.inventory-pane,.container-pane,.cell,li[data-key]')) parts[name + ' width'] = box.width / unit;
  }
  return {unit, parts, floor};
}, unitOf);

/** What has another share of the whole at another size. */
async function compare(page, what, shot, unitOf = '--gp-u') {
  const all = {};
  for (const size of SIZES) {
    await choose(page,size);
    await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
    await waitForBounces(page);
    all[size] = await measure(page,unitOf);
    await shot?.(what + '-' + size);
  }
  expect(all.small.unit / all.medium.unit, what).toBeCloseTo(.9,2);
  expect(all.large.unit / all.medium.unit, what).toBeCloseTo(1.25,2);
  const names = Object.keys(all.large.parts), off = [];
  expect(names.length, what + ' has parts').toBeGreaterThan(3);
  for (const name of names) {
    // The smallest texts stop at 11 pixels in Small.
    const sizes = SIZES.map(size => size === 'small' && all.small.floor.includes(name) ? all.medium.parts[name] : all[size].parts[name]);
    if (!name.endsWith('text') && FILLS.some(part => name.includes(part))) continue;
    // Lines of one or two pixels do not grow, so a small box may differ by that much.
    if (sizes.some(size => size === undefined || Math.abs(size - sizes[2]) > Math.max(name.endsWith('text') ? .2 : 3.5, sizes[2] * .03))) {
      off.push(name + ': ' + sizes.map(size => size?.toFixed(1) ?? 'not there').join(', '));
    }
  }
  expect.soft(off, what).toEqual([]);
}

test('one size for everything in the side panels', async ({page}, info) => {
  test.setTimeout(150_000);
  // So wide that they have room at Large, too.
  await open(page,3440,1440);
  await enterGame(page);
  for (const name of ['.battle-list','.inventory-pane','.minimap','.hud']) await expect(page.locator('.side ' + name)).toBeVisible();
  await openMenu(page);
  for (const name of ['Character','Skills']) await page.locator('.game-menu-pane').getByRole('button',{name,exact:true}).click();
  await expect(page.locator('.side .skill-pane')).toBeVisible();
  await expect(page.locator('.gp-popup')).toHaveCount(0,{timeout:15_000}); // A message has the size of the floating windows.
  await compare(page,'panels',name => process.env.PICTURES && page.screenshot({path:info.outputPath(name + '.png')}),'--side-u');
});

for (const [width, height] of [[1280,720], [1920,1080]]) {
  test('one size for everything with mouse and keyboard at ' + width, async ({page}, info) => {
    test.setTimeout(150_000);
    const shot = name => process.env.PICTURES && page.screenshot({path:info.outputPath(name + '-' + width + '.png')});
    await open(page,width,height,noPanels);
    await compare(page,'login',shot);
    await page.getByRole('button',{name:'Settings',exact:true}).click();
    await compare(page,'login-settings',shot);
    await page.getByRole('button',{name:'Done',exact:true}).click();
    await enterGame(page);
    const menu = async (...names) => {
      await openMenu(page);
      for (const name of names) await page.locator('.game-menu-pane').getByRole('button',{name,exact:true}).click();
    };
    // The hotkeys show no keys while somebody types or a window like Trade is open, and notice within 100 ms that it is over.
    const typed = () => expect(page.locator('.touch-hotkeys.typing')).toHaveCount(0);
    const fixture = async name => {
      await menu('Chat');
      await page.locator('.quick-chat-expand').click();
      await page.evaluate(name => {
        document.querySelector('.full-chat-input-row input').value = 'fixture ' + name;
        document.querySelector('.full-chat-input-row button').click();
        document.querySelector('.full-chat-close').click();
      }, name);
    };
    await menu('Battle'); await menu('Character','Skills');
    await compare(page,'game',shot);
    await menu('Battle'); await menu('Character','Skills');
    const panes = [
      ['menu','.game-menu-pane',() => openMenu(page)],
      ['chat','.full-chat-card',async () => { await menu('Chat'); await page.locator('.quick-chat-expand').click(); }],
      ['settings','.settings-panel',() => menu('Settings')],
      ['map','.map-screen',() => menu('Map')],
      ['vip','.vip-list .card',() => menu('VIP')],
      ['changelog','.changelog-card',() => menu('Changelog')],
      ['hotkeys','.pad-hotkeys',async () => { await menu('Hotkeys'); await page.getByRole('tab',{name:'Ring',exact:true}).click(); }],
      ['shop','.shop-pane',() => fixture('shop')],
      ['trade','.trade-pane',() => fixture('trade')],
      ['letter','.text-window .card',() => fixture('letter')],
      ['container','.container-pane',async () => { await fixture('container'); await typed(); }],
    ];
    for (const [name, selector, show] of panes) {
      await show();
      await expect(page.locator(selector).first(), name).toBeVisible();
      await compare(page,name,shot);
      const close = page.locator(selector).first().getByRole('button',{name:/close|done|cancel/i});
      if (name === 'menu') await page.mouse.click(40,Math.round(height * .6));
      else if (await close.count()) await close.first().click();
      else await page.keyboard.press('Escape');
      await expect(page.locator(selector).first(), name).toBeHidden();
      await typed();
    }
    await menu('Inventory');
    await expect(page.locator('.inventory-pane')).toBeVisible();
    // The mouse was left over the small map, which then shows its buttons.
    await page.mouse.move(40,Math.round(height * .6));
    await compare(page,'inventory',shot);
  });

  test('one size for everything with the controller at ' + width, async ({page}, info) => {
    test.setTimeout(150_000);
    const shot = name => process.env.PICTURES && page.screenshot({path:info.outputPath('pad-' + name + '-' + width + '.png')});
    // As many presets as there can be, with the longest names.
    const list = [1,2,3,4,5].map(i => ({name:'WWWWWWWWWWWW ' + i, words:Array(24).fill(''), repeat:Array(24).fill(false)}));
    await open(page,width,height,{'otclient.controllerPresets':JSON.stringify({active:4,list})});
    await enterGame(page);
    await tap(page,CIRCLE);
    await expect(page.locator('html.pad-input')).toHaveCount(1);
    // The line of R3 comes a moment after the monster; in the middle of the comparison it would be missing at one size.
    await expect(page.locator('.controller-r3')).toBeVisible();
    await compare(page,'game',shot);
    const menu = async name => {
      await tap(page,OPTIONS);
      // Not a click of the mouse, which would take over from the controller.
      for (const label of name === 'Outfit' ? ['Character',name] : [name]) {
        await page.locator('.game-menu-pane').getByRole('button',{name:label,exact:true}).evaluate(el => el.click());
      }
    };
    for (const [name, selector, entry] of [['menu','.game-menu-pane'],['inventory','.inventory-screen','Inventory'],['settings','.settings-panel','Settings'],['chat','.full-chat-card','Chat'],['outfit','.outfit-dialog','Outfit']]) {
      if (entry) await menu(entry); else await tap(page,OPTIONS);
      await expect(page.locator(selector).first(), name).toBeVisible();
      await compare(page,name,shot);
      for (let i = 0; i < 3 && await page.locator(selector).first().isVisible(); i++) await tap(page,CIRCLE);
      await expect(page.locator(selector).first(), name).toBeHidden();
    }
    await menu('Hotkeys');
    await expect(page.locator('.pad-hotkeys')).toBeVisible();
    await fits(page,'.pad-hotkeys',shot);
    await tap(page,CIRCLE);
    await expect(page.locator('.pad-hotkeys')).toBeHidden();
  });
}

/** The picture of the controller needs the whole screen, so Large cannot make all of it larger: it has to fit, and no part of it may be smaller than in Medium. */
async function fits(page, selector, shot) {
  let before = {text:0, width:0};
  for (const size of SIZES) {
    await choose(page,size);
    await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
    const got = await page.locator(selector).evaluate(el => {
      const box = el.getBoundingClientRect();
      const outside = [...el.querySelectorAll('.pad-spot,.pad-set,.pad-side button,.pad-presets button,.pad-presets small,.gp-hints .gp-key')].filter(part => {
        const at = part.getBoundingClientRect();
        return at.left < box.left - 1 || at.right > box.right + 1 || at.top < box.top - 1 || at.bottom > box.bottom + 1;
      }).map(part => part.getAttribute('aria-label') || part.textContent);
      // The names of what the sticks do are ours, so they have to fit; a spell's name may be longer.
      const cut = [...el.querySelectorAll('[data-spot=l3] b,[data-spot=r3] b,[data-spot=l3] small,[data-spot=r3] small')].filter(name => name.scrollWidth > name.clientWidth).map(name => name.textContent);
      return {outside, cut, scrolls: el.scrollHeight > el.clientHeight + 1, width: el.querySelector('.pad-map').getBoundingClientRect().width, inView: box.top >= innerHeight * .05 - 1 && box.bottom <= innerHeight * .95 + 1 && box.left >= innerWidth * .05 - 1 && box.right <= innerWidth * .95 + 1,
        text: Math.min(...[...el.querySelectorAll('.pad-spot-text > *')].map(part => parseFloat(getComputedStyle(part).fontSize)))};
    });
    await shot?.('hotkeys-' + size);
    expect(got, size).toMatchObject({outside:[], cut:[], scrolls:false, inView:true});
    expect(got.text, size).toBeGreaterThanOrEqual(Math.max(11, before.text - .01));
    expect(got.width, size).toBeGreaterThanOrEqual(before.width - .5);
    before = got;
  }
}
