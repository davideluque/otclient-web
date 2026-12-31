// The letters with tips for new players (#1043), for somebody who has never been here.
import {expect, test} from '@playwright/test';
import {fakeController, openMenu, select, tap} from './controller-flow.mjs';
import {mockAssets} from './mock-assets.mjs';
import {hintsOff} from './letters-read.mjs';

async function play(page, tv) {
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.addInitScript(({name,value}) => localStorage.setItem(name,value),hintsOff);
  if (tv) await page.addInitScript(fakeController);
  for (const [file,body] of Object.entries(mockAssets)) await page.route('**/assets/760/' + file,r => r.fulfill({body}));
  await page.goto('/play.html?autologin=0&telemetry=0&tv=' + Number(tv));
  if (tv) { await expect.poll(() => page.evaluate(() => window.padPolls)).toBeGreaterThan(0); await tap(page,9); }
  await page.getByLabel('Account number',{exact:true}).fill('1');
  await page.getByLabel('Password',{exact:true}).fill('mock');
  await page.getByRole('button',{name:'Log in'}).click();
  await page.getByRole('button',{name:/Trinity/}).click();
  await expect(page.locator('.hud')).toBeVisible();

  // The Rat is two tiles away. Take it out of view, then close the chat.
  await openMenu(page);
  await page.locator('.game-menu-pane').getByRole('button',{name:'Chat',exact:true}).click();
  if (await page.locator('.quick-chat-expand').isVisible()) await page.locator('.quick-chat-expand').click();
  await page.locator('.full-chat-input-row input').fill('fixture calm');
  await page.locator('.full-chat-input-row button').click();
  await page.keyboard.press('Escape');
  // No letter comes while a monster is in sight, and the Wolf stands four tiles away.
  await page.evaluate(() => { for (const c of window.jameraWorld.getAllCreatures()) if (c.name === 'Wolf') c.health = 0; });
  return errors;
}

for (const [name,width,height,touch] of [['computer',1280,720,false],['TV',1920,1080,false],['phone sideways',844,390,true],['phone upright',390,844,true],['small phone upright',360,640,true]]) {
  test.describe(name, () => {
    test.use({storageState:{cookies:[],origins:[]}, viewport:{width,height}, hasTouch:touch, isMobile:touch});
    test('a letter comes over the game, is read with OK, and stays in the mailbox', async ({page}, info) => {
      const tv = name === 'TV', errors = await play(page,tv);
      const letter = page.locator('.gp-letter');
      await expect(letter).toContainText(tv ? 'left stick' : touch ? 'round stick' : 'arrow keys');
      await expect(letter.locator('img')).toBeVisible();
      await page.screenshot({path:info.outputPath('letter.png')});
      const look = await letter.evaluate(el => {
        const box = el.getBoundingClientRect();
        const style = getComputedStyle(document.documentElement);
        const px = key => parseFloat(style.getPropertyValue(key));
        const covered = ['.hud','.game-menu-btn','.menu-quick-btn','.joystick','.touch-hotkeys','.action-bar','.touch-set','.controller-hud'].filter(what => {
          const other = document.querySelector(what);
          if (!other || getComputedStyle(other).visibility === 'hidden') return false;
          const at = other.getBoundingClientRect();
          return at.width > 0 && at.left < box.right && at.right > box.left && at.top < box.bottom && at.bottom > box.top;
        });
        return {inside: box.left >= 0 && box.top >= 0 && box.right <= innerWidth && box.bottom <= innerHeight,
          cut: el.scrollWidth > el.clientWidth || el.scrollHeight > el.clientHeight, covered,
          below: box.top >= px('--player-y') + px('--world-tile') / 2, picture: el.querySelector('img').naturalWidth};
      });
      expect(look).toMatchObject({inside:true, cut:false, below:true, picture:256, covered:[]});
      await page.waitForTimeout(1100);
      if (tv) await tap(page,9);
      else {
        const ok = letter.getByRole('button',{name:'OK'});
        if (touch) { expect((await ok.boundingBox()).height).toBeGreaterThanOrEqual(43.9); await ok.tap(); }
        else await ok.click();
      }
      await expect(letter).toHaveCount(0);
      await expect(page.locator('.game-menu-pane')).toBeHidden();

      if (tv) { await tap(page,9); await select(page,'.game-menu-pane.open','Letters'); }
      else { await openMenu(page); await page.getByRole('button',{name:'Letters',exact:true}).click(); }
      const mailbox = page.locator('.list-window');
      await expect(mailbox.locator('.gp-row')).toHaveText(['Welcome to Ardora!']);
      await page.screenshot({path:info.outputPath('mailbox.png')});
      if (tv) await tap(page,0); else await mailbox.locator('.gp-row').click();
      await expect(mailbox).toContainText('Menu → Letters');
      await expect(mailbox.locator('.text img')).toBeVisible();
      await page.screenshot({path:info.outputPath('read-again.png')});
      expect(errors).toEqual([]);
    });
  });
}
