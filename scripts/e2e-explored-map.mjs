import {expect, test} from '@playwright/test';
import {automapAssets} from './mock-assets.mjs';

test('exploration returns outside the fresh map, then the player can forget it', async ({page}) => {
  for (const [file,body] of Object.entries(automapAssets)) await page.route('**/assets/760/'+file,r => r.fulfill({body}));
  const url = '/jamera.html?tv=0&autologin=0&telemetry=0&proxy=ws://127.0.0.1:18090';
  async function login(address = url) {
    await page.goto(address);
    await page.getByLabel('Account number').fill('1');
    await page.getByLabel('Password',{exact:true}).fill('1');
    await page.getByRole('button',{name:'Log in'}).click();
    await page.getByRole('button',{name:/Trinity/}).click();
    await expect(page.locator('.minimap canvas')).toBeVisible();
    await page.waitForFunction(() => window.jameraWorld?.playerCreatureId && window.jameraPixi?.stage.children.length);
  }
  const eastColor = () => page.evaluate(() => {
    const world = window.jameraWorld;
    const canvas = document.querySelector('.minimap canvas');
    const center = (canvas.width-1)/2;
    return Array.from(canvas.getContext('2d').getImageData(center+110-world.playerX,center+100-world.playerY,1,1).data).slice(0,3);
  });
  await login();
  await expect.poll(eastColor).toEqual([0,0,0]);
  await page.keyboard.down('ArrowRight');
  try { await page.waitForFunction(() => window.jameraWorld.playerX >= 102); }
  finally { await page.keyboard.up('ArrowRight'); }
  await expect.poll(eastColor).toEqual([51,102,153]);
  await page.evaluate(() => window.dispatchEvent(new Event('pagehide')));
  await login();
  expect(await page.evaluate(() => !!window.jameraWorld.getTile(110,100,7))).toBe(false);
  await expect.poll(eastColor).toEqual([51,102,153]);
  await login(url.replace('127.0.0.1','localhost'));
  await expect.poll(eastColor).toEqual([0,0,0]);
  await login();
  await expect.poll(eastColor).toEqual([51,102,153]);
  await page.locator('.game-menu-btn').click();
  await page.getByRole('button',{name:'Settings',exact:true}).click();
  const display = page.getByRole('tabpanel', {name:'Display'});
  const forget = display.getByRole('button', {name:'Forget explored map'});
  await expect(forget).toBeVisible();
  await forget.click();
  await page.getByRole('button',{name:'Forget map',exact:true}).click();
  await expect.poll(eastColor).toEqual([0,0,0]);
  await login();
  await expect.poll(() => page.evaluate(() => {
    const ctx = document.querySelector('.minimap canvas').getContext('2d');
    return Array.from(ctx.getImageData(30,28,1,1).data).slice(0,3);
  })).toEqual([51,102,153]);
  const stored = await page.evaluate(async () => {
    const {decodeChunk} = await import('/src/lib/exploredMap.ts');
    return new Promise(resolve => {
      const open = indexedDB.open('jamera-explored-map');
      open.onsuccess = () => {
        const db = open.result;
        const store = db.transaction('chunks').objectStore('chunks');
        const keys = store.getAllKeys();
        const read = store.getAll();
        read.onsuccess = () => { db.close(); resolve(read.result.map((v,i) => [keys.result[i],v instanceof Uint8Array ? decodeChunk(v)?.[100*256+110] : v])); };
      };
    });
  });
  const own = stored.filter(([[world,key]]) => JSON.parse(world)[0].startsWith('127.0.0.1:') && key >= 0);
  expect(own.filter(([,color]) => color === 51)).toEqual([]);
  await expect.poll(eastColor).toEqual([0,0,0]);
});

test('refused persistent storage leaves live minimap and walking available', async ({page}) => {
  await page.addInitScript(() => Object.defineProperty(window,'indexedDB',{get() { throw new DOMException('Denied','SecurityError'); }}));
  for (const [file,body] of Object.entries(automapAssets)) await page.route('**/assets/760/'+file,r => r.fulfill({body}));
  await page.goto('/jamera.html?tv=0&autologin=0&telemetry=0&proxy=ws://127.0.0.1:18090');
  await page.getByLabel('Account number').fill('1');
  await page.getByLabel('Password',{exact:true}).fill('1');
  await page.getByRole('button',{name:'Log in'}).click();
  await page.getByRole('button',{name:/Trinity/}).click();
  await expect(page.locator('.minimap canvas')).toBeVisible();
  await page.waitForFunction(() => window.jameraWorld?.playerCreatureId && window.jameraPixi?.stage.children.length);
  await page.keyboard.down('ArrowRight');
  try { await page.waitForFunction(() => window.jameraWorld.playerX >= 102); }
  finally { await page.keyboard.up('ArrowRight'); }
  await expect.poll(() => page.evaluate(() => {
    const canvas = document.querySelector('.minimap canvas');
    const rgba = canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height).data;
    let ground = 0;
    for (let i=0; i<rgba.length; i+=4) if (rgba[i] === 51 && rgba[i+1] === 102 && rgba[i+2] === 153) ground++;
    return ground;
  })).toBeGreaterThan(100);
});
