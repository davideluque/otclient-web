import {expect, test} from '@playwright/test';
import {automapAssets} from './mock-assets.mjs';

test('exploration returns outside the fresh map, then the player can forget it', async ({page}) => {
  for (const [file,body] of Object.entries(automapAssets)) await page.route('**/assets/760/'+file,r => r.fulfill({body}));
  const url = '/jamera.html?tv=0&autologin=0&telemetry=0&proxy=ws://127.0.0.1:18090';
  async function login() {
    await page.goto(url);
    await page.getByLabel('Account number').fill('1');
    await page.getByLabel('Password',{exact:true}).fill('1');
    await page.getByRole('button',{name:'Log in'}).click();
    await page.getByRole('button',{name:/Trinity/}).click();
    await expect(page.locator('.minimap canvas')).toBeVisible();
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
  await page.locator('.game-menu-btn').click();
  await page.getByRole('button',{name:'Settings',exact:true}).click();
  await page.getByRole('button',{name:'Forget explored map'}).click();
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
        const read = db.transaction('chunks').objectStore('chunks').getAll();
        read.onsuccess = () => { db.close(); resolve(read.result.filter(v => v instanceof Uint8Array)
          .every(v => decodeChunk(v)?.[100*256+110] !== 51)); };
      };
    });
  });
  expect(stored).toBe(true);
  await expect.poll(eastColor).toEqual([0,0,0]);
});
