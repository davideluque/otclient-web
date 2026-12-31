import {expect, test} from '@playwright/test';
import {carriedAssets} from './mock-assets.mjs';
import {fakeController, press as padPress, tap} from './controller-flow.mjs';
import {differentPixels, hideMetricValues} from './lib/pictures.mjs';
import {waitForBounces} from './lib/pressBounce.mjs';

test.describe.configure({mode:'serial'});
const button = (where, name) => where.getByRole('button',{name,exact:true});
const panes = ['.battle-list','.skill-pane','.inventory-pane','.container-pane .window'];

for (const platform of ['computer','upright phone','TV with controller']) test.describe(platform, () => {
  const phone = platform === 'upright phone', tv = platform === 'TV with controller';
  test.use({hasTouch:phone,isMobile:phone,viewport:phone ? {width:390,height:844} : {width:1920,height:1080}});

  test('keeps the windows the player left open (#1263)', async ({page,browserName},info) => {
    test.setTimeout(180_000);
    const touch = phone && browserName === 'chromium' && await page.context().newCDPSession(page);
    let step = 0;
    const picture = (name,style) => page.screenshot({path:info.outputPath('open-windows',String(++step).padStart(2,'0') + '-' + name + '.png'),style});
    async function press(el,name) {
      await expect(el).toBeEnabled();
      await el.scrollIntoViewIfNeeded();
      await expect(el).toBeInViewport({ratio:.99});
      const box = await el.boundingBox(), x = box.x + box.width/2, y = box.y + box.height/2;
      if (touch) await touch.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y}]});
      else if (phone) return el.tap();
      else { await page.mouse.move(x,y); await page.mouse.down(); }
      await picture(name + '-pressed');
      if (touch) await touch.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
      else { await page.mouse.up(); await page.mouse.move(0,0); }
      await waitForBounces(page);
    }

    const menu = page.locator('.game-menu-pane'), chat = page.locator('.full-chat');
    async function choose(label) {
      await press(page.locator('.game-menu-btn'),'menu');
      await expect(menu).toBeVisible();
      await picture('menu');
      if (label === 'Skills') {
        await press(button(menu,'Character'),'character');
        await picture('character');
      }
      if (label === 'Battle' || label === 'Skills') {
        const pane = page.locator(label === 'Battle' ? '.battle-list' : '.skill-pane');
        await expect(button(menu,label)).toHaveAttribute('aria-pressed',String(await pane.isVisible()));
      }
      await press(button(menu,label),label);
      await expect(menu).toBeHidden();
    }

    // The mock character gets its equipment separately in each game.
    async function entered(previous) {
      await page.waitForFunction(old => window.jameraWorld !== old && window.jameraWorld?.playerCreatureId &&
        window.jameraPixi?.stage.children.length && !document.querySelector('.login-backdrop,.last-picture'),previous);
      await expect(page.locator('.jamera-login')).toBeHidden();
      await page.evaluate(() => document.fonts.ready);
      await page.evaluate(() => window.jameraClient.send(window.jameraClient.getProtocol().chat.buildSay('fixture inventory')));
      await page.waitForFunction(() => window.jameraWorld.getTile(101,100,7)?.items.some(item => item.id === 113));
    }
    async function login() {
      await page.getByLabel('Account number',{exact:true}).fill('1');
      await page.getByLabel('Password',{exact:true}).fill('mock');
      await picture('login');
      await press(button(page,'Log in'),'login');
      await character();
    }
    async function character() {
      const play = page.locator('.characters button').first();
      await expect(play).toBeVisible();
      await picture('characters');
      const old = await page.evaluateHandle(() => window.jameraWorld);
      await press(play,'play');
      await entered(old);
    }

    const [battle,skills,equipment,pack] = panes, all = phone ? [battle] : panes;
    async function check(name, open = all, style) {
      for (const selector of panes) {
        const shown = open.includes(selector);
        await expect(page.locator(selector + ':visible')).toHaveCount(shown ? 1 : 0);
        if (shown) await expect(page.locator(selector)).toBeInViewport({ratio:.99});
      }
      if (open.includes(pack)) await expect(page.locator('.container-pane .name')).toHaveText('backpack');
      await expect(page.locator('.inventory-page,.inventory-screen,.game-menu-pane.open,button:active,[data-pressed=true]')).toHaveCount(0);
      const shot = await picture(name,style);
      const collisions = await page.evaluate(panes => {
        const controls = ['.hud','.game-menu-btn','.minimap','.joystick','.touch-attack','.quick-chat.open','.menu-quick-btn','body > .combat-buttons button','.side-worn .combat-buttons button','.touch-hotkeys ul.on li','.action-bar'];
        const boxes = selectors => selectors.flatMap(s => [...document.querySelectorAll(s)].filter(el => el.checkVisibility({visibilityProperty:true}))
          .map(el => [s,el.getBoundingClientRect()]).filter(([,b]) => b.width && b.height));
        const windows = boxes(panes), other = boxes(controls);
        return windows.flatMap(([name,a],i) => [...windows.slice(i+1),...other].filter(([,b]) =>
          a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1).map(([s]) => name + ' covers ' + s));
      },panes);
      expect(collisions,name).toEqual([]);
      return shot;
    }

    for (const [file,body] of Object.entries(carriedAssets)) await page.route('**/assets/760/' + file,r => r.fulfill({body}));
    if (tv) await page.addInitScript(fakeController);
    if (phone || tv) await page.addInitScript(() => {
      if (!localStorage.getItem('otclient.openWindows')) localStorage.setItem('otclient.openWindows','["inventory","backpack"]');
    });
    await page.goto('/play.html?autologin=0&telemetry=0&tv=' + Number(tv) + '&gamepad=' + Number(tv));
    if (tv) {
      await page.waitForFunction(() => window.padPolls > 2);
      await tap(page,9);
    }
    await login();
    if (tv) {
      await expect(page.locator('.controller-hud')).toBeVisible();
      await check('rest',[]);
      const focus = await page.evaluateHandle(() => document.activeElement);
      for (const n of [1,2]) {
        await padPress(page,11);
        await picture('press-r3-' + n);
        await expect(page.locator('.battle-pick')).toBeVisible();
        await padPress(page,11,false);
        await check('picking-' + n,[battle]);
        await tap(page,1);
        await check('closed-' + n,[]);
        expect(await page.evaluate(el => document.activeElement === el,focus)).toBe(true);
      }
      return;
    }
    if (!phone) {
      await check('first-start',[battle,equipment,pack]);
      await press(button(page.locator(pack),'Close'),'close-backpack');
      await check('without-backpack',[battle,equipment]);
      await choose('Inventory');
      await check('without-equipment',[battle]);
      await choose('Battle');
    }
    await check('rest',[]);
    await choose('Battle');
    await check('battle',[battle]);
    if (!phone) {
      await choose('Skills');
      await check('skills',[battle,skills]);
      await choose('Inventory');
      await check('inventory',[battle,skills,equipment]);
      await press(page.locator('.inventory-pane [data-place="3"]'),'backpack');
      await check('backpack');
    }

    await page.reload();
    await login();
    await check('reloaded');
    await choose('Log out');
    await character();
    await check('logged-in');

    await choose('Chat');
    await picture('chat');
    if (await page.locator('.quick-chat-expand').isVisible()) await press(page.locator('.quick-chat-expand'),'expand');
    await chat.locator('.full-chat-input-row input').fill('fixture drop session');
    await picture('drop-session');
    const old = await page.evaluateHandle(() => window.jameraWorld);
    // Hold the next login long enough to see the game while disconnected.
    let resume;
    const waiting = new Promise(resolve => { resume = resolve; });
    await page.routeWebSocket(/\/login(\?|$)/, route => {
      const server = route.connectToServer();
      route.onMessage(async data => { await waiting; server.send(data); });
    });
    await press(button(chat,'Send'),'send');
    await expect(page.locator('.back-soon')).toBeVisible();
    await picture('connection-lost');
    resume();
    await entered(old);
    await expect(chat).toBeVisible();
    if (!phone) await expect(page.locator('.container-pane .window')).toHaveCount(1);
    await expect(page.locator('.inventory-pane:focus-within,.container-pane:focus-within,.skill-pane:focus-within,.battle-list:focus-within')).toHaveCount(0);
    await picture('chat-after-reconnect');
    await press(chat.locator('.full-chat-close'),'close-chat');
    await expect(chat).toBeHidden();
    await check('reconnected');

    // The compact list on a phone has no title bar.
    const closeBattle = () => phone ? choose('Battle') : press(button(page,'Close battle list'),'close-battle');
    const withoutBattle = all.slice(1);
    await closeBattle();
    await check('closed',withoutBattle);
    await choose('Log out');
    await character();
    await check('still-closed',withoutBattle);

    // Keep the moving world still while comparing a second open and close.
    await expect(page.locator('.game-message-overlay .message')).toHaveCount(0);
    await page.waitForTimeout(1000);
    await page.evaluate(() => window.jameraPixi.ticker.stop());
    const before = await check('before',withoutBattle,hideMetricValues);
    await choose('Battle');
    await check('open-again');
    await closeBattle();
    const after = await check('closed-again',withoutBattle,hideMetricValues);
    expect(await differentPixels(page,before,after)).toBeLessThan(20);
    await page.evaluate(() => window.jameraPixi.ticker.start());
  });
});
