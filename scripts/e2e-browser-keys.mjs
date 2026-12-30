import {expect, test} from '@playwright/test';
import {mockAssets} from './mock-assets.mjs';

const inGame = page => page.waitForFunction(() => window.jameraWorld?.playerCreatureId && !document.querySelector('.login-backdrop'));

test('the browser\'s own keys stay out of the game, and it asks before the page is left', async ({page}, info) => {
  for (const [file,body] of Object.entries(mockAssets)) await page.route('**/assets/760/' + file,r => r.fulfill({body}));
  const asked = [];
  let answer = 'dismiss';
  page.on('dialog', dialog => { asked.push(dialog.type()); return dialog[answer](); });
  await page.goto('/play.html?autologin=0&telemetry=0&proxy=ws://127.0.0.1:18090');
  // The browser takes what is left over after the page: this hears it last.
  await page.evaluate(() => {
    window.left = [];
    window.addEventListener('keydown', event => { if (!event.defaultPrevented && !/Control|Alt|Shift|Meta/.test(event.key)) window.left.push(event.code); });
  });
  const leftOver = async (...keys) => {
    await page.evaluate(() => { window.left = []; });
    for (const key of keys) await page.keyboard.press(key);
    return page.evaluate(() => window.left);
  };
  const browsers = ['F1','F3','F5','F7','Control+F5','Control+r','Control+s','Control+1','Control+ArrowLeft','Alt+ArrowLeft'];
  expect((await leftOver('F5','Control+r')).length).toBe(2); // On the login page they are the browser's.

  await page.getByLabel('Account number',{exact:true}).fill('1');
  await page.getByLabel('Password',{exact:true}).fill('mock');
  await page.getByRole('button',{name:'Log in'}).click();
  await page.getByRole('button',{name:/Trinity/}).click();
  await inGame(page);
  expect(await leftOver(...browsers)).toEqual([]);

  // While writing, and with a window open that keeps its keys for itself.
  await page.keyboard.press('Escape');
  await page.keyboard.press('Enter');
  await expect(page.locator('.quick-chat input:focus,.quick-chat textarea:focus')).toHaveCount(1);
  expect(await leftOver('F5','F7','Control+r','Control+s','Control+1')).toEqual([]);
  expect(await leftOver('Control+a','Control+ArrowLeft')).toEqual(['KeyA','ArrowLeft']); // Marking and moving in the text.
  await page.keyboard.press('Escape');
  await page.keyboard.press('F10');
  await expect(page.getByRole('dialog',{name:'Keyboard controls'})).toBeVisible();
  await page.screenshot({path:info.outputPath('keys.png')});
  expect(await leftOver('F5','Control+r')).toEqual([]);
  await page.keyboard.press('Escape');

  // A reload that comes another way is asked about. "Stay" goes on playing, "Leave" ends at the way back.
  await page.reload({timeout:3000}).catch(() => {});
  expect(asked).toEqual(['beforeunload']);
  await inGame(page);
  answer = 'accept';
  await page.reload();
  expect(asked).toEqual(['beforeunload','beforeunload']);
  await expect(page.getByRole('button',{name:'Back to Trinity'})).toBeVisible();
  await page.reload();
  expect(asked.length).toBe(2); // Nobody is in the game: nothing to ask.
});
