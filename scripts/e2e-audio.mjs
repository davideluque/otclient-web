import {expect,test} from '@playwright/test';
import {mockAssets} from './mock-assets.mjs';

async function login(page,account,tv) {
  for (const [file,body] of Object.entries(mockAssets)) await page.route('**/assets/760/'+file,r => r.fulfill({body}));
  await page.goto('/jamera.html?tv='+tv+'&autologin=0&telemetry=0&proxy=ws://127.0.0.1:18090');
  await page.getByLabel('Account number').fill(account);
  await page.getByLabel('Password',{exact:true}).fill('1');
  await page.getByRole('button',{name:'Log in'}).click();
  await page.getByRole('button',{name:/Trinity/}).click();
  await page.waitForFunction(() => window.jameraWorld?.playerCreatureId);
}

test('music stays unloaded when off or muted across login',async({page}) => {
  const requests = [];
  page.on('request',req => { if (/\/(?:src\/lib\/audio|audio)\//.test(new URL(req.url()).pathname)) requests.push(req.url()); });
  await login(page,'1',0);
  await page.waitForTimeout(3300);
  expect(requests).toEqual([]);
  await page.evaluate(() => localStorage.setItem('jamera.audio.v1',JSON.stringify({music:12,effects:4,mute:true})));
  await login(page,'1',1);
  await page.waitForTimeout(3300);
  expect(requests).toEqual([]);
  await page.locator('.game-menu-btn').click();
  await page.getByRole('button',{name:'Settings',exact:true}).click();
  await page.getByRole('tab',{name:'Sound'}).click();
  await expect(page.getByRole('switch',{name:'Music',exact:true})).toHaveAttribute('aria-checked','false');
  const volume = page.getByRole('slider',{name:'Music volume'});
  await expect(volume).toHaveValue('12');
  await volume.focus();
  await page.keyboard.press('ArrowRight');
  await expect(volume).toHaveValue('13');
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('jamera.audio.v1')))).toEqual({music:13,effects:4,mute:true});
  expect(requests).toEqual([]);
});

test('walking from the mock town into the cave changes the requested streamed track',async({page}) => {
  const moods = [];
  const audioResponses = [];
  page.on('response',response => {
    const url = new URL(response.url());
    if (url.pathname.includes('/audio/')) audioResponses.push([url.pathname,response.status()]);
  });
  page.on('request',req=>{const url=new URL(req.url()); if(url.pathname.endsWith('/silence.mp3')) moods.push(url.searchParams.get('mood'));});
  await login(page,'50602',1);
  await page.keyboard.press('Shift');
  try { await expect.poll(()=>moods,{timeout:12000}).toContain('town'); }
  catch (error) {
    console.log('Mock music startup',audioResponses,await page.evaluate(() => ({
      world:window.jameraWorld && [window.jameraWorld.playerX,window.jameraWorld.playerY,window.jameraWorld.playerZ],
      visibility:document.visibilityState, startup:document.querySelector('[role=alert]')?.textContent,
    })));
    throw error;
  }
  await page.keyboard.down('ArrowRight');
  try { await page.waitForFunction(()=>window.jameraWorld.playerZ === 8); }
  finally {await page.keyboard.up('ArrowRight');}
  await expect.poll(()=>moods,{timeout:12000}).toContain('dungeon');
});
