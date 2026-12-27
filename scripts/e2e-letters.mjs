// The letters with tips for new players (#1043), for somebody who has never been here.
import {expect,test} from '@playwright/test';
import {mockAssets} from './mock-assets.mjs';

async function play(page) {
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  for (const [file,body] of Object.entries(mockAssets)) await page.route('**/assets/760/' + file,r => r.fulfill({body}));
  await page.goto('/jamera.html?autologin=0&telemetry=0&proxy=ws://127.0.0.1:18090');
  await page.getByLabel('Account number',{exact:true}).fill('1');
  await page.getByLabel('Password',{exact:true}).fill('mock');
  await page.getByRole('button',{name:'Log in'}).click();
  await page.getByRole('button',{name:/Trinity/}).click();
  await page.waitForFunction(() => window.jameraWorld?.playerCreatureId && !document.querySelector('.login-backdrop'));
  return errors;
}

for (const [name,width,height,touch] of [['computer',1280,720,false],['phone sideways',844,390,true],['phone upright',390,844,true],['small phone upright',360,640,true]]) {
  test.describe(name, () => {
    test.use({storageState:{cookies:[],origins:[]}, viewport:{width,height}, hasTouch:touch, isMobile:touch});
    test('a letter comes over the game, is read with OK, and stays in the mailbox', async ({page}, info) => {
      const errors = await play(page);
      // The Rat is two tiles away.
      const letter = page.locator('.gp-letter');
      await expect(letter).toContainText(touch ? 'Tap a monster to attack it.' : 'Click a monster to attack it.');
      await page.screenshot({path:info.outputPath('letter.png')});
      const ok = letter.getByRole('button',{name:'OK'});
      const look = await letter.evaluate(el => {
        const box = el.getBoundingClientRect(), button = el.querySelector('button').getBoundingClientRect();
        const middle = document.querySelector('canvas').getBoundingClientRect();
        return {inside: box.left >= 0 && box.top >= 0 && box.right <= innerWidth && box.bottom <= innerHeight, cut: el.scrollWidth > el.clientWidth || el.scrollHeight > el.clientHeight,
          button: button.height, free: document.elementFromPoint(button.x + button.width / 2,button.y + button.height / 2) === el.querySelector('button'),
          picture: el.querySelector('img').naturalWidth, map: middle.width > 0,
          covered: ['.game-menu-btn','.menu-quick-btn','.joystick','.touch-attack','.touch-hotkeys li'].filter(what => [...document.querySelectorAll(what)].some(other => {
            const at = other.getBoundingClientRect();
            return at.width > 0 && at.left < box.right && at.right > box.left && at.top < box.bottom && at.bottom > box.top;
          }))};
      });
      expect(look).toMatchObject({inside:true, cut:false, free:true, picture:256, covered:[]});
      if (touch) expect(look.button).toBeGreaterThanOrEqual(43.9);
      await page.waitForTimeout(1100);
      await ok.click();
      await expect(letter).toHaveCount(0);

      await page.locator('.game-menu-btn').click();
      await page.getByRole('button',{name:'Letters',exact:true}).click();
      const mailbox = page.locator('.list-window');
      await expect(mailbox.locator('.gp-row')).toHaveText(['A monster!']);
      await page.screenshot({path:info.outputPath('mailbox.png')});
      await mailbox.locator('.gp-row').click();
      await expect(mailbox).toContainText('Your character then fights by itself.');
      await expect(mailbox.locator('.text img')).toBeVisible();
      await page.screenshot({path:info.outputPath('read-again.png')});
      expect(errors).toEqual([]);
    });
  });
}
