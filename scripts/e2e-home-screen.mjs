import {expect, test} from '@playwright/test';
import {pressAndPicture} from './login-press.mjs';

const iphone = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko)';
const safari = iphone + ' Version/17.4 Mobile/15E148 Safari/604.1';
const chrome = iphone + ' CriOS/123.0.6312.52 Mobile/15E148 Safari/604.1';
const android = 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';
const tablet = 'Mozilla/5.0 (iPad; CPU OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1';
const computer = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const phone = {viewport:{width:390,height:664}, hasTouch:true, isMobile:true};
const url = '/play.html?autologin=0&telemetry=0&gamepad=0&test=a%20b#here';
const skip = page => page.getByRole('button',{name:'Not working? Play in the browser.',exact:true});
const install = page => page.getByRole('button',{name:'Install',exact:true});
const shot = (page,name) => page.screenshot({path:test.info().outputPath(name + '.png')});
const press = (button,name) => pressAndPicture(button,true,() => shot(button.page(),name + '-pressed'));

async function pictures(page, info) {
  const frame = page.locator('.home-screen');
  await expect(frame).toBeVisible();
  await expect(page.locator('#login-account, .login-music')).toHaveCount(0);
  await page.evaluate(() => document.fonts.ready);
  for (const [width,height] of [[390,664],[320,568],[664,390],[568,320]]) {
    await page.setViewportSize({width,height});
    await frame.evaluate(el => el.scrollTop = 0);
    expect(await frame.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    const title = await frame.locator('h2').boundingBox(), sentence = await frame.locator('p').boundingBox();
    expect(sentence.y - title.y - title.height).toBeGreaterThanOrEqual(width >= 360 && height >= 600 ? 20 : 10);
    await page.screenshot({path:info.outputPath(width + 'x' + height + '.png')});
    if (width > height) await skip(page).scrollIntoViewIfNeeded();
    await expect(skip(page)).toBeInViewport({ratio:.95});
    const way = await skip(page).boundingBox(), main = await frame.locator('ol:visible, [data-role=install]:visible').boundingBox();
    expect(way.y).toBeGreaterThanOrEqual(main.y + main.height);
    expect(way.height).toBeGreaterThanOrEqual(44);
    expect(await skip(page).evaluate(el => getComputedStyle(el).color)).toBe(await frame.evaluate(el => getComputedStyle(el).color));
    if (width > height) await page.screenshot({path:info.outputPath(width + 'x' + height + '-browser.png')});
  }
  await page.setViewportSize(phone.viewport);
  await frame.evaluate(el => el.scrollTop = 0);
}

test.describe('iPhone in Safari', () => {
  test.use({...phone, userAgent:safari});
  test('the three steps and the way out, also on the next visit', async ({page},info) => {
    await page.goto(url);
    const address = page.url();
    await expect(page.getByText('Share',{exact:true})).toBeVisible();
    await expect(page.locator('li:visible').nth(1)).toHaveText('Tap Add to Home Screen, further down in the list, then Add.',{useInnerText:true});
    await expect(page.locator('li:visible')).toHaveCount(3);
    await expect(page.locator('li img')).toHaveAttribute('src','/icon-180.png');
    await expect(page.getByText('Open this page in Safari')).toBeHidden();
    await pictures(page,info);
    await press(skip(page),'browser');
    await expect(page.locator('#login-account')).toBeVisible();
    await shot(page,'login');
    expect(page.url()).toBe(address);
    await page.reload();
    await expect(page.locator('#login-account')).toBeVisible();
    await expect(skip(page)).toHaveCount(0);
    await shot(page,'login-again');
  });

  test('no automatic login behind the instructions', async ({page}) => {
    const sockets = [];
    page.on('websocket', socket => sockets.push(socket.url()));
    await page.goto('/play.html?server=local&autologin=1&telemetry=0');
    await expect(skip(page)).toBeVisible();
    await expect(page.locator('.jamera-login form')).toHaveCount(0);
    expect(sockets.filter(url => url.includes('/login'))).toEqual([]);
  });

  test('the way out also works with storage blocked', async ({page}) => {
    await page.addInitScript(() => Object.defineProperty(window,'localStorage',{get() { throw new Error('Blocked'); }}));
    await page.goto(url);
    await skip(page).tap();
    await expect(page.locator('#login-account')).toBeVisible();
  });

  for (const tv of [0,1]) test('tv=' + tv + ' goes to login', async ({page}) => {
    await page.goto('/play.html?autologin=0&tv=' + tv);
    await expect(page.locator('#login-account')).toBeVisible();
  });
});

test.describe('iPhone in Chrome', () => {
  test.use({...phone, userAgent:chrome});
  test('copy the whole address for Safari, then follow the same steps', async ({page},info) => {
    await page.addInitScript(() => Object.defineProperty(navigator,'clipboard',{value:{writeText: async text => { window.copied = text; }}}));
    await page.goto(url);
    await expect(page.getByText('Open this page in Safari')).toBeVisible();
    await expect(page.locator('li:visible')).toHaveCount(3);
    await pictures(page,info);
    await press(page.getByRole('button',{name:'Copy the address'}),'copy');
    await expect(page.getByRole('button',{name:'Copied'})).toBeVisible();
    await shot(page,'copied');
    expect(await page.evaluate(() => window.copied)).toBe(page.url());
  });

  test('the address stays available when both ways of copying fail', async ({page}) => {
    await page.addInitScript(() => {
      Object.defineProperty(navigator,'clipboard',{value:undefined});
      document.execCommand = () => false;
    });
    await page.goto(url);
    await page.getByRole('button',{name:'Copy the address'}).tap();
    await expect(page.getByLabel('Page address')).toHaveValue(page.url());
    await expect(page.getByText('Copied')).toBeHidden();
    await shot(page,'manual-copy');
  });
});

test.describe('Android', () => {
  test.use({...phone, userAgent:android});
  test('menu steps until the browser offers to install', async ({page},info) => {
    await page.goto(url);
    await expect(install(page)).toBeHidden();
    await expect(page.getByText(/menu with the three dots/)).toBeVisible();
    await expect(page.locator('li:visible').nth(1)).toHaveText('Tap Install and create shortcut, then Install. On some phones it is Add to Home screen.',{useInnerText:true});
    await pictures(page,info);
    const before = await shot(page,'menu');
    for (const visit of [1,2]) {
      await page.evaluate(() => {
        const offer = new Event('beforeinstallprompt',{cancelable:true});
        offer.prompt = async () => { window.prompted = (window.prompted || 0) + 1; };
        window.dispatchEvent(offer);
      });
      await expect(page.locator('ol')).toBeHidden();
      await shot(page,'offer-' + visit);
      await press(install(page),'install-' + visit);
      expect(await page.evaluate(() => window.prompted)).toBe(visit);
      await expect(install(page)).toBeHidden();
      await expect(page.getByText(/menu with the three dots/)).toBeVisible();
      expect((await shot(page,'dismissed-' + visit)).equals(before)).toBe(true);
    }
  });

  test('an offer before the first screen and the new icon after installation', async ({page},info) => {
    await page.addInitScript(() => {
      // The parser has finished, but the deferred game module has yet to run.
      document.addEventListener('readystatechange', () => {
        if (document.readyState !== 'interactive') return;
        const offer = new Event('beforeinstallprompt',{cancelable:true});
        offer.prompt = async () => window.dispatchEvent(new Event('appinstalled'));
        window.dispatchEvent(offer);
        window.deferred = offer.defaultPrevented && !document.querySelector('.home-screen');
      });
    });
    await page.goto(url);
    expect(await page.evaluate(() => window.deferred)).toBe(true);
    await expect(install(page)).toBeVisible();
    await expect(page.locator('ol')).toBeHidden();
    await pictures(page,info);
    await press(install(page),'install');
    await expect(page.getByText('Then open the game with its new icon.')).toBeVisible();
    await expect(page.locator('li:visible')).toHaveCount(1);
    await expect(install(page)).toBeHidden();
    await shot(page,'installed');
  });
});

for (const [name,options,mode] of [
  ['iPhone from the home screen',{...phone,userAgent:safari},'ios'],
  ['Android from the home screen',{...phone,userAgent:android},'standalone'],
  ['full screen',{...phone,userAgent:android},'fullscreen'],
  ['tablet',{viewport:{width:768,height:1024},hasTouch:true,isMobile:true,userAgent:tablet}],
  ['computer',{userAgent:computer}],
]) test.describe(name, () => {
  test.use(options);
  test('goes straight to login', async ({page}) => {
    if (mode) await page.addInitScript(mode => {
      if (mode === 'ios') Object.defineProperty(navigator,'standalone',{value:true});
      else {
        const media = window.matchMedia.bind(window);
        window.matchMedia = query => query === '(display-mode: ' + mode + ')' ? media('all') : media(query);
      }
    },mode);
    await page.goto(url);
    await expect(page.locator('#login-account')).toBeVisible();
    await expect(skip(page)).toHaveCount(0);
  });
});
