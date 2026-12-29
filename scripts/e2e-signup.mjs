import {expect, test} from '@playwright/test';
import {mockAssets} from './mock-assets.mjs';
import {fakeController, tap} from './controller-flow.mjs';

const TAKEN = {status:409, json:{ok:false,error:'character_taken',field:'character',message:'This name is taken. Please choose another one.'}};

/** The service beside the game server (signup.ts): `answers` in turn, and what it was asked. */
async function service(page, answers) {
  const asked = [];
  await page.route('**/signup', route => {
    if (route.request().method() === 'GET') return route.fulfill({json:{open:true,password_min:10,password_max:29}});
    asked.push(route.request().postDataJSON());
    return route.fulfill(answers.shift());
  });
  await page.route('**/assets/860/*', route => {
    const name = new URL(route.request().url()).pathname.split('/').pop();
    if (name === 'manifest.json') return route.fulfill({json:{files:{dat:'Tibia.dat',spr:'Tibia.spr',otb:'items.otb'}}});
    return mockAssets[name] ? route.fulfill({body:mockAssets[name]}) : route.fulfill({status:404});
  });
  await page.goto('/play.html?autologin=0&telemetry=0&version=860&proxy=ws://127.0.0.1:28090');
  return asked;
}
const MADE = {status:201, json:{ok:true,account:'newfriend',character:'Trinity'}};
const shot = (page, name) => process.env.SIGNUP_SHOTS ? page.screenshot({path:process.env.SIGNUP_SHOTS + '/' + name + '.png'}) : undefined;
/** Everything of the form can be reached, and nothing is wider than the screen. */
async function fits(page) {
  await page.getByRole('button',{name:'Make account and play'}).scrollIntoViewIfNeeded();
  await expect(page.getByRole('button',{name:'Make account and play'})).toBeInViewport({ratio:1});
  await page.getByRole('heading',{name:'Make an account'}).scrollIntoViewIfNeeded();
  await expect(page.getByRole('heading',{name:'Make an account'})).toBeInViewport({ratio:1});
  expect(await page.evaluate(() => document.querySelector('.jamera-login').scrollWidth <= innerWidth)).toBe(true);
}

for (const [name,options] of Object.entries({
  computer: {viewport:{width:1920,height:1080}},
  phone: {viewport:{width:412,height:915},hasTouch:true,isMobile:true},
  'phone on its side': {viewport:{width:915,height:412},hasTouch:true,isMobile:true},
})) test.describe(name, () => {
  test.use(options);
  test('a friend makes an account and the first character, and walks in the game right after it', async ({page}) => {
    const press = target => options.hasTouch ? target.tap() : target.click();
    const asked = await service(page,[TAKEN,MADE]), form = page.locator('.login-signup');
    await expect(page.getByRole('button',{name:'New here? Make an account'})).toBeVisible();
    await shot(page,name + '-1-login');
    await press(page.getByRole('button',{name:'New here? Make an account'}));
    await fits(page);
    await form.getByLabel('Account name',{exact:true}).fill('newfriend');
    await form.getByLabel('Password',{exact:true}).fill('mock-session-only');
    await form.getByLabel('Password again').fill('mock-session-only');
    await form.getByLabel('Name of your character').fill('Gurz');
    await press(page.getByRole('button',{name:'Female'}));
    await shot(page,name + '-2-form');
    await press(page.getByRole('button',{name:'Make account and play'}));
    await expect(page.getByRole('alert').filter({hasText:'This name is taken.'})).toBeInViewport({ratio:1});
    await shot(page,name + '-3-refused');
    await form.getByLabel('Name of your character').fill('Trinity');
    await press(page.getByRole('button',{name:'Make account and play'}));
    await page.waitForFunction(() => window.jameraWorld?.playerCreatureId);
    expect(asked).toEqual(['Gurz','Trinity'].map(character => ({account:'newfriend',password:'mock-session-only',character,sex:'female'})));
    const x = await page.evaluate(() => window.jameraWorld.playerX);
    await page.locator('body > canvas').waitFor();
    if (!options.hasTouch) {
      await page.keyboard.press('ArrowRight');
      await page.waitForFunction(from => window.jameraWorld.playerX > from,x);
    }
  });
});

test('with the controller alone: into the form, a choice, and back', async ({page}) => {
  await page.setViewportSize({width:1920,height:1080});
  await page.addInitScript(fakeController);
  await service(page,[]);
  // The page itself asks for controllers once. The code that listens to them comes after that, and asks in every frame.
  await expect.poll(() => page.evaluate(() => window.padPolls)).toBeGreaterThan(3);
  await tap(page,4);
  const offer = page.getByRole('button',{name:'New here? Make an account'});
  await expect(offer).toBeVisible();
  for (let i = 0; i < 4 && !await offer.evaluate(el => el === document.activeElement); i++) await tap(page,13);
  await expect(offer).toBeFocused();
  await tap(page,0);
  await expect(page.getByRole('heading',{name:'Make an account'})).toBeVisible();
  const male = page.getByRole('button',{name:'Male',exact:true});
  // In a wide window what belongs together stands side by side: right leads there.
  const chosen = name => page.locator(`.login-field.${name} .pad-field-ring`);
  await expect(chosen('account')).toBeVisible();
  await tap(page,13);
  await expect(chosen('password')).toBeVisible();
  await tap(page,15);
  await expect(chosen('again')).toBeVisible();
  await tap(page,13);
  await expect(chosen('character')).toBeVisible();
  await tap(page,15);
  await expect(male).toBeFocused();
  await tap(page,15);
  await expect(page.getByRole('button',{name:'Female'})).toBeFocused();
  await tap(page,0);
  await expect(page.getByRole('button',{name:'Female'})).toHaveAttribute('aria-pressed','true');
  await shot(page,'controller');
  await tap(page,1);
  await expect(page.getByRole('heading',{name:'Log in'})).toBeVisible();
});
