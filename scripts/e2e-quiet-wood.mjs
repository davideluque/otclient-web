import {expect, test} from '@playwright/test';
import {mockAssets} from './mock-assets.mjs';
import {fakeController} from './controller-flow.mjs';

const shot = (page, name, style) => page.screenshot({path:test.info().outputPath(name + '.png'), style});

test.setTimeout(120_000); // Many large pictures, compared pixel by pixel.

async function enter(page, device) {
  if (device === 'tv') await page.addInitScript(fakeController);
  for (const [file,body] of Object.entries(mockAssets)) await page.route('**/assets/760/' + file,r => r.fulfill({body}));
  await page.goto('/play.html?autologin=0&telemetry=0&tv=' + (device === 'tv' ? 1 : 0));
  const press = button => device === 'phone' ? button.tap() : button.click();
  const plain = async name => {
    await expect(page.locator('body')).toHaveCSS('background-image','none');
    await shot(page,device + '-' + name);
  };
  await expect(page.getByRole('button',{name:'Log in'})).toBeVisible();
  await plain('login');
  await page.getByLabel('Account number',{exact:true}).fill('1');
  await page.getByLabel('Password',{exact:true}).fill('mock');
  await press(page.getByRole('button',{name:'Log in'}));
  const character = page.getByRole('button',{name:/Trinity/});
  await expect(character).toBeVisible();
  await plain('characters');
  await press(character);
  await page.waitForFunction(() => window.jameraWorld?.tileRevision && window.jameraPixi?.stage.children.length);
  await expect(page.locator('.login-backdrop')).toHaveCount(0);
  await page.evaluate(() => document.fonts.ready);
}

// Hide the game for one picture and look at what lies behind it: on a computer wood everywhere, for it shows between the columns; else black.
async function check(page, name, wood) {
  await expect.poll(() => page.evaluate(() => Math.round(window.jameraPixi.canvas.getBoundingClientRect().left)),{timeout:15_000})[wood ? 'toBeGreaterThan' : 'toBe'](0);
  await shot(page,name);
  const style = 'body > *, body::before { opacity:0 !important; transition:none !important; animation:none !important }';
  const backing = await shot(page,name + '-backing',style);
  const seen = await page.evaluate(async png => {
    const image = new Image();
    image.src = 'data:image/png;base64,' + png;
    await image.decode();
    const draw = Object.assign(document.createElement('canvas'),{width:image.width,height:image.height}).getContext('2d');
    draw.drawImage(image,0,0);
    const {left,right,bottom} = window.jameraPixi.canvas.getBoundingClientRect();
    // The part of the pixels that isn't black, with a pixel to spare at every edge.
    const lit = (x, y, width, height) => {
      if (width < 1 || height < 1) return 0;
      const {data} = draw.getImageData(Math.ceil(x),Math.ceil(y),Math.floor(width),Math.floor(height));
      let count = 0;
      for (let at = 0; at < data.length; at += 4) if (data[at] + data[at + 1] + data[at + 2] > 6) count++;
      return count / (data.length / 4);
    };
    return {left:lit(0,0,left - 1,bottom - 1), right:lit(right + 1,0,innerWidth - right - 1,bottom - 1),
      world:lit(left + 1,0,right - left - 2,bottom), chat:lit(0,bottom + 1,innerWidth,innerHeight - bottom - 1)};
  },backing.toString('base64'));
  if (wood) for (const part of [seen.world,seen.chat]) expect(part).toBeGreaterThan(.98); else expect(seen).toMatchObject({world:0,chat:0});
  for (const side of [seen.left,seen.right]) if (wood) expect(side).toBeGreaterThan(.98); else expect(side).toBe(0);
  return backing;
}

test('wood stays beside the world through a press, two folds and a resize', async ({page}) => {
  await page.setViewportSize({width:1920,height:1080});
  await enter(page,'computer');
  const first = await check(page,'open',true);
  const position = () => page.evaluate(() => [window.jameraWorld.playerX,window.jameraWorld.playerY]);
  const start = await position();
  const fold = page.locator('.quick-chat.strip .quick-chat-close');
  // A press on the wood does nothing.
  const x = await page.evaluate(() => {
    for (let x = 0; x < window.jameraPixi.canvas.getBoundingClientRect().left; x++) if (document.elementFromPoint(x + .5,500) === document.body && x > 20) return x + .5;
  });
  expect(x).toBeDefined(); // Between the left column and the world.
  await page.mouse.click(x,500);
  expect(await position()).toEqual(start);
  await fold.click();
  await expect(fold).toHaveAccessibleName('Unfold chat');
  await check(page,'folded',true);
  await fold.click();
  await expect(fold).toHaveAccessibleName('Fold chat');
  await page.mouse.move(x,500);
  expect((await check(page,'unfolded',true)).equals(first)).toBe(true);
  await page.setViewportSize({width:1440,height:900});
  await check(page,'resized',true);
  await page.setViewportSize({width:1100,height:620});
  await check(page,'short',true);
});

test('the TV world fills the screen', async ({page}) => {
  await page.setViewportSize({width:1920,height:1080});
  await enter(page,'tv');
  await check(page,'tv',false);
});

test.describe('phone', () => {
  test.use({hasTouch:true,isMobile:true,viewport:{width:844,height:390}});
  test('the phone keeps its plain background both ways', async ({page}) => {
    await enter(page,'phone');
    await check(page,'sideways',false);
    await page.setViewportSize({width:390,height:844});
    await check(page,'upright',false);
  });
});
