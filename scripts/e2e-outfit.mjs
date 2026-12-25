import {expect, test} from '@playwright/test';
import {mockAssets} from './mock-assets.mjs';
import {fakeController, select, tap} from './controller-flow.mjs';

const assets = {...mockAssets, 'manifest.json': JSON.stringify({files: {dat:'Tibia.dat', spr:'Tibia.spr', otb:'items.otb'}})};
const worn = page => page.evaluate(() => {
  const w = window.jameraWorld;
  return w.getCreature(w.playerCreatureId).outfit;
});
/** Nothing in the window is cut off or outside the screen. */
const fits = page => page.evaluate(() => {
  const outer = document.querySelector('.outfit-dialog').getBoundingClientRect();
  const parts = [...document.querySelectorAll('.outfit-dialog *')].filter(el => el.getClientRects().length && !el.closest('.gp-list:not(.colours) > *'));
  return outer.left >= 0 && outer.top >= 0 && outer.right <= innerWidth && outer.bottom <= innerHeight
    && parts.every(el => { const r = el.getBoundingClientRect(); return r.left >= outer.left && r.right <= outer.right && r.top >= outer.top && r.bottom <= outer.bottom; })
    && [...document.querySelectorAll('.outfit-dialog .gp-hints, .outfit-dialog .gp-tabs, .outfit-dialog .gp-tabs button')].every(el => el.scrollWidth <= el.clientWidth + 1);
});
async function enterGame(page, pad) {
  if (pad) await page.addInitScript(fakeController);
  await page.route('**/assets/860/*', route => {
    const body = assets[new URL(route.request().url()).pathname.split('/').pop()];
    return route.fulfill(body ? {body} : {status:404});
  });
  await page.goto('/jamera.html?version=860&tv=' + (pad ? 1 : 0) + '&autologin=0&telemetry=0&proxy=ws://127.0.0.1:28090');
  if (pad) { await expect.poll(() => page.evaluate(() => window.padPolls)).toBeGreaterThan(0); await tap(page,9); }
  await page.getByLabel('Account name',{exact:true}).fill('mockaccount');
  await page.getByLabel('Password',{exact:true}).fill('secret');
  await page.getByRole('button',{name:'Log in'}).click();
  await page.getByRole('button',{name:/Trinity/}).click();
  await page.waitForFunction(() => window.jameraWorld?.tileRevision > 0);
}

for (const [width, height] of [[1280,720], [1920,1080]]) {
  test('8.60: choose outfit, addon and colours with the controller at ' + width, async ({page}, info) => {
    test.setTimeout(180_000); // Eight pictures: 35 seconds at 1920 on a quiet machine, over a minute on a busy one.
    await page.setViewportSize({width,height});
    await enterGame(page,true);
    const open = async () => { await tap(page,9); await select(page,'.game-menu-pane.open','Character'); await select(page,'.game-menu-pane.open','Outfit'); };
    const dialog = page.getByRole('dialog',{name:'Change outfit'});
    const option = dialog.getByRole('option',{selected:true});
    const tab = dialog.locator('.gp-tabs [aria-pressed=true]');
    const shot = name => page.screenshot({path:info.outputPath(name + '-' + width + '.png')});

    await open();
    await expect(option).toHaveText('Citizen');
    for (const size of ['1','3','2']) {
      await page.evaluate(value => { document.documentElement.dataset.tvTextSize = value; }, size);
      expect(await fits(page)).toBe(true);
      await shot('names-size' + size);
    }
    await tap(page,12); // Up to the Mage, who has one addon.
    await expect(option).toHaveText('Mage');
    await tap(page,5);
    await expect(tab).toHaveText('Addons');
    await tap(page,15); // Right puts it on.
    await expect(dialog.getByRole('option').nth(0)).toContainText('On');
    await expect(dialog.getByRole('option').nth(1)).toContainText('Not yours yet');
    await shot('addons');
    await tap(page,5); // R1: Head, on colour 79 of 133.
    await expect(tab).toHaveText('Head');
    await tap(page,15); await tap(page,13);
    await expect(option).toHaveAttribute('aria-label','Colour 99');
    for (const size of ['1','3','2']) {
      await page.evaluate(value => { document.documentElement.dataset.tvTextSize = value; }, size);
      expect(await fits(page)).toBe(true);
      await shot('colours-size' + size);
    }
    await tap(page,0); // ✕ wears it, from any part.
    await expect(dialog).toHaveCount(0);
    await expect.poll(() => worn(page)).toMatchObject({lookType:127, head:98, body:69, legs:58, feet:95, addons:1});

    // ○ leaves the look alone, also after Random.
    await open();
    await tap(page,2);
    await tap(page,1);
    await expect(dialog).toHaveCount(0);
    expect(await worn(page)).toMatchObject({lookType:127, head:98});
  });
}

test('8.60: the figure stands in the middle of its frame and stays there when it turns (#893)', async ({page}) => {
  await page.setViewportSize({width:1280,height:720});
  await enterGame(page,true);
  await tap(page,9); await select(page,'.game-menu-pane.open','Character'); await select(page,'.game-menu-pane.open','Outfit');
  const frame = () => page.evaluate(() => {
    const canvas = document.querySelector('.outfit-picture canvas'), at = canvas.getBoundingClientRect(), room = canvas.parentElement.getBoundingClientRect();
    const {data} = canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height);
    let drawn = 0;
    for (let i = 3; i < data.length; i += 4) if (data[i]) drawn++;
    return {box:[at.left,at.top,at.width,at.height].map(Math.round), drawn:drawn > 0, inside:at.width <= room.width && at.height <= room.height,
      offCentre:Math.round(Math.hypot(at.left+at.width/2-room.left-room.width/2, at.top+at.height/2-room.top-room.height/2))};
  });
  await expect.poll(async () => (await frame()).drawn).toBe(true);
  for (let outfit = 0; outfit < 2; outfit++) {
    const first = await frame();
    expect(first).toMatchObject({drawn:true, inside:true, offCentre:0});
    for (let i = 0; i < 4; i++) { await tap(page,7); expect(await frame()).toEqual(first); }
    await tap(page,12);
  }
});

for (const [width, height] of [[390,844], [844,390], [1100,700]]) {
  test('8.60: the outfit window works with a finger or mouse at ' + width, async ({page}, info) => {
    await page.setViewportSize({width,height});
    await enterGame(page,false);
    await page.locator('.game-menu-btn').click();
    await page.getByRole('button',{name:'Character',exact:true}).click();
    await page.getByRole('button',{name:'Outfit',exact:true}).click();
    const dialog = page.getByRole('dialog',{name:'Change outfit'});
    await dialog.getByRole('option',{name:'Mage'}).click();
    expect(await fits(page)).toBe(true);
    await page.screenshot({path:info.outputPath('names-' + width + '.png')});
    await dialog.getByRole('button',{name:'Addons',exact:true}).click();
    await dialog.getByRole('option',{name:/First addon/}).click();
    await dialog.getByRole('button',{name:'Legs',exact:true}).click();
    // Every cell answers up to its own edge.
    for (const [index, at] of [[0,.9],[18,.1],[114,.9],[132,.1]]) {
      const cell = page.locator('.colours > *').nth(index), box = await cell.boundingBox();
      await page.mouse.click(box.x + box.width*at, box.y + box.height*at);
      await expect(cell).toHaveAttribute('aria-selected','true');
    }
    // Slide from one colour to another.
    const from = await dialog.getByLabel('Colour 1',{exact:true}).boundingBox(), to = await dialog.getByLabel('Colour 25',{exact:true}).boundingBox();
    await page.mouse.move(from.x + from.width/2, from.y + from.height/2);
    await page.mouse.down();
    await page.mouse.move(to.x + to.width/2, to.y + to.height/2, {steps:4});
    await page.mouse.up();
    await expect(dialog.getByRole('option',{selected:true})).toHaveAttribute('aria-label','Colour 25');
    expect(await fits(page)).toBe(true);
    await page.screenshot({path:info.outputPath('colours-' + width + '.png')});
    await dialog.getByRole('button',{name:'OK'}).click();
    await expect.poll(() => worn(page)).toMatchObject({lookType:127, legs:24, addons:1});
  });
}
