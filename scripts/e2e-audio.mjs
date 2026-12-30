import {readFileSync} from 'node:fs';
import {expect,test} from '@playwright/test';
import {mockAssets} from './mock-assets.mjs';

async function login(page,account,tv) {
  for (const [file,body] of Object.entries(mockAssets)) await page.route('**/assets/760/'+file,r => r.fulfill({body}));
  await page.goto('/play.html?tv='+tv+'&autologin=0&telemetry=0&proxy=ws://127.0.0.1:18090');
  await page.getByLabel('Account number',{exact:true}).fill(account);
  await page.getByLabel('Password',{exact:true}).fill('1');
  await page.getByRole('button',{name:'Log in'}).click();
  await page.getByRole('button',{name:/Trinity/}).click();
  await page.waitForFunction(() => window.jameraWorld?.playerCreatureId);
}

// Measured in the page's own timers, which also drive the music debounce. A busy
// or starved renderer then delays both alike instead of shortening this window.
const pageDelay = (page,ms) => page.evaluate(delay => new Promise(done => setTimeout(done,delay)),ms);

/**
 * Keeps one timeline of playback attempts, browser rejections, audio traffic,
 * world teardown and document navigation, so a failure says whether the page
 * reloaded, the browser refused playback or the stream was never requested.
 */
async function traceMusic(page) {
  const since = Date.now();
  const timeline = [];
  const record = (event,details = {}) => timeline.push({ms:Date.now()-since,event,...details});
  await page.exposeFunction('recordMusicEvent',record);
  await page.addInitScript(() => {
    const report = (event,details = {}) => {
      const world = window.jameraWorld;
      void window.recordMusicEvent(event,{...details,
        position:world ? [world.playerX,world.playerY,world.playerZ] : null,
        activated:navigator.userActivation?.hasBeenActive,visibility:document.visibilityState,
      }).catch(() => {});
    };
    report('document',{navigation:performance.getEntriesByType('navigation')[0]?.type});
    window.addEventListener('tv-world-left',() => report('world left'));
    const play = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function () {
      const result = play.call(this);
      const source = this.src.startsWith('data:') ? 'primer' : new URL(this.src).pathname;
      report('play',{source});
      result.catch(error => report('play rejected',{source,reason:error.name}));
      return result;
    };
  });
  page.on('response',response => {
    const url = new URL(response.url());
    if (url.pathname.includes('/audio/')) record('response',{path:url.pathname+url.search,status:response.status()});
  });
  page.on('requestfailed',request => record('request failed',{url:request.url(),reason:request.failure()?.errorText}));
  page.on('console',message => { if (/\[vite\]/.test(message.text())) record('vite',{text:message.text()}); });
  page.on('websocket',socket => { if (new URL(socket.url()).pathname === '/game') socket.on('close',() => record('game socket closed')); });
  return timeline;
}

// The walk checks the shipped manifest, so a renamed or missing track fails here.
const manifest = JSON.parse(readFileSync(new URL('../public/audio/music.json',import.meta.url),'utf8'));
const streamFor = mood => request => {
  const file = new URL(request.url()).pathname.split('/audio/')[1];
  return manifest.tracks[mood].some(track => track.file === file);
};

test('music stays unloaded while it is off, and its volume switches it on',async({page}) => {
  const requests = [];
  page.on('request',req => { if (/\/(?:src\/lib\/audio|audio)\//.test(new URL(req.url()).pathname)) requests.push(req.url()); });
  await page.addInitScript(() => { if (!localStorage.getItem('otclient.audio')) localStorage.setItem('otclient.audio',JSON.stringify({music:12,effects:0,mute:true})); });
  await login(page,'1',0);
  await pageDelay(page,3300);
  expect(requests).toEqual([]);
  await page.evaluate(() => localStorage.setItem('otclient.audio',JSON.stringify({music:12,effects:4,mute:true})));
  await login(page,'1',1);
  await pageDelay(page,3300);
  expect(requests).toEqual([]);
  await page.locator('.game-menu-btn').click();
  await page.getByRole('button',{name:'Settings',exact:true}).click();
  await page.getByRole('tab',{name:'Sound'}).click();
  await expect(page.getByRole('switch',{name:'Play music',exact:true})).toHaveAttribute('aria-checked','false');
  const volume = page.getByRole('slider',{name:'Music volume'});
  await expect(volume).toHaveValue('12');
  await volume.focus();
  await page.keyboard.press('ArrowRight');
  await expect(volume).toHaveValue('13');
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('otclient.audio')))).toEqual({music:13,effects:4,mute:false});
  await expect(page.getByRole('switch',{name:'Play music',exact:true})).toHaveAttribute('aria-checked','true');
  await expect.poll(() => requests.length).toBeGreaterThan(0);
});

// #892: a TV plays the element past WebAudio, so its own volume has to change.
test('the music volume in Settings is the volume of the audio element',async({page},info) => {
  await page.addInitScript(() => {
    window.sources = 0;
    const create = AudioContext.prototype.createMediaElementSource;
    AudioContext.prototype.createMediaElementSource = function (el) { window.sources++; return create.call(this,el); };
    const play = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function () { if (!this.src.startsWith('data:')) window.music = this; return play.call(this); };
  });
  await login(page,'1',1);
  await page.keyboard.press('Shift');
  await expect.poll(() => page.evaluate(() => window.music?.volume),{timeout:60_000}).toBeCloseTo(.12);
  await page.evaluate(() => document.querySelector('.game-menu-btn').click());
  await page.getByRole('button',{name:'Settings',exact:true}).click();
  await page.getByRole('tab',{name:'Sound'}).click();
  await expect(page.getByRole('slider')).toHaveCount(1); // No effects volume while nothing uses it.
  for (const value of ['100','50','10']) {
    await page.getByRole('slider',{name:'Music volume'}).fill(value);
    await expect.poll(() => page.evaluate(() => window.music.volume)).toBeCloseTo((value/100) ** 1.661) /* 50% sounds like half (#964) */;
  }
  expect(await page.evaluate(() => window.sources)).toBe(0);
  // #906: what plays is told whatever is selected.
  const playing = page.locator('.settings-fact').filter({hasText:'Now playing'});
  for (const [width,height] of [[1280,720],[1920,1080],[390,844]]) {
    await page.setViewportSize({width,height});
    await page.getByRole('switch',{name:'Play music',exact:true}).focus();
    await expect(playing).toHaveText(/^Now playing: .+ by /);
    await page.screenshot({path:info.outputPath('sound-' + width + '.png')});
  }
  // On this narrow page the middle of the switch can already be "On".
  await page.getByRole('switch',{name:'Play music',exact:true}).getByText('Off',{exact:true}).click();
  await expect(playing).toHaveText('No music');
});

test('a browser that waits for a click says so on the login page, and one click starts the music',async({page}) => {
  // The browser of the tests plays without a click. Safari does not, and Chromium only on some computers.
  await page.addInitScript(() => {
    // Not navigator.userActivation: each look of the test at the page counts as a gesture there.
    let pressed = false;
    for (const event of ['pointerup','keydown']) window.addEventListener(event,e => { pressed ||= e.isTrusted; },true);
    const play = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function() {
      if (!this.src.startsWith('data:')) window.music = this;
      return pressed ? play.call(this) : Promise.reject(new DOMException('Needs a click','NotAllowedError'));
    };
  });
  await page.goto('/play.html?autologin=0&telemetry=0');
  const line = page.locator('.login-music'), login = page.getByRole('button',{name:'Log in'});
  const before = await login.boundingBox();
  await expect(line).toHaveText('Click once or press a key to start the music.',{timeout:20_000});
  await expect(line).toHaveCSS('opacity','1');
  await expect(page.locator('.gp-popup')).toHaveCount(0);
  const [button,words] = [await login.boundingBox(),await line.boundingBox()];
  expect(button).toEqual(before); // Nothing moves when it comes.
  expect(words.y).toBeGreaterThanOrEqual(button.y + button.height);
  expect(Math.abs(words.x + words.width / 2 - button.x - button.width / 2)).toBeLessThan(1);
  await page.mouse.click(5,5);
  await expect(line).toHaveCSS('opacity','0');
  await expect.poll(() => page.evaluate(() => !window.music.paused)).toBe(true);
});

test('walking from the mock town into the cave changes the requested streamed track',async({page}) => {
  const timeline = await traceMusic(page);
  // Each wait below ends on the page event it names; the test timeout bounds them.
  // The world loads, the zone file arrives and the debounce runs on one renderer
  // thread, which a loaded host can stall for many seconds without any fault.
  const zones = page.waitForResponse(response => response.url().endsWith('/audio/mock-zones.json'),{timeout:0});
  const town = page.waitForRequest(streamFor('town'),{timeout:0});
  const dungeon = page.waitForRequest(streamFor('dungeon'),{timeout:0});
  for (const pending of [zones,town,dungeon]) pending.catch(() => {});
  try {
    await login(page,'50602',1);
    // A new document would replace the world and restart the music from scratch.
    const reloaded = new Promise((_,reject) => page.on('domcontentloaded',() => {
      reject(Error('A new game document loaded during the music walk'));
    }));
    reloaded.catch(() => {});
    const unlessReloaded = pending => Promise.race([pending,reloaded]);
    await page.keyboard.press('Shift');
    expect((await unlessReloaded(zones)).status()).toBe(200);
    await unlessReloaded(town);
    await page.keyboard.down('ArrowRight');
    try { await unlessReloaded(page.waitForFunction(() => window.jameraWorld?.playerZ === 8,null,{timeout:0})); }
    finally { await page.keyboard.up('ArrowRight'); }
    await unlessReloaded(dungeon);
  } catch (error) {
    console.log('Mock music timeline',JSON.stringify(timeline));
    throw error;
  }
});
