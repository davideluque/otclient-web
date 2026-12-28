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

// Hide the canvas and controls for one picture. Compare every pixel of the backing
// with the supplied tile cut off at the actual edges of the canvas and chat.
async function check(page, name, width, wood) {
  const box = () => page.evaluate(() => window.jameraPixi.canvas.getBoundingClientRect().toJSON());
  await expect.poll(async () => (await box()).width).toBe(width);
  const {left,bottom} = await box();
  expect(left).toBe((page.viewportSize().width - width) / 2);
  const strip = page.locator('.quick-chat.strip');
  if (await strip.isVisible()) expect((await strip.boundingBox()).y).toBe(bottom);
  if (wood) {
    await expect(page.locator('body')).toHaveCSS('background-image',/side-wood/);
    await page.evaluate(() => {
      const tile = new Image();
      tile.src = '/side-wood.png';
      return tile.decode();
    });
  }
  await shot(page,name);
  const bare = 'body > *, body::before { opacity:0 !important; transition:none !important; animation:none !important }';
  const backing = await shot(page,name + '-backing',bare);
  const sides = wood ? `
    html body::before, html body::after { content:""; position:fixed; top:0; opacity:1 !important;
      width:${left}px; height:${bottom}px; background:url('/side-wood.png') }
    html body::before { left:0 }
    html body::after { right:0; background-position:-${left+width}px 0 }` : '';
  const reference = await page.screenshot({style:bare + 'html body { background:black !important }' + sides});
  expect(backing.equals(reference)).toBe(true);
  return backing;
}

test('wood stays beside the world through a press, two folds and a resize', async ({page}) => {
  await page.setViewportSize({width:1920,height:1080});
  await enter(page,'computer');
  const first = await check(page,'open',1440,true);
  const position = () => page.evaluate(() => [window.jameraWorld.playerX,window.jameraWorld.playerY]);
  const start = await position();
  const fold = page.locator('.quick-chat.strip .quick-chat-close');
  // A press on the wood does nothing.
  const y = await page.evaluate(() => {
    for (let y = 400; y < 800; y += 10) if (document.elementFromPoint(230,y) === document.body) return y;
  });
  expect(y).toBeDefined();
  await page.mouse.click(230,y);
  expect(await position()).toEqual(start);
  await fold.click();
  await expect(fold).toHaveAccessibleName('Unfold chat');
  await check(page,'folded',1440,true);
  await fold.click();
  await expect(fold).toHaveAccessibleName('Fold chat');
  await page.mouse.move(230,y);
  expect((await check(page,'unfolded',1440,true)).equals(first)).toBe(true);
  await page.setViewportSize({width:1440,height:900});
  await expect.poll(() => page.evaluate(() => window.jameraPixi.canvas.getBoundingClientRect().left)).toBe(0);
  await check(page,'resized',1440,false);
  await page.setViewportSize({width:1100,height:620});
  await check(page,'short',960,true);
});

test('the TV world fills the screen', async ({page}) => {
  await page.setViewportSize({width:1920,height:1080});
  await enter(page,'tv');
  await check(page,'tv',1920,false);
});

test.describe('phone', () => {
  test.use({hasTouch:true,isMobile:true,viewport:{width:844,height:390}});
  test('the phone keeps its plain background both ways', async ({page}) => {
    await enter(page,'phone');
    await check(page,'sideways',844,false);
    await page.setViewportSize({width:390,height:844});
    await check(page,'upright',390,false);
  });
});
