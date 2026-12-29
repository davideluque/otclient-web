import {expect,test} from '@playwright/test';
import {mockAssets} from './mock-assets.mjs';

test.use({hasTouch:true,isMobile:true,viewport:{width:390,height:844}});

/** How every button on the screen looks, and where it is. */
const looks = page => page.evaluate(() => [...document.querySelectorAll('button,[role=button],[role=switch]')].filter(el => el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden').map(el => {
  const {borderTopColor,backgroundColor,color,outlineStyle,opacity} = getComputedStyle(el), {x,y,width,height} = el.getBoundingClientRect();
  return [el.className.replace(' has-unread','') + ' ' + (el.getAttribute('aria-label') ?? el.textContent),borderTopColor,backgroundColor,color,outlineStyle,opacity,Math.round(x),Math.round(y),Math.round(width),Math.round(height)].join(' | ');
}));

/** Opens and closes it, twice: afterwards everything is as it was before. */
async function thereAndBack(page,info,name,open,close,opened) {
  await page.waitForTimeout(400);
  const before = await looks(page);
  await page.screenshot({path:info.outputPath(name + '-0-before.png')});
  for (const round of [1,2]) {
    await open.tap();
    await expect(opened).toBeVisible();
    await page.waitForTimeout(400);
    await page.screenshot({path:info.outputPath(name + '-' + round + '-open.png')});
    await close().tap();
    await expect(opened).toBeHidden();
    await page.waitForTimeout(400);
    await page.screenshot({path:info.outputPath(name + '-' + round + '-closed.png')});
    expect(await looks(page),name + ', closed again, time ' + round).toEqual(before);
  }
}

for (const [width,height] of [[390,844],[844,390],[320,568],[568,320]]) test('after it was closed nothing looks different, ' + width + 'x' + height,async({page},info) => {
  await page.setViewportSize({width,height});
  for (const [file,body] of Object.entries(mockAssets)) await page.route('**/assets/760/' + file,r => r.fulfill({body}));
  await page.goto('/play.html?autologin=0&telemetry=0&proxy=ws://127.0.0.1:18090');
  const cog = page.locator('.login-cog'), settings = page.locator('.login-settings');
  await expect(cog).toBeInViewport({ratio:.99});
  expect(await cog.evaluate(el => {
    const box = el.getBoundingClientRect(), range = document.createRange();
    range.selectNodeContents(document.querySelector('.jamera-login h1'));
    return [range,document.querySelector('.login-panel')].filter(other => {
      const r = other.getBoundingClientRect();
      return r.left < box.right && box.left < r.right && r.top < box.bottom && box.top < r.bottom;
    }).length;
  }),'the cog lies over the title or the login').toBe(0);
  await thereAndBack(page,info,'login-settings',cog,() => settings.getByRole('button',{name:'Done'}),settings);

  await page.getByLabel('Account number',{exact:true}).fill('1');
  await page.getByLabel('Password',{exact:true}).fill('mock');
  await page.getByRole('button',{name:'Log in'}).tap();
  await page.getByRole('button',{name:/Trinity/}).tap();
  await page.waitForFunction(() => window.jameraWorld?.playerCreatureId && !document.querySelector('.login-backdrop'));
  const menu = page.locator('.game-menu-btn'), chat = page.locator('.quick-chat'), chatButton = page.locator('.chat-open-btn');
  if (await chat.isVisible()) await chatButton.tap();
  await page.waitForTimeout(600);
  await thereAndBack(page,info,'chat',chatButton,() => chatButton,chat);
  const pane = page.locator('.game-menu-pane');
  await thereAndBack(page,info,'menu',menu,() => ({tap:async () => {
    const over = await pane.evaluate(el => {
      const {left,right,top,bottom} = el.getBoundingClientRect(), found = new Set();
      for (let y = top + 4; y < bottom; y += 12) for (let x = left + 4; x < right; x += 12) {
        const at = document.elementFromPoint(x,y);
        if (!el.contains(at)) found.add(at?.className);
      }
      return [...found];
    });
    expect(over.filter(name => !/game-menu-btn|button-icon/.test(name)),'lies over the menu').toEqual([]);
    await page.touchscreen.tap(12,height / 2); // Beside it.
  }}),pane);
  const bag = page.locator('.menu-quick-btn.inventory');
  await thereAndBack(page,info,'bag',bag,() => page.locator('.inventory-page .close'),page.locator('.inventory-page'));
});
