import {expect, test} from '@playwright/test';
import {mockAssets} from './mock-assets.mjs';
import {fakeController, tap} from './controller-flow.mjs';
import {pressAndPicture} from './login-press.mjs';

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
const shot = (page, name) => page.screenshot({path:process.env.SIGNUP_SHOTS ? process.env.SIGNUP_SHOTS + '/' + name + '.png' : test.info().outputPath(name + '.png')});

async function space(above, below) {
  await expect(below).toBeVisible();
  const a = await above.boundingBox(), b = await below.boundingBox();
  expect(b.y - a.y - a.height).toBeGreaterThanOrEqual(16);
}

async function separateControls(page) {
  const boxes = await page.locator('.jamera-login button:visible, .jamera-login input:visible').evaluateAll(
    controls => controls.map(el => el.getBoundingClientRect().toJSON()));
  for (const [i,a] of boxes.entries()) for (const b of boxes.slice(i + 1)) {
    expect(a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom).toBe(false);
  }
}

async function firstVisit(page, name, press) {
  const offer = page.getByRole('button',{name:'New here? Make an account'});
  const login = page.getByRole('button',{name:'Log in',exact:true});
  await expect(offer).toHaveClass('gp-button');
  await expect(page.locator('html')).not.toHaveClass(/arranging/);
  await page.evaluate(() => document.fonts.ready);
  await space(login,offer);
  await separateControls(page);
  const size = button => button.evaluate(el => [el.offsetWidth,el.offsetHeight]);
  expect(await size(offer)).toEqual(await size(login));
  await offer.scrollIntoViewIfNeeded();
  await shot(page,name + '-1-login');
  await press(offer,'open');
  await fits(page,name);
  await shot(page,name + '-open');
  await press(page.getByRole('button',{name:'Back',exact:true}),'back');
  await expect(offer).toBeVisible();
  await shot(page,name + '-closed');
  await expect(page.getByRole('button',{name:'Back',exact:true})).toBeHidden();
  await press(offer,'again');
  await expect(page.locator('.login-signup')).toBeVisible();
  await shot(page,name + '-open-again');
}

/** Everything of the form can be reached, and nothing is wider than the screen. */
async function fits(page,name) {
  await space(page.locator('.login-sex'),page.getByRole('button',{name:'Make account and play'}));
  await separateControls(page);
  await page.getByRole('button',{name:'Make account and play'}).scrollIntoViewIfNeeded();
  await expect(page.getByRole('button',{name:'Make account and play'})).toBeInViewport({ratio:1});
  await shot(page,name + '-submit');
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
    const press = (target,step) => pressAndPicture(target,options.hasTouch,() => shot(page,name + '-' + step + '-pressed'));
    await page.addInitScript(installed => {
      Object.defineProperty(navigator,'standalone',{value:installed});
      window.persistCalls = 0;
      Object.defineProperty(navigator,'storage',{value:{persist:async () => { window.persistCalls++; return false; }}});
    },!!options.hasTouch);
    // Hold the first game packet so the entry message stays up for the measurement and picture.
    const gate = Promise.withResolvers();
    await page.routeWebSocket(/\/game(\?|$)/, route => {
      const server = route.connectToServer();
      server.onMessage(async data => { await gate.promise; route.send(data); });
    });
    const asked = await service(page,[TAKEN,MADE]), form = page.locator('.login-signup');
    await firstVisit(page,name,press);
    await form.getByLabel('Account name',{exact:true}).fill('newfriend');
    await form.getByLabel('Password',{exact:true}).fill('mock-session-only');
    await form.getByLabel('Password again').fill('mock-session-only');
    await form.getByLabel('Name of your character').fill('Gurz');
    await press(page.getByRole('button',{name:'Female'}),'female');
    await shot(page,name + '-2-form');
    await press(page.getByRole('button',{name:'Make account and play'}),'make');
    await expect(page.getByRole('alert').filter({hasText:'This name is taken.'})).toBeInViewport({ratio:1});
    await shot(page,name + '-3-refused');
    await form.getByLabel('Name of your character').fill('Trinity');
    await press(page.getByRole('button',{name:'Make account and play'}),'retry');
    const entering = page.getByText('Entering the game as Trinity…',{exact:true});
    await expect(entering).toBeVisible();
    await space(entering,page.getByRole('button',{name:'Cancel',exact:true}));
    await shot(page,name + '-4-entering');
    expect(await page.evaluate(() => window.persistCalls)).toBe(0);
    gate.resolve();
    await page.waitForFunction(() => window.jameraWorld?.playerCreatureId);
    expect(asked).toEqual(['Gurz','Trinity'].map(character => ({account:'newfriend',password:'mock-session-only',character,sex:'female'})));
    const x = await page.evaluate(() => window.jameraWorld.playerX);
    await page.locator('body > canvas').waitFor();
    await expect(page.locator('.login-backdrop')).toHaveCount(0);
    await shot(page,name + '-5-game');
    expect(await page.evaluate(() => window.persistCalls)).toBe(options.hasTouch ? 1 : 0);
    if (!options.hasTouch) {
      await page.keyboard.press('ArrowRight');
      await page.waitForFunction(from => window.jameraWorld.playerX > from,x);
    }
    await press(page.locator('.game-menu-btn'),'menu');
    await press(page.getByRole('button',{name:'Log out',exact:true}),'logout');
    await expect(page.getByRole('button',{name:'Back to login'})).toBeVisible();
    await shot(page,name + '-characters');
    await press(page.getByRole('button',{name:'Back to login'}),'return');
    await expect(page.getByRole('button',{name:'New here? Make an account'})).toHaveClass('login-row');
    await shot(page,name + '-6-returning');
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
  await shot(page,'controller-closed');
});
