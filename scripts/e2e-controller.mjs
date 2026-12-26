import { walkthrough } from './controller-walkthrough.mjs';
import { checkLayout, checkPanels } from './tv-layout-check.mjs';
import { readFile } from 'node:fs/promises';
import { expect } from '@playwright/test';
import { test } from './startup-test.mjs';
import {controllerFlow, fakeController, openMenu, press, select, tap, tapStick, verifyHatRoll, openControls, openPhrases} from './controller-flow.mjs';
import { mockAssets, stressAssets } from './mock-assets.mjs';

const production = process.env.TV_SMOKE === '1';
const sizes = production ? [[1280,720],[1920,1080]] : [[1100,700]];
for (const [width,height] of sizes) {
  test('controller login, walk, cast and target at ' + width, async ({page}) => {
    test.setTimeout(120000);
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.setViewportSize({width,height});
    await page.addInitScript(fakeController);
    if (production) await page.addInitScript(() => {
      delete Element.prototype.replaceChildren;
      delete Array.prototype.at;
      delete Object.hasOwn;
    });
    for (const [name,body] of Object.entries(mockAssets)) {
      await page.route('**/assets/760/' + name, r => r.fulfill({contentType:'application/octet-stream',body}));
    }
    if (!production) {
      let first = true;
      await page.routeWebSocket(/\/login$/, socket => {
        if (first) {
          first = false;
          socket.onMessage(() => socket.close({code:1000, reason:'mock early close'}));
        } else socket.connectToServer();
      });
    }
    // The proxy appends every page's events to one file; only this page's lines count.
    const file = new URL('../test-results/tv-diagnostics/device-events.jsonl',import.meta.url);
    const logged = async () => { try { return await readFile(file,'utf8'); } catch { return ''; } };
    const before = (await logged()).length;
    await controllerFlow(page,'/jamera.html?autologin=0&telemetry=0&metrics=1&' + (production ? 'tv=1&tvlogs=1' : 'gamepad=1') + '&proxy=ws://127.0.0.1:18090',production,!production);
    expect(errors).toEqual([]);
    if (production) {
      await expect.poll(async () => (await logged()).slice(before).includes('"kind":"renderer-ready"')).toBe(true);
    }
  });
}
test('flags off leave controller and TV modules unloaded', async ({page}) => {
  const paths = [];
  page.on('request', r => paths.push(new URL(r.url()).pathname));
  await page.addInitScript(() => localStorage.setItem('jamera.display.size','small'));
  await page.addInitScript(fakeController);
  await page.addInitScript(() => Object.defineProperty(navigator, 'userAgent', {configurable:true, value:'Web0S test'}));
  for (const [name,body] of Object.entries(mockAssets)) {
    await page.route('**/assets/760/' + name, r => r.fulfill({contentType:'application/octet-stream',body}));
  }
  await page.goto('/jamera.html?tv=0&gamepad=0&autologin=0&telemetry=0&proxy=ws://127.0.0.1:18090');
  await page.getByLabel('Account number',{exact:true}).fill('1');
  await page.getByLabel('Password',{exact:true}).fill('1');
  await page.getByRole('button',{name:'Log in'}).click();
  await page.getByRole('button',{name:/Trinity/}).click();
  await expect(page.locator('.hud')).toBeVisible();
  await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
  expect(await page.evaluate(() => window.padPolls)).toBe(0);
  expect(paths.filter(p => /\/lib\/(gamepad|tv)\//.test(p) || /\/assets\/(?:lazy-)?(?:runtime|setup|logs)-/.test(p))).toEqual([]);
  await expect(page.locator('.pad-active,.tv-layout,.controller-hud,[data-pad-dialog]')).toHaveCount(0);
});

if (production) test('diagnostics save the TV observations on the proxy host', async ({page}) => {
  await page.addInitScript(fakeController);
  await page.goto('/diagnostics.html?proxy=ws://127.0.0.1:18090');
  await page.evaluate(() => { window.testPad.buttons[1].pressed = true; window.testPad.buttons[1].value = 1; });
  await page.evaluate(() => new Promise(done => requestAnimationFrame(() => {
    const read = navigator.getGamepads;
    Object.defineProperty(navigator,'getGamepads',{configurable:true,value:function () {
      Object.defineProperty(navigator,'getGamepads',{configurable:true,value:read});
      window.testPad.axes[2] = 1;
      document.dispatchEvent(new KeyboardEvent('keydown',{code:'ArrowDown',keyCode:40,bubbles:true}));
      requestAnimationFrame(() => { window.testPad.axes[2] = -1; requestAnimationFrame(done); });
      return read.call(navigator);
    }});
  })));
  await page.waitForTimeout(180);
  await page.locator('#save').click();
  await page.evaluate(() => { setTimeout(() => { throw new Error('Diagnostics fixture'); },0); });
  await expect(page.locator('#diagnostic-error')).toContainText('Diagnostics fixture');
  const file = new URL('../test-results/tv-diagnostics/device-report.json',import.meta.url);
  await expect.poll(async () => {
    try {
      const report = JSON.parse(await readFile(file,'utf8'));
      return report.fps > 0 && report.websocket.roundTripMs >= 0 && report.pads[0].buttonCount === 18
        && report.keys.some(e => e.code === 'ArrowDown' && e.ms >= 0)
        && report.features.moduleScript && report.features.dynamicImport && report.features.flexGap
        && typeof report.features.performanceMemory === 'boolean'
        && report.errors.some(error => error.message.includes('Diagnostics fixture'))
        && report.controls[0].axisSamples[2].first === 0 && report.controls[0].axisSamples[2].resting === -1
        && report.padChanges.some(([, , kind,i,v,key]) => kind === 'axis' && i === 2 && v === 1 && key?.code === 'ArrowDown')
        && report.padChanges.some(([, , kind, i, v]) => kind === 'button' && i === 1 && v === 1);
    } catch { return false; }
  }, {timeout:15000}).toBe(true);
  await expect(page.locator('#status')).toHaveText('Report saved on host.');
});

async function fallbackSession(page, assets = mockAssets) {
  await page.addInitScript(fakeController);
  for (const [name,body] of Object.entries(assets)) {
    await page.route('**/assets/760/' + name, r => r.fulfill({contentType:'application/octet-stream',body}));
  }
  await page.goto('/jamera.html?tv=1&autologin=0&telemetry=0&metrics=1&proxy=ws://127.0.0.1:18090');
  await expect.poll(() => page.evaluate(() => window.padPolls)).toBeGreaterThan(0);
  await tap(page,9);
  await page.getByLabel('Account number',{exact:true}).fill('1');
  await page.getByLabel('Password',{exact:true}).fill('1');
  await page.getByRole('button',{name:'Log in'}).click();
  await page.getByRole('button',{name:/Trinity/}).click();
  await expect(page.locator('.hud')).toBeVisible();
}

test.describe('on a DPR 3 screen like webOS 6', () => {
  test.use({ deviceScaleFactor: 3 });
  test('TV mode renders the world at CSS-pixel resolution', async ({page}) => {
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await fallbackSession(page);
    const canvas = page.locator('body > canvas');
    await expect(canvas).toBeVisible();
    const size = await canvas.evaluate(el => [el.width, el.height, innerWidth, innerHeight]);
    expect(size.slice(0,2)).toEqual(size.slice(2));
    expect(errors).toEqual([]);
  });
});

test('Options closes the game menu from a nested surface', async ({page}) => {
  await fallbackSession(page);
  await tap(page,9);
  await expect(page.locator('.game-menu-pane.open')).toBeVisible();
  await select(page,'.game-menu-pane.open','Settings');
  await expect(page.locator('.settings-pane')).toBeVisible();
  await tap(page,9);
  await expect(page.locator('.settings-pane')).toBeHidden();
  await expect(page.locator('.game-menu-pane.open')).toHaveCount(0);
  // The spell picker steps back to its slot grid first; Options must still close everything.
  await tap(page,9);
  await select(page,'.game-menu-pane.open','Hotkeys');
  await select(page,'[data-pad-dialog]','Base ✕: exura');
  await expect(page.getByRole('heading',{name:'Hotkey for ✕'})).toBeVisible();
  await tap(page,9);
  await expect(page.locator('[data-pad-dialog]')).toHaveCount(0);
  await expect(page.locator('.game-menu-pane.open')).toHaveCount(0);
});

test('attached pad leaves keyboard walk and remote activation available', async ({page}) => {
  // The music player also reads the pad, on an interval. Mark those reads, so the
  // key-first delivery below lands in the controller's own animation-frame poll.
  await page.addInitScript(() => {
    const every = window.setInterval;
    window.setInterval = (run, ms) => every(() => {
      window.inInterval = true;
      try { run(); } finally { window.inInterval = false; }
    }, ms);
  });
  await fallbackSession(page);
  await page.keyboard.down('ArrowRight');
  try { await expect.poll(() => page.evaluate(() => window.mockReplies.east)).toBeGreaterThan(0); }
  finally { await page.keyboard.up('ArrowRight'); }
  await openMenu(page);
  await expect(page.locator('.game-menu-pane.open')).toBeVisible();
  await page.waitForTimeout(200); // The following input is a separate press.
  await page.evaluate(() => {
    const button = document.querySelector('.game-menu-pane.open button');
    button.focus();
    window.activations = 0;
    return new Promise(resolve => {
      button.addEventListener('click', e => {
        e.stopImmediatePropagation();
        if (++window.activations !== 1) return;
        // The remote's copy of this press follows in the same frame. Waiting for
        // another frame can exceed the duplicate window on slow software WebGL.
        queueMicrotask(() => {
          const enter = new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true});
          if (button.dispatchEvent(enter)) button.click();
          resolve();
        });
      }, true);
      requestAnimationFrame(() => requestAnimationFrame(() => { window.testPad.buttons[0].pressed = true; }));
    });
  });
  expect(await page.evaluate(() => window.activations)).toBe(1);
  await page.evaluate(() => { window.testPad.buttons[0].pressed = false; });
  await page.waitForTimeout(150);
  // A slow page may not have polled during that wait; the release must be seen.
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await page.evaluate(() => {
    const button = document.activeElement;
    // Deliver key-first immediately before a poll, even on slow software WebGL frames.
    const read = navigator.getGamepads;
    return new Promise(resolve => {
      Object.defineProperty(navigator,'getGamepads',{configurable:true,value:function () {
        if (window.inInterval) return read.call(navigator);
        Object.defineProperty(navigator,'getGamepads',{configurable:true,value:read});
        if (button.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}))) button.click();
        window.testPad.buttons[0].pressed = true;
        // Resolve after the poll that received the press has acted on it.
        requestAnimationFrame(() => requestAnimationFrame(resolve));
        return read.call(navigator);
      }});
    });
  });
  expect(await page.evaluate(() => window.activations)).toBe(2);
});

test('launch reset and green remote key recover an unusable profile', async ({page}) => {
  await page.addInitScript(fakeController);
  await page.addInitScript(() => {
    localStorage.setItem('jamera.pad.old','old');
    localStorage.setItem('keep','yes');
  });
  await page.goto('/jamera.html?tv=1&autologin=0&reset-pad=1');
  await expect.poll(() => new URL(page.url()).searchParams.has('reset-pad')).toBe(false);
  expect(await page.evaluate(() => [localStorage.getItem('jamera.pad.old'),localStorage.getItem('keep')])).toEqual([null,'yes']);
  await tap(page,9);
  const green = () => page.evaluate(() => window.dispatchEvent(new KeyboardEvent('keydown',{keyCode:404,bubbles:true})));
  await green();
  await expect(page.getByRole('button',{name:'Recalibrate'})).toBeFocused();
  await page.keyboard.press('ArrowDown'); await page.keyboard.press('Enter');
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('jamera.pad.' + window.testPad.id)))).toBe('standard');
  await green(); await page.keyboard.press('ArrowDown'); await page.keyboard.press('ArrowDown'); await page.keyboard.press('Enter');
  expect(await page.evaluate(() => localStorage.getItem('jamera.pad.' + window.testPad.id))).toBeNull();
  await green(); await page.getByText('Continue without controller',{exact:true}).click();
  await expect(page.getByRole('dialog',{name:'Controller recovery'})).toHaveCount(0);
});

test('sleeping controller and closed game can both be dismissed with no pad', async ({page}) => {
  await fallbackSession(page);
  const disconnected = page.getByRole('dialog',{name:/Controller disconnected/});
  async function unplug() {
    await page.evaluate(() => { window.testPad.connected = false; });
    await expect(disconnected).toBeVisible();
  }
  async function reconnect() {
    await page.evaluate(() => { window.testPad.connected = true; });
    await tap(page,8);
    await expect(disconnected).toHaveCount(0);
  }
  await unplug();
  await page.keyboard.press('Enter');
  await expect(disconnected).toHaveCount(0);
  await reconnect(); await page.waitForTimeout(150);
  await unplug(); await reconnect();
  await page.waitForTimeout(150); await unplug();
  await page.getByRole('button',{name:'Continue without controller'}).click();
  await expect(disconnected).toHaveCount(0);
  await page.evaluate(() => window.dropMockSession(true));
  const network = page.getByRole('group',{name:'Connection lost'});
  await expect(network).toBeVisible();
  // Back is ignored while a press may still be meant for the game.
  await page.waitForTimeout(1600);
  await page.evaluate(() => window.dispatchEvent(new KeyboardEvent('keydown',{keyCode:461,bubbles:true})));
  await expect(network).toBeHidden();
  await expect(page.getByRole('button',{name:'Log in'})).toBeFocused();
});

test('pre-world errors and rejections show their message locally and forward only labels', async ({page}) => {
  const records = [];
  await page.route('**/tv/log', async route => {
    records.push(route.request().postData());
    await route.fulfill({status:200,headers:{'Access-Control-Allow-Origin':'*'}});
  });
  await page.goto('/jamera.html?tv=1&tvlogs=1&autologin=0&proxy=ws://127.0.0.1:18090');
  await page.evaluate(() => {
    const error = new TypeError('Startup fixture MARKER_7f3a');
    error.stack = 'at secretFunction (fake-file.js:1:1) ' + 'x'.repeat(5000);
    error.fieldValue = 'omit-this-field';
    window.dispatchEvent(new ErrorEvent('error',{error,message:error.message,filename:'https://x/fake-file.js',lineno:42,colno:8}));
  });
  await expect(page.locator('.tv-render-error')).toContainText('Startup fixture MARKER_7f3a');
  await expect.poll(() => records.some(r => r.includes('"startup-error"') && r.includes('"errorName":"TypeError"') && r.includes('"line":42'))).toBe(true);
  await page.evaluate(() => void Promise.reject(new Error('Rejected fixture MARKER_7f3a')));
  await expect(page.locator('.tv-render-error')).toContainText('Rejected fixture MARKER_7f3a');
  await expect.poll(() => records.some(r => r.includes('"unhandled-rejection"'))).toBe(true);
  const sent = records.join('\n');
  for (const leak of ['MARKER_7f3a','fake-file','secretFunction','omit-this-field','Startup fixture']) expect(sent).not.toContain(leak);
});

test('Battle stays open during controller and keyboard walking', async ({page}) => {
  await fallbackSession(page);
  await openMenu(page);
  await page.getByRole('button',{name:'Battle',exact:true}).click();
  const battle = page.locator('.battle-list');
  await expect(battle).toBeVisible();
  await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
  await page.evaluate(() => { window.testPad.buttons[15].pressed = true; });
  await expect.poll(() => page.evaluate(() => window.mockReplies.east)).toBeGreaterThan(0);
  await page.evaluate(() => { window.testPad.buttons[15].pressed = false; });
  await page.waitForTimeout(450);
  const before = await page.evaluate(() => window.mockReplies.east);
  await page.keyboard.down('ArrowRight');
  try { await expect.poll(() => page.evaluate(() => window.mockReplies.east)).toBeGreaterThan(before); }
  finally { await page.keyboard.up('ArrowRight'); }
  await expect(battle).toBeVisible();
  await openMenu(page);
  await page.getByRole('button',{name:'Battle',exact:true}).click();
  await expect(battle).toBeHidden();
});

test('pad navigation keeps editable fields unfocused and pointer entry stays native', async ({page}) => {
  await page.setViewportSize({width:1280,height:720});
  await page.addInitScript(fakeController);
  await page.goto('/jamera.html?tv=1&autologin=0');
  await expect.poll(() => page.evaluate(() => window.padPolls)).toBeGreaterThan(2);
  await page.evaluate(() => {
    window.editableFocusCount = 0;
    document.addEventListener('focusin', e => {
      if (e.target.matches('input,textarea,[contenteditable=true]')) window.editableFocusCount++;
    });
  });
  await tap(page,9);
  await expect(page.getByRole('button',{name:'Edit Account number'})).toBeFocused();
  await tap(page,0);
  await expect(page.getByRole('dialog',{name:'Account number'})).toBeVisible();
  await tap(page,1);
  await tap(page,13);
  await expect(page.getByRole('button',{name:'Edit Password'})).toBeFocused();
  await tap(page,0);
  await expect(page.getByRole('dialog',{name:'Password'})).toBeVisible();
  await tap(page,1);
  expect(await page.evaluate(() => window.editableFocusCount)).toBe(0);
  // On returning from the grid the logical focus is Password.
  await tap(page,12);
  await expect(page.getByRole('button',{name:'Edit Account number'})).toBeFocused();
  await page.keyboard.type('4');
  const account = page.getByLabel('Account number',{exact:true});
  await expect(account).toHaveValue('4');
  await tap(page,13);
  const password = page.getByLabel('Password',{exact:true});
  await expect(page.getByRole('button',{name:'Edit Password'})).toBeFocused();
  await password.click();
  await expect(password).toBeFocused();
  await expect(page.locator('.pad-field-ring')).toHaveCount(0);
  await account.fill('');
  await account.click();
  await expect(account).toBeFocused();
  await page.keyboard.type('123');
  await expect(account).toHaveValue('123');
});

// Alone, after the parallel tests: beside other browsers a frame can take longer than a tap may (0.2 s).
test('a tap on L2 and L1 steps through the targets, and the Battle pane shows it @controller-walkthrough', async ({page}) => {
  await page.setViewportSize({width:1280,height:720});
  await fallbackSession(page);
  await openMenu(page);
  await page.getByRole('button',{name:'Battle',exact:true}).click();
  const battle = page.locator('.battle-list');
  await expect(battle).toBeVisible();
  await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
  // A press longer than 0.2 s is no tap, and on a busy machine one frame can take that long.
  await expect(async () => {
    await tap(page,6);
    await expect(battle.locator('.entry.targeted')).toHaveCount(1,{timeout:1000});
  }).toPass({timeout:15_000});
  await expect(battle.locator('.battle-title .gp-key')).toHaveText(['L1','L2']);
  if (process.env.SHOT) await page.screenshot({path:process.env.SHOT});
});

test('TV battle list clears the minimap and combat modes are available in Settings', async ({page}, info) => {
  test.setTimeout(90000);
  await fallbackSession(page);
  await openMenu(page);
  await page.getByRole('button',{name:'Battle',exact:true}).click();
  for (const [width,height] of [[1280,720],[1920,1080]]) {
    await page.setViewportSize({width,height});
    await expect.poll(() => page.evaluate(() => document.documentElement.style.getPropertyValue('--game-inset-top')))
      .toBe(Math.round(height*.05) + 'px');
    const battle = await page.locator('.battle-list').boundingBox();
    const minimap = await page.locator('.minimap').boundingBox();
    // Beside the minimap, because this session shows the frame rate under it, and above the hotkeys.
    expect(battle.x + battle.width).toBeLessThan(minimap.x);
    const hotkeys = await page.locator('.controller-hud').boundingBox();
    expect(battle.y + battle.height).toBeLessThanOrEqual(hotkeys.y);
    expect(await page.locator('.controller-hud').evaluate(el => parseFloat(getComputedStyle(el).fontSize))).toBeGreaterThanOrEqual(21);
    await expect(page.locator('.controller-hud ul.on li')).toHaveText([
      '✕ exura','○ exura vita','□ utevo lux','△ exana pox','R1 utamo vita','R2 utani hur',
    ]);
    await page.screenshot({path:info.outputPath('battle-' + width + '.png')});
  }
  await page.setViewportSize({width:1280,height:720});
  await expect(page.locator('.combat-modes')).toBeHidden();
  await openMenu(page);
  await page.getByRole('button',{name:'Settings',exact:true}).click();
  // Settings opens on the first setting of Combat.
  const stance = page.getByRole('group',{name:'Fighting style'});
  await expect(stance.getByRole('button',{name:'Balanced'})).toBeFocused();
  await tapStick(page,15);
  await expect(stance.getByRole('button',{name:'Defensive'})).toHaveAttribute('aria-pressed','true');
  await tapStick(page,13);
  await expect(page.getByRole('switch',{name:'Chase opponent'})).toBeFocused();
  await tapStick(page,0);
  for (const name of ['Stop chasing when you walk','Attack the next monster','Secure mode']) {
    await tapStick(page,13);
    await expect(page.getByRole('switch',{name})).toBeFocused();
  }
  await tapStick(page,0);
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('jamera.combatModes')));
  expect(saved.fightMode).toBe(3); expect(saved.chase).toBe(true); expect(saved.secure).toBe(false);
  await expect(page.getByRole('switch',{name:'Secure mode'})).toBeVisible();
});

test('remote can leave login fields while enumerated pads are idle', async ({page}) => {
  await page.addInitScript(fakeController);
  await page.goto('/jamera.html?tv=1&autologin=0');
  await expect.poll(() => page.evaluate(() => window.padPolls)).toBeGreaterThan(0);
  // Selected from the start: one press on the remote opens the keyboard.
  await expect(page.getByRole('button',{name:'Edit Account number'})).toBeFocused();
  await page.keyboard.press('ArrowDown');
  const password = page.getByLabel('Password',{exact:true});
  await expect(password).toBeFocused();
  await password.fill('sample');
  await page.keyboard.press('ArrowLeft');
  expect(await password.evaluate(el => el.selectionStart)).toBe(5);
  await page.keyboard.press('ArrowDown');
  await expect(password).not.toBeFocused();
});

test('holding an opted-in slot recasts through the shared cooldown', async ({page}) => {
  await page.addInitScript(() => {
    const repeat = Array(24).fill(false); repeat[0] = true;
    localStorage.setItem('jamera.controllerRepeat',JSON.stringify(repeat));
  });
  await fallbackSession(page);
  await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
  await page.evaluate(() => { window.mockExuraTimes = []; });
  const echoes = () => page.evaluate(() => window.mockReplies.messages.filter(m => m.endsWith('exura')).length);
  await press(page,0);
  try {
    await expect.poll(echoes).toBeGreaterThan(0);
    await expect.poll(echoes).toBeGreaterThan(1);
  } finally { await press(page,0,false); }
  const sent = await page.evaluate(() => window.mockExuraTimes);
  expect(sent.length).toBeGreaterThanOrEqual(2);
  // Check the interval at WebSocket dispatch, including slow packet construction.
  for (let i = 1; i < sent.length; i++) expect(sent[i]-sent[i-1]).toBeGreaterThanOrEqual(999);
  const afterRelease = await echoes();
  await page.waitForTimeout(1200);
  expect(await echoes()).toBe(afterRelease);
});

if (production) for (const [width,height] of sizes) {
  test('TV layout and focus at ' + width, async ({page}, info) => {
    // CI SwiftShader took three minutes to render thirty full-size 1080p PNGs.
    test.setTimeout(300_000);
    await checkLayout(page,info,width,height);
  });
  test('TV panels fit at every text size at ' + width, async ({page}, info) => {
    test.setTimeout(300_000);
    await checkPanels(page,info,width,height);
  });
}
test('controller NPC phrases use server speech and custom phrases survive reopening', async ({page}) => {
  await fallbackSession(page);
  const root = page.locator('.phrase-bar'), phrases = () => openPhrases(page);
  await phrases();
  await select(page,'[data-pad-dialog]','hi');
  await expect.poll(() => page.evaluate(() => window.mockReplies.messages.some(s => s.endsWith('hi')))).toBe(true);
  await phrases();
  await root.getByRole('textbox').fill('mission');
  await root.getByRole('button',{name:'Save'}).click();
  await page.keyboard.press('Escape');
  await phrases();
  await expect(root.getByRole('button',{name:'mission',exact:true})).toBeVisible();
  // △ takes the selected phrase away, as the line of hints says.
  for (let i = 0; i < 8 && !/Remove/.test(await root.locator('.gp-hints').textContent()); i++) await tapStick(page,15);
  await tap(page,3);
  await expect(root.getByRole('button',{name:'mission',exact:true})).toHaveCount(0);
  await expect(root.getByRole('textbox')).toHaveValue('mission');
  await tap(page,1);
  await expect(root).toHaveCount(0);
  await tap(page,8);
  await expect(page.locator('.full-chat')).toBeVisible();
});

walkthrough('tester shows normalised controls and identifies the installed TV build', {tag:'@controller-walkthrough'}, async ({page,checkpoint}) => {
  checkpoint('Login and world HUD');
  await fallbackSession(page);
  checkpoint('Navigate to the controller input tester');
  await openMenu(page);
  const menu = page.locator('.game-menu-pane');
  await expect(menu.getByRole('button',{name:'Test buttons'})).toHaveCount(0);
  await expect(menu.getByRole('button',{name:'Calibrate controller'})).toHaveCount(0);
  await expect(menu.getByRole('button',{name:'Hotkeys'})).toBeVisible();
  await expect(menu.getByRole('button',{name:'Close containers'})).toBeVisible();
  await select(page,'.game-menu-pane','Settings');
  await tap(page,5); await tap(page,5); // R1 twice: Combat → Display → Controller.
  const testButtons = page.getByRole('button',{name:'Test buttons'});
  while (!await testButtons.evaluate(el => el === document.activeElement)) {
    await tap(page,13);
    if (await page.getByRole('button',{name:'Forget this controller'}).evaluate(el => el === document.activeElement)) throw Error('Controller tester row was passed');
  }
  await tap(page,0);
  const panel = page.getByRole('dialog',{name:'Test buttons'});
  checkpoint('Check R1, dismiss the tester and reopen it');
  await expect(panel).toBeFocused(); // Nothing to select here, and keys must not reach Settings behind it.
  await press(page,5);
  await expect(panel.locator('.down')).toHaveText('R1');
  await press(page,5,false);
  await expect(panel.locator('.down')).toHaveCount(0);
  await tap(page,9);
  await expect(panel).toBeVisible();
  // Options and ○ landing in the same frame close the tester.
  await page.evaluate(() => new Promise(done => {
    for (const i of [1,9]) { window.testPad.buttons[i].pressed = true; window.testPad.buttons[i].value = 1; }
    requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(done)));
  }));
  await expect(panel).toHaveCount(0);
  await press(page,1,false); await press(page,9,false);
  await expect(testButtons).toBeFocused();
  await testButtons.click();
  await expect(panel).toBeVisible();
  checkpoint('Dismiss the tester and navigate to calibration');
  await page.keyboard.press('Escape');
  await expect(panel).toHaveCount(0);
  await tap(page,13); // To what helps when something is wrong.
  await expect(page.getByRole('button',{name:'Calibrate controller'})).toBeFocused();
  await tap(page,0);
  await expect(page.getByRole('dialog',{name:'Calibrate controller'})).toBeVisible();
  const wizard = page.getByRole('dialog',{name:'Calibrate controller'});
  const controls = [0,1,12,13,14,15,9];
  checkpoint('Calibrate the controller profile and return focus');
  for (const [index, button] of controls.entries()) {
    await expect(wizard.locator('p').first()).toContainText((index+1) + ' of ');
    await expect(wizard.locator('p').first()).toContainText('Press or fully move');
    await tap(page,button);
  }
  await expect(wizard.getByRole('button',{name:'Finish'})).toBeEnabled();
  await tap(page,0);
  await expect(wizard).toHaveCount(0);
  await expect(page.getByRole('button',{name:'Calibrate controller'})).toBeFocused();
});

if (process.env.TV_STRESS === '1') for (const rate of [4,6]) {
  test('stress scene at CPU rate ' + rate, async ({page},info) => {
    test.setTimeout(120000);
    await page.setViewportSize({width:1280,height:720});
    await fallbackSession(page,stressAssets);
    const session = await page.context().newCDPSession(page);
    await session.send('Emulation.setCPUThrottlingRate',{rate});
    await expect.poll(() => page.evaluate(() => window.mockReplies.messages.some(s => s.includes('Stress tick')))).toBe(true);
    await page.waitForTimeout(2000);
    await session.send('Profiler.enable');
    await session.send('Profiler.start');
    const sample = await page.evaluate(async () => {
      const start = performance.now(), scans = window.surfaceScans;
      let frames = 0;
      await new Promise(resolve => {
        function count() {
          frames++;
          if (performance.now()-start >= 6000) resolve();
          else requestAnimationFrame(count);
        }
        requestAnimationFrame(count);
      });
      return {fps:frames*1000/(performance.now()-start),scans:window.surfaceScans-scans,
        heap:performance.memory.usedJSHeapSize,metrics:document.querySelector('.game-metrics').textContent};
    });
    const {profile} = await session.send('Profiler.stop');
    const {writeFile} = await import('node:fs/promises');
    await writeFile(info.outputPath('stress.json'), JSON.stringify({rate,sample,profile}));
    expect(sample.fps).toBeGreaterThan(0);
    expect(sample.metrics).toMatch(/repaint [0-9]+ms/);
    expect(sample.scans).toBeLessThanOrEqual(1);
  });
}

test('TV relaunch probes the host and ends a silent game session', async ({page}) => {
  await fallbackSession(page);
  await page.evaluate(() => { window.mockOffline = true; document.dispatchEvent(new CustomEvent('webOSRelaunch')); });
  await expect(page.getByText('Checking game connection…')).toBeVisible();
  // This mock sends no periodic server pings. An idle socket stays silent.
  await expect(page.getByRole('group',{name:'Connection lost'})).toBeVisible({timeout:18000});
  await page.getByRole('button',{name:'Return to login'}).click();
  await expect(page.getByRole('button',{name:'Log in'})).toBeVisible();
});

test('TV relaunch without --metrics removes the readout a --metrics launch showed (#692)', async ({page}) => {
  await fallbackSession(page);
  await expect(page.locator('.game-metrics')).toBeVisible();
  await page.evaluate(() => document.dispatchEvent(new CustomEvent('webOSRelaunch', {detail:{origin:location.origin}})));
  await expect(page.locator('.game-metrics')).toHaveCount(0);
  expect(new URL(page.url()).searchParams.has('metrics')).toBe(false);
  await page.evaluate(() => document.dispatchEvent(new CustomEvent('webOSRelaunch', {detail:{metrics:true}})));
  await expect(page.locator('.game-metrics')).toBeVisible();
});

test('rolling a calibrated hat from north to northeast walks diagonally', async ({page}) => {
  await page.setViewportSize({width:1280,height:720});
  await fallbackSession(page);
  await expect(page.locator('body > canvas')).toBeVisible();
  await verifyHatRoll(page);
});

test('a named slot uses combat targeting, appears on the HUD, and never says its binding', async ({page}) => {
  await fallbackSession(page);
  await openMenu(page);
  await page.getByRole('button',{name:'Hotkeys',exact:true}).click();
  await page.getByRole('button',{name:'Base ✕: exura',exact:true}).click();
  await page.getByRole('tab',{name:'Actions'}).click();
  await page.getByRole('button',{name:'Next target',exact:true}).click();
  await tap(page,1);
  await expect(page.locator('[data-pad-dialog]')).toHaveCount(0);
  await expect(page.locator('.controller-hud li').first()).toHaveText('✕ Next target');
  // The mapper intentionally consumes held buttons on the UI → game transition.
  // Let it observe a neutral game frame before presenting the new press.
  await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
  await tap(page,0);
  await expect.poll(() => page.evaluate(() => window.mockReplies.messages.some(m => m.endsWith('Target 1073741825')))).toBe(true);
  expect(await page.evaluate(() => window.mockReplies.messages.some(m => m.includes('action:next')))).toBe(false);
});

for (const [width, height, keyWidth, keyHeight] of [[1280,720,70,55],[1920,1080,105,83]]) {
  test('controller keyboard types mixed text and fits the TV at ' + width, async ({page}, info) => {
    test.setTimeout(120000);
    await page.setViewportSize({width,height});
    await page.addInitScript(fakeController);
    await page.goto('/jamera.html?tv=1&autologin=0');
    await expect.poll(() => page.evaluate(() => window.padPolls)).toBeGreaterThan(2);
    await tap(page,9);
    await expect(page.getByRole('button',{name:'Edit Account number'})).toBeFocused();
    await tap(page,0);
    const numbers = page.getByRole('dialog',{name:'Account number'});
    await expect(numbers.locator('.pad-key-row').first()).toHaveText('123');
    await expect(numbers.getByRole('button',{name:'Shift'})).toHaveCount(0);
    await tap(page,1);
    await tap(page,13);
    await tap(page,0);
    const keyboard = page.getByRole('dialog',{name:'Password'});
    const key = name => keyboard.getByRole('button',{name,exact:true});
    const choose = name => select(page,'.pad-keyboard',name);
    const geometry = async () => {
      const result = await keyboard.evaluate(el => {
        const panel = el.getBoundingClientRect();
        const keys = Array.from(el.querySelectorAll('button'), b => b.getBoundingClientRect());
        const cut = Array.from(el.querySelectorAll('button')).filter(b => {
          const words = document.createRange();
          words.selectNodeContents(b);
          return words.getBoundingClientRect().width > b.clientWidth;
        }).map(b => b.textContent);
        return {cut,width:Math.min(...keys.map(k => k.width)),height:Math.min(...keys.map(k => k.height)),
          fits:el.scrollHeight <= el.clientHeight + 1 && el.scrollWidth <= el.clientWidth + 1
            && keys.every(k => k.left >= panel.left && k.right <= panel.right && k.top >= panel.top && k.bottom <= panel.bottom)};
      });
      // 14 keys side by side, like a real keyboard (#902), and higher than the keys were before.
      expect(result.width).toBeGreaterThanOrEqual(keyWidth);
      expect(result.height).toBeGreaterThanOrEqual(keyHeight);
      expect(result.fits).toBe(true);
      expect(result.cut).toEqual([]);
    };
    await geometry();
    await page.screenshot({path:info.outputPath('password-'+width+'.png')});
    await page.evaluate(() => document.documentElement.dataset.tvTextSize = '3');
    await geometry();
    await page.screenshot({path:info.outputPath('password-large-'+width+'.png')});
    await page.evaluate(() => document.documentElement.dataset.tvTextSize = '2');
    await expect(key('1')).toBeFocused();
    await tap(page,14);
    await expect(key('1')).toBeFocused();
    await tap(page,13);
    await expect(key('q')).toBeFocused();
    await tap(page,13);
    await expect(key('a')).toBeFocused();
    await tap(page,15);
    await expect(key('s')).toBeFocused();
    await tap(page,13);
    await expect(key('x')).toBeFocused();
    await tap(page,12); // The same way back.
    await expect(key('s')).toBeFocused();
    await tap(page,14);

    await tap(page,0);
    await choose('Shift');
    await choose('B');
    await choose('Shift');
    await choose('7');
    // Held, the characters change under the selection and come back.
    await press(page,6);
    await expect(keyboard.locator('button:focus')).toHaveText('&');
    await press(page,6,false);
    await expect(key('7')).toBeFocused();
    await choose('Symbols');
    await expect(key('Symbols')).toHaveAttribute('aria-pressed','true');
    await geometry();
    await choose('@');
    await tap(page,5);
    await expect(keyboard.locator('output')).toHaveText('•••••');
    await tap(page,2);
    await expect(keyboard.locator('output')).toHaveText('••••');
    await tap(page,9);
    await expect(keyboard).toHaveCount(0);
    await expect(page.getByLabel('Password',{exact:true})).toHaveValue('aB7@');

    // Capitals and symbols only by holding L1 and L2 (#902).
    await select(page,'.jamera-login','Password');
    await press(page,2);
    await expect(keyboard.locator('output')).toHaveText('',{timeout:3000});
    await press(page,2,false);
    for (const char of 'Hi! See you @ 8') {
      const held = /[A-Z]/.test(char) ? 4 : /[!@]/.test(char) ? 6 : null;
      if (held) await press(page,held);
      if (char === ' ') await tap(page,5); else await choose(char);
      if (held) await press(page,held,false);
    }
    await tap(page,9);
    await expect(page.getByLabel('Password',{exact:true})).toHaveValue('Hi! See you @ 8');
  });
}
test('a right-stick assignment and R3 picking the target use their distinct targets', async ({page}) => {
  await fallbackSession(page);
  await openMenu(page);
  await page.getByRole('button',{name:'Hotkeys',exact:true}).click();
  await page.getByRole('button',{name:'Taps, sticks and touchpad'}).click();
  await page.getByRole('button',{name:'Right stick → Press · Face east'}).click();
  await page.getByRole('tab',{name:'Actions'}).click();
  await page.getByRole('button',{name:'Next target',exact:true}).click();
  await tap(page,1); await tap(page,1); // Taps and sticks → slots → game.
  await expect(page.locator('[data-pad-dialog]')).toHaveCount(0);
  // Release any UI-mode input and sample one neutral gameplay frame first.
  await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
  const targets = () => page.evaluate(() => window.mockReplies.messages.map(s => /Target (\d+)$/.exec(s)).filter(Boolean).map(m => Number(m[1])));
  await page.evaluate(() => { window.testPad.axes[2] = 1; });
  await expect.poll(targets).toEqual([1073741825]);
  await page.waitForTimeout(600);
  expect(await targets()).toEqual([1073741825]);
  await page.evaluate(() => { window.testPad.axes[2] = 0; });
  await openMenu(page);
  await page.getByRole('button',{name:'Settings',exact:true}).click();
  await page.getByRole('tab',{name:'Controller',exact:true}).click();
  await page.getByRole('switch',{name:'R3 picks the target'}).click();
  await tap(page,1);
  await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
  await tap(page,11);
  await expect.poll(targets).toEqual([1073741825,0,1073741826]);
  await tap(page,10);
  await expect.poll(targets).toEqual([1073741825,0,1073741826,0]);
  await page.setViewportSize({width:1280,height:720});
  // The pad picture of L1 + Create (#695) shows the sticks as now bound: R3 picks the target, and that layout's own
  // right stick (the east push was reassigned in the standard layout only).
  await openControls(page);
  const layout = page.locator('[data-pad-dialog][aria-label="Controller layout"]');
  await expect(layout.locator('[data-area="rstick"] p').first()).toHaveText('Press · Next target');
  await expect(layout.locator('[data-area="rdir"] p').nth(1)).toHaveText('→ Face east');
  await expect(layout.locator('[data-area="rdir"]')).toBeInViewport({ratio:1});
  await expect(layout).toBeFocused();
  await expect(layout.locator('.gp-hints')).toHaveText('○Close');
});
