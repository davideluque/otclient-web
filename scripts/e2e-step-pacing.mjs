import { expect, test } from '@playwright/test';
import { mockAssets } from './mock-assets.mjs';

test('the mock executes held steps at the speed of the occupied ground', async ({ page }) => {
  for (const [name, body] of Object.entries(mockAssets)) {
    await page.route('**/assets/760/' + name, route => route.fulfill({ body }));
  }
  await page.goto('/jamera.html?autologin=0&telemetry=0&proxy=ws://127.0.0.1:18090');
  await page.getByLabel('Account number').fill('1');
  await page.getByLabel('Password').fill('1');
  await page.getByRole('button', { name: 'Log in' }).click();
  await page.getByRole('button', { name: /Trinity/ }).click();
  await page.waitForFunction(() => window.jameraPixi?.stage.children.length);
  async function say(words) {
    await page.keyboard.press('Enter');
    const chat = page.getByRole('dialog', { name: 'Quick chat' });
    await chat.getByRole('textbox').fill(words);
    await chat.getByRole('button', { name: 'Send message' }).click();
    await page.keyboard.press('Escape');
  }
  const ground = () => page.evaluate(() => {
    const world = window.jameraWorld;
    return [100,101,102].map(x => world.getTile(x,100,7)?.items[0].id);
  });
  expect(await ground()).toEqual([102,102,102]);
  await say('fixture record steps');
  await expect.poll(ground).toEqual([101,102,101]);
  await page.keyboard.down('ArrowRight');
  try {
    await page.waitForTimeout(2100);
  } finally {
    await page.keyboard.up('ArrowRight');
  }
  const position = await page.evaluate(() => window.jameraWorld.playerX);
  expect(position).toBeGreaterThanOrEqual(103);
  expect(position).toBeLessThanOrEqual(105);
  await say('fixture step times');
  const times = await page.waitForFunction(() => {
    const lines = window.jameraChat.manager.speechBubbles.flatMap(b => b.text.split('\n'));
    const line = lines.find(text => text.startsWith('Executed steps '));
    return line && JSON.parse(line.slice('Executed steps '.length));
  });
  const steps = await times.jsonValue();
  expect(steps.length).toBeGreaterThanOrEqual(3);
  const road = [];
  const grass = [];
  for (let i = 1; i < steps.length; i++) {
    const previous = steps[i - 1];
    expect(steps[i].x).toBe(previous.x + 1);
    const elapsed = steps[i].at - previous.at;
    (previous.x % 2 ? grass : road).push(elapsed);
    const duration = Math.floor(1000 * (previous.x % 2 ? 150 : 100) / 220);
    expect(elapsed).toBeGreaterThanOrEqual(duration - 1);
    expect(elapsed).toBeLessThan(duration + 250);
  }
  expect(road.length).toBeGreaterThan(0);
  expect(grass.length).toBeGreaterThan(0);
  expect(Math.min(...road) + 100).toBeLessThan(Math.min(...grass));
});
