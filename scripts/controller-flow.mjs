import assert from 'node:assert/strict';

/** Opens or closes the game menu. While a pad is in use its button is not on screen; Options presses it like this. */
export async function openMenu(page) {
  const button = page.locator('.game-menu-btn');
  await button.waitFor({state:'attached'});
  if (await button.isVisible()) await button.click();
  else await page.evaluate(() => document.querySelector('.game-menu-btn').click());
}

export function saveHotkeys({words, repeat = Array(24).fill(false)}) {
  localStorage.setItem('otclient.controllerPresets', JSON.stringify({active:0, list:[{name:'Hunting', words, repeat}]}));
}

// These functions are also serialized into Chromium 79 by Puppeteer 2.
export function fakeController() {
  // The controller tests are written for the big arrangement, in a window with room for it.
  const pad = {
    // A real DualSense id: button names follow the pad family (buttonNames.ts).
    id: 'DualSense Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 0ce6)', index: 0, mapping:'standard', connected: true,
    buttons: Array.from({length:18}, () => ({value:0, pressed:false})), axes:[0,0,0,0],
  };
  window.surfaceScans = 0;
  const query = document.querySelectorAll;
  document.querySelectorAll = function (selector) {
    if (selector.includes('.game-menu-pane.open') && selector.includes('[data-pad-dialog]')) window.surfaceScans++;
    return query.call(this,selector);
  };
  window.testPad = pad;
  window.padPolls = 0;
  Object.defineProperty(navigator, 'getGamepads', {configurable:true, value: function () {
    window.padPolls++;
    if (window.observeWalkthroughPad) window.observeWalkthroughPad(pad);
    return [pad.connected ? pad : null];
  }});
  // The repeat test arms a timestamp probe after world entry. Keep only times for its fixed spell.
  window.mockReplies = { east:0, messages:[] };
  const Native = window.WebSocket;
  window.WebSocket = class extends Native {
    send(data) {
      if (window.mockExuraTimes && new URL(this.url).pathname === '/game') {
        const bytes = new Uint8Array(data);
        if (String.fromCharCode.apply(null,bytes.slice(-5)) === 'exura') window.mockExuraTimes.push(performance.now());
      }
      return super.send(data);
    }
    constructor(url, protocols) {
      super(url, protocols);
      // Automatic reconnects fail like a dead network until mockOffline is cleared.
      if (window.mockOffline) this.close();
      if (new URL(url).pathname !== '/game') return;
      window.dropMockSession = (offline = false) => { window.mockOffline = offline; this.close(); };
      const send = this.send;
      this.send = data => {
        // U16 length, then the opcode: 0x6a walks north-east.
        if (new Uint8Array(data.buffer || data)[2] === 0x6a) window.sentNorthEast = (window.sentNorthEast || 0) + 1;
        send.call(this, data);
      };
      let pending = new Uint8Array(0);
      this.addEventListener('message', event => {
        let bytes = new Uint8Array(event.data);
        if (pending.length) {
          const joined = new Uint8Array(pending.length + bytes.length);
          joined.set(pending);
          joined.set(bytes, pending.length);
          bytes = joined;
        }
        let offset = 0;
        while (offset + 2 <= bytes.length) {
          const length = bytes[offset] | (bytes[offset + 1] << 8);
          const end = offset + 2 + length;
          if (end > bytes.length) break;
          const frame = bytes.subarray(offset, end);
          if (frame[2] === 0x66) window.mockReplies.east++;
          if (frame[2] === 0xb4 && frame.length >= 6) {
            const textLength = frame[4] | (frame[5] << 8);
            window.mockReplies.messages.push(String.fromCharCode.apply(null, frame.subarray(6, 6 + textLength)));
          } else if (frame[2] === 0xaa) {
            window.mockReplies.messages.push(String.fromCharCode.apply(null, frame));
          }
          offset = end;
        }
        pending = bytes.slice(offset);
      });
    }
  };
}

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(fn, label) {
  for (let i = 0; i < 150; i++) {
    const result = await fn();
    if (result) return result;
    await delay(100);
  }
  throw Error('Timed out waiting for ' + label);
}
export async function press(page, index, held = true) {
  await page.evaluate(({index,held}) => new Promise(done => {
    const b = window.testPad.buttons[index];
    b.pressed = held; b.value = held ? 1 : 0;
    requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(done)));
  }), {index,held});
}
// Release on the next sampled frame, even when software rendering stalls.
// A round trip to the test runner while down could turn a tap into a hold.
export async function tap(page, index) {
  await page.evaluate(index => new Promise(done => {
    const button = window.testPad.buttons[index];
    requestAnimationFrame(() => {
      button.pressed = true;
      button.value = 1;
      requestAnimationFrame(() => {
        button.pressed = false;
        button.value = 0;
        requestAnimationFrame(done);
      });
    });
  }), index);
}
export const tapStick = tap;
/** The hotkeys themselves are the same for a finger, the mouse and the keys: these files belong to every player. */
export const hotkeyFiles = /\/gamepad\/(characterHotkeys|hotkeySlots|hotkeyOwner|hotkeyArt|spellPictures|presets|bindings|actions|actionIcons|buttonNames|touchNames|gestures|mapping)\.ts$|\/gamepad\/hud\.css$/;
/** Hotkeys in the game menu. */
export async function openHotkeys(page) {
  await tap(page,9);
  await select(page,'.game-menu-pane.open','Hotkeys');
  await until(() => page.evaluate(() => !!document.querySelector('.pad-hotkeys')), 'Hotkeys');
}
/** Holds Create until the quick phrases are there. */
export async function openPhrases(page) {
  // A press in the very frame a panel closes still belongs to that panel.
  await page.waitForFunction(() => !document.querySelector('.phrase-bar'));
  await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(done)))));
  await press(page,8);
  await page.waitForFunction(() => !!document.querySelector('.phrase-bar'));
  await press(page,8,false);
}

// Drive focus using actual D-pad presses. The browser supplies geometry;
// the test never calls focus(), click(), fill(), or dispatches a key.
export async function select(page, selector, label) {
  for (let attempt = 0; attempt < 50; attempt++) {
    const decision = await page.evaluate(({selector,label}) => {
      const root = document.querySelector(selector);
      if (!root) return 'wait';
      // Without its second line. This runs in Chromium 79: no ?. here.
      const nameOf = e => { const name = e.querySelector('.gp-label'); return name && name.firstChild && name.firstChild.textContent; };
      const items = Array.from(root.querySelectorAll('button:enabled,input:enabled,a[tabindex="0"],.msg[tabindex="0"]')).filter(e => e.getClientRects().length);
      const dest = items.find(e => (e.getAttribute('aria-label') || e.textContent).trim() === label || e.textContent.trim().startsWith(label + '  ·')
        || nameOf(e) === label);
      if (!dest) return 'wait';
      const current = items.indexOf(document.activeElement && document.activeElement.classList.contains('pad-field-target')
        ? document.activeElement.previousElementSibling : document.activeElement);
      if (items[current] === dest || current === -1 && items[0] === dest) return 'activate';
      if (current === -1) return 13;
      const rects = items.map(e => e.getBoundingClientRect());
      const search = [[current,null]], visited = new Set([current]);
      while (search.length) {
        const pair = search.shift(), i = pair[0], first = pair[1];
        for (const button of [12,13,14,15]) {
          const vertical = button === 12 || button === 13;
          const sign = button === 12 || button === 14 ? -1 : 1;
          let best = Infinity, next = i;
          rects.forEach((r,j) => {
            const row = items[i].closest('.pad-key-row');
            if (row) {
              const targetRow = vertical ? (button === 12 ? row.previousElementSibling : row.nextElementSibling) : row;
              if (items[j].parentElement !== targetRow) return;
            }
            const dx = (r.left+r.right-rects[i].left-rects[i].right)/2;
            const dy = (r.top+r.bottom-rects[i].top-rects[i].bottom)/2;
            const forward = (vertical ? dy : dx)*sign;
            const cost = forward+3*Math.abs(vertical ? dx : dy);
            if (forward >= 1 && cost < best) { next = j; best = cost; }
          });
          if (items[next] === dest) return first === null ? button : first;
          if (!visited.has(next)) { visited.add(next); search.push([next,first === null ? button : first]); }
        }
      }
      throw Error('Unreachable focus target: ' + label);
    }, {selector,label});
    if (decision === 'activate') { await tap(page,0); return; }
    if (decision === 'wait') await delay(100); else await tap(page,decision);
  }
  throw Error('Failed to select ' + label);
}

/** R1 until the spell picker shows this group. */
export async function openGroup(page, label) {
  const open = () => page.evaluate(() => (document.querySelector('.pad-editor [role=tab][aria-selected=true]') || {}).textContent);
  for (let i = 0; i < 6 && await open() !== label; i++) await tap(page,5);
  assert.equal(await open(),label);
}

export async function controllerFlow(page, url, production = false, interruptedLogin = false, onWorldReady) {
  await page.goto(url);
  await until(() => page.evaluate(() => window.padPolls > 2), 'controller polling');
  await tap(page,9); // Wake the pad before its first mapped press.
  for (const label of ['Account number','Password']) {
    await select(page,'.jamera-login',label);
    assert.equal(await page.evaluate(() => document.activeElement.tagName),'BUTTON');
    await select(page,'[data-pad-dialog]','1');
    await select(page,'[data-pad-dialog]','Done');
    assert.equal(await page.evaluate(() => document.activeElement.tagName === 'INPUT'),false);
  }
  await select(page,'.jamera-login','Log in');
  if (interruptedLogin) {
    // The page tries again by itself: nobody presses anything here.
    await until(() => page.evaluate(() => [...document.querySelectorAll('.jamera-login button')].some(b => b.textContent.includes('Trinity'))), 'login retry');
  }
  await select(page,'.jamera-login','Trinity');
  await until(() => page.evaluate(() => document.querySelector('.hud') && document.querySelector('body > canvas')), 'world HUD and canvas');
  await press(page,15);
  try { await until(() => page.evaluate(() => window.mockReplies.east > 0), 'server-confirmed movement'); }
  finally { await press(page,15,false); }
  await tap(page,0);
  const reply = word => until(() => page.evaluate(word => window.mockReplies.messages.some(m => m.endsWith(word)),word),word);
  await reply('exura');
  if (!production) assert.equal(await page.evaluate(() => window.jameraWorld.playerX > 100 && window.jameraChat.manager.speechBubbles.some(b => b.text === 'exura')),true);
  await tap(page,7); await reply('Target 1073741825');
  await tap(page,7); await reply('Target 1073741826');
  await press(page,10);
  try {
    await until(() => page.evaluate(() => window.mockReplies.messages.filter(m => m.endsWith('Target 0')).length === 2), 'explicit stop after switching');
  } finally { await press(page,10,false); }
  const targets = await page.evaluate(() => window.mockReplies.messages.map(m => /Target (\d+)$/.exec(m)).filter(Boolean).map(match => Number(match[1])));
  assert.deepEqual(targets,[0x40000001,0,0x40000002,0]);
  if (!production) {
    await tap(page,9);
    await select(page,'.game-menu-pane.open','Hotkeys');
    for (const [layer, held, had, group, spell] of [['L1',4,'Loot nearby','Support','Haste · utani hur'],['L2',6,'Empty','Healing','Antidote · exana pox']]) {
      await press(page,held); // Shows that set.
      await select(page,'[data-pad-dialog]', layer + ' + ✕: ' + had);
      await press(page,held,false);
      await openGroup(page,group);
      await select(page,'[data-pad-dialog]',spell);
    }
    await tap(page,1);
  }
  for (const [index, layer] of [[4,'L1'],[6,'L2']]) {
    await press(page,index);
    assert.equal(await page.evaluate(() => document.querySelector('.controller-hud strong').textContent),layer);
    await tap(page,0);
    if (!production) await reply(layer === 'L1' ? 'utani hur' : 'exana pox');
    await press(page,index,false);
  }
  if (!production) {
    // On a computer, unplugging returns to keyboard and mouse without a blocking dialog (#707).
    await press(page,15);
    await page.evaluate(() => { window.testPad.connected = false; });
    await until(() => page.evaluate(() => !document.documentElement.classList.contains('pad-input')), 'desktop input after unplug');
    assert.equal(await page.evaluate(() => !!document.querySelector('[aria-label^="Controller disconnected"]')), false);
    await page.evaluate(() => { window.testPad.connected = true; });
    await press(page,15,false); await tap(page,9);
    await until(() => page.evaluate(() => document.documentElement.classList.contains('pad-input')), 'controller resumes');
    // The waking Options press may open the game menu (or be spent selecting the pad): leave it closed.
    await delay(300);
    if (await page.evaluate(() => !!document.querySelector('.game-menu-pane.open'))) await tap(page,9);
    await until(() => page.evaluate(() => !document.querySelector('.game-menu-pane.open')), 'game menu closed');
  }
  if (production) {
    await until(() => page.evaluate(() => Array.from(document.body.children).some(e => /^fps \d+/m.test(e.textContent) && /atlas [1-9]/.test(e.textContent) && /repaint [0-9]+ms/.test(e.textContent))), 'renderer metrics');
    const before = await page.evaluate(() => window.surfaceScans);
    assert.ok(before > 0, 'surface scan counter observes real UI transitions');
    const polls = await page.evaluate(() => window.padPolls);
    await page.evaluate(async () => {
      const metrics = document.querySelector('.game-metrics');
      // Force several independent text mutations even when the sampled FPS stays constant.
      for (let i = 0; i < 5; i++) {
        metrics.replaceChildren(metrics.textContent);
        await new Promise(resolve => requestAnimationFrame(resolve));
      }
    });
    await delay(1250);
    assert.ok(await page.evaluate(() => window.padPolls) > polls);
    const idleScans = await page.evaluate(() => window.surfaceScans) - before;
    assert.ok(idleScans <= 1,'Idle surface scans: ' + idleScans);
    const baseline = await page.evaluate(() => ({
      size:[innerWidth,innerHeight],
      heap: performance.memory ? performance.memory.usedJSHeapSize : null,
      metrics:Array.from(document.body.children).find(e => /^fps \d+/m.test(e.textContent)).textContent,
      globals:['jameraClient','jameraPixi','jameraWorld','jameraChat'].filter(k => k in window),
    }));
    assert.deepEqual(baseline.globals,[]);
    console.log('MOCK_BASELINE', JSON.stringify(baseline));
    await tap(page,9);
    assert.equal(await page.evaluate(() => !!document.querySelector('.game-menu-pane.open')),true);
    assert.equal(await page.evaluate(() => window.dispatchEvent(new KeyboardEvent('keydown',{keyCode:461,bubbles:true,cancelable:true}))),false);
    await until(() => page.evaluate(() => !document.querySelector('.game-menu-pane.open')), 'remote Back');
    if (onWorldReady) await onWorldReady();
    await page.evaluate(() => window.dropMockSession(true));
    await until(() => page.evaluate(() => !document.querySelector('[data-role="reconnect-panel"]').hidden), 'reconnect screen');
    // Back leaves it once a press can no longer be meant for the game.
    await delay(1600);
    await tap(page,1);
    assert.equal(await page.evaluate(() => document.querySelector('.jamera-login').hidden || !!document.querySelector('.controller-hud')),false);
    return baseline;
  }
}

// Shared with Puppeteer 2 so the calibrated path is also exercised by Chromium 79.
export async function verifyHatRoll(page) {
  await page.evaluate(() => {
    const pad = window.testPad;
    const profile = {};
    for (const name of ['cross','circle','square','triangle','r1','r2','l1','l2','options','create','l3','r3','touchpad','leftX+','leftX-','leftY+','leftY-','rightX+','rightX-','rightY+','rightY-']) {
      profile[name] = null;
    }
    profile.cross = {button:0}; profile.circle = {button:1}; profile.options = {button:9};
    for (const [name,active] of [['up',-1],['right',-.43],['down',.14],['left',.71]]) {
      profile[name] = {axis:0,neutral:1.29,active};
    }
    pad.id = 'Calibrated hat fixture';
    localStorage.setItem('otclient.pad.' + pad.id,JSON.stringify(profile));
    pad.mapping = '';
    pad.axes[0] = 1.29;
  });
  await tap(page,8); // Wake the replacement pad with an unassigned button.
  async function roll(raw) {
    await page.evaluate(value => new Promise(done => {
      window.testPad.axes[0] = value;
      requestAnimationFrame(() => requestAnimationFrame(done));
    }), raw);
  }
  // A hat held in a corner is two directions at once: the diagonal.
  const before = await page.evaluate(() => window.sentNorthEast || 0);
  await roll(-1);
  await roll(-.71);
  try {
    await until(() => page.evaluate(n => (window.sentNorthEast || 0) > n, before), 'diagonal step from calibrated hat');
  } finally { await roll(1.29); }
}

/**
 * Holds a button without a picture on the screen, or several together, until each ring shows, and lets go in that same frame.
 * Gives the boxes of `others` before and during the hold, of the words for the last button and of its ring (null: not on the screen),
 * and in `cut` every text in that corner that is not shown whole.
 * A ring is there for less than a second. A slow machine can stand still for longer after a picture, so frames have to come quickly first.
 */
export const boxesInHold = (page, button, others) => page.evaluate(async ([button, others]) => {
  const frame = () => new Promise(next => requestAnimationFrame(next));
  const until = performance.now() + 8000;
  for (let quick = 0, last = await frame(); quick < 5 && last < until;) { const now = await frame(); quick = now - last < 100 ? quick + 1 : 0; last = now; }
  return new Promise((done, failed) => {
  const box = selector => {
    const r = [...document.querySelectorAll(selector)].find(el => el.getClientRects().length)?.getBoundingClientRect();
    return r ? {x:r.x, y:r.y, width:r.width, height:r.height} : null;
  };
  const rings = () => document.querySelectorAll('.controller-hud-hold .hold-ring').length;
  // What the letters need, to a part of a pixel: scrollWidth is rounded, and less than a pixel already cuts one off.
  const needs = el => { const text = document.createRange(); text.selectNodeContents(el); return text.getBoundingClientRect().width; };
  const cutTexts = () => [...document.querySelectorAll('.controller-corner .action')]
    .filter(el => el.getClientRects().length && (el.scrollWidth > el.clientWidth || needs(el) > el.getBoundingClientRect().width + .02)).map(el => el.textContent);
  const down = [].concat(button).map(index => window.testPad.buttons[index]), since = performance.now(), before = others.map(box);
  for (const b of down) { b.value = 1; b.pressed = true; }
  requestAnimationFrame(function look() {
    const ring = rings() === down.length;
    if (!ring && performance.now() - since < 10000) { requestAnimationFrame(look); return; }
    const mine = '.controller-hud-hold:last-child';
    const seen = {before, during:others.map(box), hint:box(mine), ring:box(mine + ' .hold-ring'), text:document.querySelector(mine)?.textContent, cut:cutTexts()};
    for (const b of down) { b.value = 0; b.pressed = false; }
    if (ring) requestAnimationFrame(() => requestAnimationFrame(() => done(seen)));
    else failed(Error('no ring'));
  });
  });
}, [button, others]);

/** Holds R3 for the menu of the tile. With somebody around the hold opens the Battle list, and triangle leads on to that menu. */
export async function holdForTile(page) {
  const list = page.locator('.battle-pick'), menu = page.locator('.action-sheet');
  await press(page,11);
  try { await list.or(menu).waitFor(); }
  finally { await press(page,11,false); }
  if (await list.count()) await tap(page,3);
  await menu.waitFor();
}
