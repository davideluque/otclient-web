/* global window, document, getComputedStyle, innerWidth, URL */
import {expect, test} from '@playwright/test';
import {mockAssets} from './mock-assets.mjs';
import {openGroup, fakeController, openMenu, press, select, tap, tapStick, openHotkeys, openPhrases} from './controller-flow.mjs';
import {choose as chooseSetting} from './lib/settings.mjs';

async function enterGame(page, tv) {
  if (tv) await page.addInitScript(fakeController);
  for (const [filename, body] of Object.entries(mockAssets)) {
    await page.route('**/assets/760/' + filename, route => route.fulfill({body}));
  }
  await page.goto('/play.html?tv='+(tv?'1':'0')+'&autologin=0&telemetry=0&proxy=ws://127.0.0.1:18090');
  if (tv) { await expect.poll(() => page.evaluate(() => window.padPolls)).toBeGreaterThan(0); await tap(page,9); }
  await page.getByLabel('Account number',{exact:true}).fill('1');
  await page.getByLabel('Password',{exact:true}).fill('mock');
  await page.getByRole('button',{name:'Log in'}).click();
  await page.getByRole('button',{name:/Trinity/}).click();
  await expect(page.locator('.game-menu-btn')).toBeAttached(); // A pad hides it: Options opens the menu.
}
/** Opens Settings with controller buttons only. */
async function openWithPad(page) {
  await expect(page.locator('.controller-hud')).toBeVisible();
  await tap(page,9);
  await select(page,'.game-menu-pane.open','Settings');
  const settings = page.locator('.settings-pane');
  await expect(settings).toBeVisible();
  return settings;
}
const selected = settings => settings.locator('.settings-row.selected');
const tab = (settings,name) => settings.getByRole('tab',{name,exact:true});
/** Nothing on the screen may show a scrollbar or be cut off sideways. */
async function fits(settings) {
  expect(await settings.evaluate(pane => [...pane.querySelectorAll('*')].filter(el => {
    const style = getComputedStyle(el);
    const scrolls = /auto|scroll/.test(style.overflowX + style.overflowY);
    return scrolls && el.offsetWidth - el.clientWidth > 12 || el.matches('.gp-label,.gp-hints,.gp-list,.gp-tabs button') && el.scrollWidth > el.clientWidth + 1
      || el.matches('.gp-button') && el.scrollHeight > el.clientHeight + 1;
  }).map(el => el.className + ': ' + el.textContent))).toEqual([]);
}

for (const [width, height] of [[1280,720], [1920,1080]]) {
  test('the controller alone reaches and changes every kind of setting at ' + width, async ({page}, info) => {
    test.setTimeout(180_000);
    await page.setViewportSize({width,height});
    await enterGame(page,true);
    const settings = await openWithPad(page);
    // The first setting is selected at once, with its explanation.
    await expect(tab(settings,'Gameplay')).toHaveAttribute('aria-selected','true');
    await expect(selected(settings)).toContainText('Fighting style');
    await expect(settings.locator('.settings-help')).toContainText('Full attack hits harder');
    await expect(settings.locator('.gp-hints')).toHaveText('L2R2Change○Back');
    await expect(page.locator('.tv-button-guide')).toBeHidden();
    await expect(settings.locator('.settings-tabs > :first-child')).toHaveText('L1');
    await expect(settings.locator('.settings-tabs > :last-child')).toHaveText('R1');
    await expect(selected(settings).locator('.settings-step')).toHaveText(['‹','›']);
    await fits(settings);
    await page.screenshot({path:info.outputPath('settings-gameplay-'+width+'.png')});
    await tap(page,15);
    await expect(selected(settings).locator('.settings-choice button:visible')).toHaveText('Full defense');
    await expect(settings.locator('.gp-hints')).toHaveText('L2R2Change△Reset○Back');
    await tap(page,3);
    await expect(selected(settings).locator('.settings-choice button:visible')).toHaveText('Balanced');
    await tapStick(page,13);
    const chase = settings.getByRole('switch',{name:'Chase opponent'});
    await tapStick(page,15);
    await expect(chase).toHaveAttribute('aria-checked','true');
    await tap(page,14);
    await expect(chase).toHaveAttribute('aria-checked','false');
    await tap(page,7);
    await expect(chase).toHaveAttribute('aria-checked','true');
    await tap(page,6);
    await expect(chase).toHaveAttribute('aria-checked','false');

    await tap(page,5);
    await expect(tab(settings,'Display')).toHaveAttribute('aria-selected','true');
    await expect(selected(settings)).toContainText('Interface size');
    await expect(settings.locator('.settings-group:visible')).toHaveText(['Size','Character stats','Screen','Lighting','Map and chat']);
    for (let i=0; i<16 && !(await selected(settings).textContent()).startsWith('Day and night'); i++) await tapStick(page,13);
    await expect(selected(settings)).toContainText('Day and night');
    await expect(settings.locator('.settings-help')).toContainText('Nights are dark');
    await tapStick(page,13);
    const brightness = settings.getByRole('slider',{name:'Brightness at night'});
    await expect(brightness).toHaveValue('20');
    await tap(page,15);
    await expect(brightness).toHaveValue('25');
    // Holding right goes on to the end and stays there.
    await press(page,15,true);
    await expect(brightness).toHaveValue('100',{timeout:15000});
    await press(page,15,false);
    await expect(selected(settings)).toContainText('Brightness at night');
    await tap(page,3);
    await expect(brightness).toHaveValue('20');
    await page.evaluate(() => document.fonts.ready);
    await fits(settings);
    await page.screenshot({path:info.outputPath('settings-display-'+width+'.png')});

    await tap(page,5);
    await expect(selected(settings)).toContainText('Play music');
    await page.screenshot({path:info.outputPath('settings-sound-'+width+'.png')});
    await tap(page,5);
    await expect(selected(settings)).toContainText('Calibrate controller');
    await fits(settings);
    await page.screenshot({path:info.outputPath('settings-advanced-'+width+'.png')});
    for (let i=0; i<5 && !(await selected(settings).textContent()).startsWith('Forget explored map'); i++) await tapStick(page,13);
    await expect(settings.locator('.gp-hints')).toHaveText('○Back✕Open');
    await tap(page,0);
    await expect(page.locator('.action-sheet')).toBeVisible();
    await page.screenshot({path:info.outputPath('settings-forget-map-'+width+'.png')});
    await tap(page,1);
    await expect(page.locator('.action-sheet')).toHaveCount(0);
    await expect(settings).toBeVisible();
    await tap(page,1);
    await expect(settings).toBeHidden();
    await expect(page.locator('.game-menu-pane.open')).toHaveCount(0);
  });
}

for (const [width, height] of [[1280,800], [390,844], [844,390]]) {
  test('Settings works with a mouse, a finger and a keyboard at ' + width, async ({page}, info) => {
    await page.setViewportSize({width,height});
    const fonts = [];
    page.on('request', request => {
      if (request.resourceType() === 'font') fonts.push(new URL(request.url()).origin);
    });
    await enterGame(page,false);
    await openMenu(page);
    await page.getByRole('button',{name:'Settings',exact:true}).click();
    const settings = page.locator('.settings-pane');
    await expect(settings).toBeVisible();
    await expect(tab(settings,'Gameplay')).toHaveAttribute('aria-selected','true');
    await expect(selected(settings)).toContainText('Fighting style');
    await expect(settings.getByRole('switch',{name:'Tap to walk'})).toBeVisible(); // Not there with a controller.
    await expect(settings.locator('.gp-key')).toHaveCount(0);
    for (const name of ['Gameplay','Sound','Advanced','Display']) { await tab(settings,name).click(); await fits(settings); }
    const skill = settings.locator('.settings-row',{hasText:'First skill'});
    await skill.getByRole('button',{name:'Next'}).click();
    await expect(skill.locator('.settings-choice button:visible')).toHaveText('Shielding');
    await expect(page.locator('.hud-facts span').first()).toContainText('Shield');
    await skill.getByRole('button',{name:'Previous'}).click();
    await expect(skill.locator('.settings-choice button:visible')).toHaveText('Fist');
    await expect(page.locator('.hud-facts span')).toHaveCount(3); // Fist, magic level and capacity from the start.
    const day = settings.getByRole('group',{name:'Day and night'});
    await chooseSetting(day,'Fixed');
    await expect(settings.getByRole('slider',{name:'Brightness',exact:true})).toBeVisible();
    await chooseSetting(day,'Follow the game');
    await expect(settings.getByRole('slider',{name:'Brightness at night'})).toBeVisible();
    await expect(settings.locator('.settings-help')).toContainText('Nights are dark');
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({path:info.outputPath('display-'+width+'x'+height+'.png')});
    expect(fonts.length).toBeGreaterThan(0);
    expect(new Set(fonts)).toEqual(new Set([new URL(page.url()).origin]));
    const minimap = settings.getByRole('switch',{name:'Minimap',exact:true});
    await settings.getByText('Minimap',{exact:true}).click(); // the name selects, it changes nothing
    await expect(minimap).toBeFocused();
    await expect(minimap).toHaveAttribute('aria-checked','true');
    await page.keyboard.press('ArrowLeft');
    await expect(minimap).toHaveAttribute('aria-checked','false');
    await page.keyboard.press('Space');
    await expect(minimap).toHaveAttribute('aria-checked','true');
    // Keys reach the tabs from the first setting.
    for (let i=0;i<16 && !await tab(settings,'Display').evaluate(el => el === document.activeElement);i++) await page.keyboard.press('ArrowUp');
    await expect(tab(settings,'Display')).toBeFocused();
    await page.keyboard.press('ArrowRight');
    await expect(tab(settings,'Sound')).toHaveAttribute('aria-selected','true');
    await page.keyboard.press('ArrowDown');
    await expect(settings.getByRole('switch',{name:'Play music'})).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(settings).toBeHidden();
  });
}

for (const pad of [false, true]) {
  test('Esc on a computer goes one step back on the Hotkeys page, and then closes it' + (pad ? ', also with a controller' : ''), async ({page}) => {
    await page.setViewportSize({width:1280,height:720});
    if (pad) await page.addInitScript(fakeController);
    await enterGame(page,false);
    const hotkeys = page.getByRole('dialog',{name:'Hotkeys',exact:true}), panel = page.locator('.pad-editor');
    if (pad) {
      await expect.poll(() => page.evaluate(() => window.padPolls)).toBeGreaterThan(0);
      await tap(page,13); // The first press only wakes the controller.
      await expect(page.locator('.controller-hud')).toBeVisible();
      await openHotkeys(page);
    } else {
      await page.locator('.game-menu-btn').click();
      await page.locator('.game-menu-pane').getByRole('button',{name:'Hotkeys',exact:true}).click();
      await page.getByRole('tab',{name:'Ring',exact:true}).click();
    }
    await expect(hotkeys).toBeVisible();
    await page.locator('.pad-spot').nth(2).click();
    await page.getByRole('button',{name:'Change…'}).click();
    await expect(page.getByRole('tab',{name:'Actions'})).toBeVisible();
    // Held: the keyboard repeats it, and it is still one step.
    for (let i=0;i<3;i++) await page.keyboard.down('Escape');
    await page.keyboard.up('Escape');
    await expect(page.getByRole('tab',{name:'Actions'})).toHaveCount(0);
    await expect(hotkeys).toBeVisible();
    // Also when the focus is outside, as a Mac's Safari leaves it after a click.
    await page.evaluate(() => document.activeElement.blur());
    await page.keyboard.press('Escape');
    await expect(panel).toHaveCount(0);
  });
}

for (const [width, height] of [[1280,720], [1920,1080]]) {
  test('the controller alone uses every screen behind Hotkeys at ' + width, async ({page}, info) => {
    test.setTimeout(360_000); // software rendering at 1920 takes over three minutes
    await page.setViewportSize({width,height});
    await enterGame(page,true);
    const shot = name => page.screenshot({path:info.outputPath(name+'-'+width+'.png')});
    const dialog = name => page.getByRole('dialog',{name,exact:true});
    /** One panel in front, inside the TV's 5% margins, with one line of hints and nothing cut off. */
    const inFront = async (name, hints) => {
      const panel = dialog(name);
      await expect(panel).toBeVisible();
      await page.evaluate(() => document.fonts.ready);
      const box = await panel.boundingBox();
      expect(box.x).toBeGreaterThanOrEqual(width*.05-1);
      expect(box.y).toBeGreaterThanOrEqual(height*.05-1);
      expect(box.x+box.width).toBeLessThanOrEqual(width*.95+1);
      expect(box.y+box.height).toBeLessThanOrEqual(height*.95+1);
      await fits(panel);
      await expect(page.locator('.tv-button-guide')).toBeHidden();
      await expect.poll(() => page.evaluate(() => [...document.querySelectorAll('.gp-hints')]
        .filter(el => el.getClientRects().length && getComputedStyle(el).visibility === 'visible').map(el => el.textContent))).toEqual(hints ? [hints] : []);
      return panel;
    };
    await openHotkeys(page);
    const HINTS = 'L1L2Hold: other sets○Back✕Change';
    const editor = await inFront('Hotkeys',HINTS);
    await shot('spells');
    await select(page,'.pad-hotkeys','Fix a wrong button');
    await inFront('Hotkeys','○Back✕Select');
    await expect(editor.getByRole('heading')).toHaveText('Controller');
    await shot('trouble');
    await select(page,'.pad-editor','Calibrate controller');
    await inFront('Calibrate controller',null);
    await expect(dialog('Calibrate controller')).toContainText('Press any button to start');
    await press(page,3); await press(page,3,false);
    await page.waitForTimeout(500); // it waits for a pad at rest first
    await expect(dialog('Calibrate controller')).toContainText('Press or fully move ✕');
    await shot('calibrate');
    // Select, back, four directions and Options, then select once more to finish.
    for (const [step,button] of [0,1,12,13,14,15,9].entries()) {
      await expect(dialog('Calibrate controller')).toContainText((step+1)+' of ');
      await press(page,button); await press(page,button,false);
      await expect(dialog('Calibrate controller')).toContainText((step+2)+' of ');
    }
    await press(page,0); await press(page,0,false);
    await expect(dialog('Calibrate controller')).toHaveCount(0);
    await expect(editor.getByRole('button',{name:'Calibrate controller'})).toBeFocused();
    await select(page,'.pad-editor','Restore standard controls');
    await tap(page,1);
    await select(page,'.pad-hotkeys','Test the buttons');
    await press(page,4); await press(page,15);
    const tester = await inFront('Test buttons','Options○together: Close');
    await expect(tester.locator('.down')).toHaveText(['L1','D-pad right']);
    await shot('tester');
    await press(page,4,false); await press(page,15,false);
    await press(page,9); await tap(page,1); await press(page,9,false);
    await expect(tester).toHaveCount(0);
    await expect(editor.getByRole('button',{name:'Test the buttons'})).toBeFocused();
    await press(page,4);
    await select(page,'[data-pad-dialog]','L1 + ✕: Loot nearby');
    await press(page,4,false);
    await expect(editor.getByRole('heading')).toHaveText('Hotkey for L1 + ✕');
    await openGroup(page,'Conjure');
    for (let i=0;i<8;i++) await tapStick(page,13);
    await expect(editor.locator('.pad-choices')).toHaveClass(/more-above.*more-below|more-below.*more-above/);
    await inFront('Hotkeys','L1R1Group○Back✕Select');
    await shot('spell-picker');
    await tap(page,1);
    await press(page,4); await press(page,4,false); // The changed set stays until another one was held.
    await select(page,'[data-pad-dialog]','Right stick: Look around');
    await inFront('Hotkeys','○Back✕Select');
    await shot('stick-bindings');
    await tap(page,1); await tap(page,1);
    await expect(editor).toHaveCount(0);

    await openPhrases(page);
    await inFront('Quick phrases','○Back✕Select');
    await shot('phrases');
    await select(page,'[data-pad-dialog]','Phrase text');
    const keyboard = await inFront('Phrase text',''); // Its buttons stand on the keys.
    await expect(keyboard.locator('.gp-key')).toHaveText(['□','△','L1','L2','R1','○']);
    await tap(page,0); await tap(page,5); await tap(page,0);
    await expect(keyboard.locator('output')).toHaveText('1 1');
    await tap(page,2);
    await expect(keyboard.locator('output')).toHaveText('1 ');
    await shot('keyboard');
    await tap(page,9);
    await expect(keyboard).toHaveCount(0);
    await expect(dialog('Quick phrases').locator('input')).toHaveValue('1 ');
    await tap(page,1);
    await expect(dialog('Quick phrases')).toHaveCount(0);
  });
}

test('a lost controller leaves Settings on a setting that still exists', async ({page}) => {
  await page.setViewportSize({width:1280,height:720});
  await enterGame(page,true);
  const settings = await openWithPad(page);
  await expect(selected(settings)).toContainText('Fighting style'); // Only there while a controller plays.
  await page.evaluate(() => { window.testPad.connected = false; });
  const recover = page.getByRole('button',{name:'Continue without controller'});
  await expect(recover).toBeFocused();
  await recover.click();
  await expect(selected(settings)).toHaveCount(1);
  await expect(selected(settings)).toBeVisible();
  const first = await selected(settings).innerText();
  await page.keyboard.press('ArrowDown'); // the remote goes on from there
  await expect(selected(settings)).not.toHaveText(first);
});

test('every explanation fits its two lines on the TV and at each interface size', async ({page}, info) => {
  test.setTimeout(180_000);
  await page.setViewportSize({width:1280,height:720});
  await enterGame(page,true);
  const settings = await openWithPad(page);
  const help = settings.locator('.settings-help');
  for (const size of ['tv','small','medium','large']) {
    await page.evaluate(size => { if (size !== 'tv') document.documentElement.dataset.uiSize = size; }, size);
    const seen = new Set();
    for (const section of ['Gameplay','Display','Sound','Advanced']) {
      await expect(tab(settings,section)).toHaveAttribute('aria-selected','true');
      const rows = await settings.locator('.settings-row:visible').count();
      for (let i=0;i<rows;i++) {
        const {name,text,over} = await help.evaluate(el => ({text:el.textContent, over:el.scrollHeight-el.clientHeight,
          name:document.querySelector('.settings-row.selected .gp-label').textContent}));
        expect.soft(over, size + ': ' + text).toBeLessThanOrEqual(1);
        if (text) seen.add(name);
        if (name === 'Fighting style') await page.screenshot({path:info.outputPath('help-'+size+'.png')});
        await tapStick(page,13);
      }
      await tap(page,5);
    }
    expect(seen.size).toBeGreaterThan(8);
  }
});

test('a pad calibrated without shoulder buttons reaches every section with the D-pad', async ({page}) => {
  await page.setViewportSize({width:1280,height:720});
  await enterGame(page,true);
  await page.evaluate(async () => {
    const {saveProfile, standardProfile} = await import('/src/lib/gamepad/device.ts');
    saveProfile(window.testPad.id, {...standardProfile(), l1:null, r1:null, l2:null, r2:null, triangle:null});
  });
  await enterGame(page,true);
  const settings = await openWithPad(page);
  await expect(settings.locator('.settings-tabs .gp-key')).toHaveCount(0);
  await expect(selected(settings).locator('.settings-step')).toHaveText(['‹','›']);
  await tapStick(page,12);
  await expect(tab(settings,'Gameplay')).toBeFocused();
  for (const name of ['Display','Sound']) { await tapStick(page,15); await expect(tab(settings,name)).toBeFocused(); }
  await tapStick(page,13);
  await expect(selected(settings).locator(':focus')).toHaveCount(1);
  await settings.locator('.gp-hints').getByText('Back').click(); // The TV remote's pointer presses the hint.
  await expect(settings).toBeHidden();
});

test('the text keyboard is usable on a screen lower than itself', async ({page}, info) => {
  await page.setViewportSize({width:844,height:390});
  await page.addInitScript(fakeController);
  await page.goto('/play.html?tv=1&autologin=0');
  await expect.poll(() => page.evaluate(() => window.padPolls)).toBeGreaterThan(2);
  await tap(page,9);
  await expect(page.getByRole('button',{name:'Edit Account number'})).toBeFocused();
  await tap(page,13); await tap(page,0);
  const keyboard = page.getByRole('dialog',{name:'Password'});
  await expect(keyboard).toBeVisible();
  await expect(keyboard.locator('button:focus')).toHaveText('1');
  await expect(keyboard.locator('button:focus')).toBeInViewport({ratio:.99});
  for (let i=0;i<5;i++) await tapStick(page,13); // Down to the last row.
  await expect(keyboard.locator('.pad-key-actions button:focus')).toBeInViewport({ratio:.99});
  expect(await keyboard.evaluate(el => el.offsetWidth - el.clientWidth)).toBeLessThanOrEqual(4);
  for (const [width,height] of [[844,390],[390,844]]) {
    await page.setViewportSize({width,height});
    await page.screenshot({path:info.outputPath('keyboard-'+width+'.png')});
    expect(await keyboard.locator('button').evaluateAll(keys => keys.filter(key => {
      const words = document.createRange();
      words.selectNodeContents(key);
      return words.getBoundingClientRect().width > key.clientWidth;
    }).map(key => key.textContent))).toEqual([]);
  }
});

for (const width of [390,320]) {
  test('a phone with a controller keeps names and spell slots readable at ' + width, async ({page}, info) => {
    await page.setViewportSize({width,height:844});
    await page.addInitScript(fakeController);
    for (const [filename, body] of Object.entries(mockAssets)) await page.route('**/assets/760/' + filename, route => route.fulfill({body}));
    await page.goto('/play.html?gamepad=1&autologin=0&telemetry=0&proxy=ws://127.0.0.1:18090');
    await expect.poll(() => page.evaluate(() => window.padPolls)).toBeGreaterThan(0);
    await tap(page,9);
    await page.getByLabel('Account number',{exact:true}).fill('1');
    await page.getByLabel('Password',{exact:true}).fill('mock');
    await page.getByRole('button',{name:'Log in'}).click();
    await page.getByRole('button',{name:/Trinity/}).click();
    await expect(page.locator('.game-menu-btn')).toBeAttached();
    // A full report has the longest count next to its name.
    await page.evaluate(async () => { const {recordUnhandledOpcode} = await import('/src/lib/diagnostics.ts'); for (let i=0;i<64;i++) recordUnhandledOpcode(i); });
    await tap(page,9);
    await select(page,'.game-menu-pane.open','Settings');
    const settings = page.locator('.settings-pane');
    await expect(settings).toBeVisible();
    const narrow = () => settings.locator('.settings-row:visible .gp-label').evaluateAll(all => all.filter(el => el.clientWidth < 110 || el.scrollWidth > el.clientWidth + 1).map(el => el.textContent));
    for (let i=0;i<6;i++) { expect(await narrow()).toEqual([]); 
      const off = await settings.locator('[role=tab][aria-selected=true]').evaluate(el => { const box = el.getBoundingClientRect(); return Math.max(-box.left, box.right - innerWidth); });
      expect(off).toBeLessThanOrEqual(0);
      await page.screenshot({path:info.outputPath('settings-pad-'+width+'-'+i+'.png')}); await tap(page,5); }
    await tap(page,1);
    await tap(page,9);
    await select(page,'.game-menu-pane.open','Hotkeys');
    const slot = page.locator('.pad-spot').first();
    await expect(slot).toBeVisible();
    expect((await slot.boundingBox()).width).toBeGreaterThan(75);
    await page.screenshot({path:info.outputPath('spells-pad-'+width+'.png')});
    await slot.click();
    const picker = page.locator('.pad-editor');
    await expect(picker.getByRole('tab')).toHaveCount(7);
    for (const name of ['Attack','Healing','Support','Conjure','Items','Actions','Custom']) {
      const group = tab(picker,name);
      await expect(group).toBeInViewport({ratio:.99});
      await group.click();
      await expect(group).toHaveAttribute('aria-selected','true');
    }
  });
}
