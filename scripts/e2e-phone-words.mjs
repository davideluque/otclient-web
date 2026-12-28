// On a phone what people say starts below the bars and the map, and no text lies on another.
import {expect, test} from '@playwright/test';
import {mockAssets} from './mock-assets.mjs';

for (const [name,width,height] of [['upright',390,844],['small upright',390,664],['sideways',844,390],['small sideways',667,375]]) test.describe(name, () => {
  test.use({hasTouch:true,isMobile:true,viewport:{width,height}});
  test('spoken words can be read', async ({page}, info) => {
    for (const [file,body] of Object.entries(mockAssets)) await page.route('**/assets/760/' + file,r => r.fulfill({body}));
    const say = text => page.evaluate(text => window.jameraClient.send(window.jameraClient.getProtocol().chat.buildSay(text)), text);
    const shot = step => page.screenshot({path:info.outputPath(step + '.png')});
    /** Every yellow text on the screen, in pixels of the page. */
    const words = () => page.evaluate(() => {
      const app = window.jameraPixi, found = [], canvas = app.canvas.getBoundingClientRect(), k = canvas.width / app.screen.width;
      const walk = node => {
        if (!node.visible) return;
        if (typeof node.text === 'string' && / says:\n/.test(node.text)) { const b = node.getBounds(); found.push({text:node.text,left:canvas.left + b.x * k,right:canvas.left + (b.x + b.width) * k,top:canvas.top + b.y * k,bottom:canvas.top + (b.y + b.height) * k}); }
        for (const child of node.children) walk(child);
      };
      walk(app.stage);
      return found;
    });
    await page.goto('/play.html?autologin=0&telemetry=0&proxy=ws://127.0.0.1:18090');
    await page.getByLabel('Account number',{exact:true}).fill('1');
    await page.getByLabel('Password',{exact:true}).fill('1');
    await page.getByRole('button',{name:'Log in'}).tap();
    await page.getByRole('button',{name:/Trinity/}).tap();
    await expect(page.locator('.hud')).toBeVisible();
    await say('fixture npc');
    await page.waitForTimeout(300);
    const check = async (step, least) => {
      await expect.poll(async () => (await words()).length).toBeGreaterThanOrEqual(least);
      await page.waitForTimeout(300);
      await shot(step);
      const chat = height > width || !await page.locator('.quick-chat').isVisible() ? 0 : await page.locator('.quick-chat').evaluate(el => el.getBoundingClientRect().right - 1);
      const seen = await words(), covered = await page.evaluate(() => Math.max(...[...document.querySelectorAll('.hud, .minimap')].map(el => el.getBoundingClientRect().bottom)));
      for (const one of seen) {
        if (height > width) expect(one.top).toBeGreaterThanOrEqual(covered - 14); // The bars' box ends with an empty line.
        expect(one.left).toBeGreaterThanOrEqual(chat);
        expect(one.right).toBeLessThanOrEqual(width);
        expect(one.text.split('\n').length).toBeLessThanOrEqual(3);
        for (const other of seen) if (other !== one) expect(one.left >= other.right || other.left >= one.right || one.top >= other.bottom || other.top >= one.bottom).toBe(true);
      }
    };
    await page.locator('.chat-open-btn').tap();
    await say('Hello everybody, is anybody here who can show me the way to the depot? I have been looking for it all evening.');
    await check('1-own-words', 1);
    await say('hi');
    await page.waitForTimeout(500);
    await say('trade');
    await check('2-talk', 1);
  });
});
