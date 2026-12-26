import {expect, test} from '@playwright/test';

test('the plain address opens the game, keeps what follows it, and offers no choice of server', async ({page}) => {
  const query = '?autologin=0&telemetry=0&proxy=ws://127.0.0.1:18090';
  await page.goto('/' + query);
  await page.waitForURL('**/jamera.html' + query);
  await expect(page.getByRole('heading',{name:'Ardora'})).toBeVisible();
  await expect(page.getByRole('button',{name:'Log in'})).toBeVisible();
  await expect(page.getByRole('button',{name:/^Server/})).toHaveCount(0);
  // Back does not lead to an empty page in between.
  expect(await page.evaluate(() => history.length)).toBeLessThanOrEqual(2);
});
