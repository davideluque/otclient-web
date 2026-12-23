// @vitest-environment happy-dom

import { afterEach, describe, expect, it } from 'vitest';
import { createSettingsPane, type ExplainedSettingsEntry, type SettingsEntry } from '../lib/settingsPane';
import { createGameMenu, type ExplainedMenuItem } from '../lib/gameMenu';
import { defaultGestures } from '../lib/gamepad/gestures';
import { classicSticksHint, leaveLootHint } from '../lib/controllerHints';

afterEach(() => document.body.replaceChildren());

// Settings as a TV player sees it: Combat first, then Display with every kind of row.
function setup() {
  const state = {chase:false, secure:true, stance:2, minimap:true, size:2, darkness:10, opened:0};
  const entries: SettingsEntry[] = [
    {kind:'toggle',section:'Combat',label:'Chase opponent',defaultValue:false,get:()=>state.chase,set:v=>{state.chase=v;}},
    {kind:'toggle',section:'Combat',label:'Secure mode',defaultValue:true,get:()=>state.secure,set:v=>{state.secure=v;}},
    {kind:'choice',section:'Combat',label:'Fight stance',defaultValue:2,
      options:[{value:1,label:'Offensive'},{value:2,label:'Balanced'},{value:3,label:'Defensive'}],
      get:()=>state.stance,set:v=>{state.stance=v;}},
    {kind:'toggle',section:'Display',label:'Minimap',defaultValue:true,get:()=>state.minimap,set:v=>{state.minimap=v;}},
    {kind:'choice',section:'Display',label:'Text size',defaultValue:2,
      options:[{value:1,label:'Small'},{value:2,label:'Medium'},{value:3,label:'Large'}],
      get:()=>state.size,set:v=>{state.size=v;}},
    {kind:'slider',section:'Display',label:'Night darkness',defaultValue:100,min:0,max:100,step:5,
      get:()=>state.darkness,set:v=>{state.darkness=v;}},
    {kind:'action',section:'Display',label:'Forget explored map',run:()=>{state.opened++;}},
    {kind:'toggle',section:'Advanced',label:'Show metrics',defaultValue:false,get:()=>false,set:()=>{}},
  ];
  const pane = createSettingsPane(entries);
  // The controller names its buttons before the first legend.
  pane.el.dispatchEvent(new CustomEvent('settings-controller',{detail:{activate:'✕', back:'○', previous:'L1', next:'R1', reset:'△'}}));
  const pad = (action: string, repeat = false) =>
    pane.el.dispatchEvent(new CustomEvent('settings-input',{detail:{action,pad:true,repeat}}));
  const key = (name: string, repeat = false) =>
    document.activeElement?.dispatchEvent(new KeyboardEvent('keydown',{key:name,bubbles:true,repeat}));
  const tab = (name: string) => pane.el.querySelector<HTMLElement>(`[role=tab]:not([hidden])[aria-selected=true]`)?.textContent === name;
  const focusedTab = () => document.activeElement?.getAttribute('role') === 'tab' ? document.activeElement.textContent : null;
  const row = () => document.activeElement?.closest('.settings-row')?.querySelector('[aria-label]')?.getAttribute('aria-label')
    ?? document.activeElement?.closest('.settings-row')?.textContent ?? null;
  return {pane, state, pad, key, tab, focusedTab, row};
}

describe('Settings navigation with a controller', () => {
  it('opens on the section list at the first section, previewing it', () => {
    const {pane, pad, focusedTab, tab} = setup();
    pane.open();
    expect(focusedTab()).toBe('Combat');
    expect(tab('Combat')).toBe(true);
    expect(pane.el.querySelector('h2')?.textContent).toBe('Combat');
    expect(pane.el.dataset.focus).toBe('sections');
    pad('down'); // the legend appears once the controller is used
    expect(pane.el.querySelector('.settings-legend')?.textContent).toBe('→✕OpenL1R1Section○Close');
  });

  it('moves between sections with up and down, and the panel follows', () => {
    const {pane, pad, focusedTab, tab} = setup();
    pane.open();
    pad('down');
    expect(focusedTab()).toBe('Display');
    expect(tab('Display')).toBe(true);
    pad('down'); pad('down');
    expect(focusedTab()).toBe('Combat');
    pad('up');
    expect(focusedTab()).toBe('Advanced');
  });

  it('enters a section with right or ✕ and closes with ○ from the list', () => {
    const {pane, pad, row, focusedTab} = setup();
    pane.open();
    pad('right');
    expect(row()).toBe('Chase opponent');
    expect(pane.el.dataset.focus).toBe('options');
    pad('back');
    expect(focusedTab()).toBe('Combat');
    pad('activate');
    expect(row()).toBe('Chase opponent');
    pad('back');
    pad('back');
    expect(pane.el.classList.contains('open')).toBe(false);
  });

  it('left on a switch or action row returns to the list without changing anything', () => {
    const {pane, pad, row, focusedTab, state} = setup();
    pane.open();
    pad('right');
    pad('down');
    expect(row()).toBe('Secure mode');
    pad('left');
    expect(focusedTab()).toBe('Combat');
    expect(state.secure).toBe(true);
    pad('down');
    pad('right');
    for (let i = 0; i < 3; i++) pad('down');
    expect(row()).toContain('Forget explored map');
    pad('left');
    expect(focusedTab()).toBe('Display');
    expect(state.opened).toBe(0);
    expect(pane.el.querySelector('.settings-legend')?.textContent).toContain('→✕Open');
  });

  it('going back in lands on the row you left, during the same visit only', () => {
    const {pane, pad, row, focusedTab} = setup();
    pane.open();
    pad('right');
    pad('down');
    pad('back');
    pad('right');
    expect(row()).toBe('Secure mode');
    pad('left');
    pad('down'); // Display, then back up to Combat
    pad('up');
    pad('right');
    expect(row()).toBe('Secure mode');
    pad('back'); pad('back');
    pane.open();
    expect(focusedTab()).toBe('Combat');
    pad('right');
    expect(row()).toBe('Chase opponent');
  });

  it('left and right step through a choice, and left on the first option returns to the list', () => {
    const {pane, pad, focusedTab, state} = setup();
    pane.open();
    pad('right');
    pad('down'); pad('down');
    pad('right');
    expect(state.stance).toBe(3);
    pad('right'); // stops at the last option instead of wrapping
    expect(state.stance).toBe(3);
    pad('left'); pad('left');
    expect(state.stance).toBe(1);
    expect(document.activeElement?.textContent).toBe('Offensive');
    pad('left', true); // still held: stays on the first option
    expect(document.activeElement?.textContent).toBe('Offensive');
    pad('left');
    expect(focusedTab()).toBe('Combat');
    expect(state.stance).toBe(1);
    pad('right');
    expect(document.activeElement?.textContent).toBe('Offensive');
    pad('activate');
    expect(state.stance).toBe(2);
  });

  it('holding left on a slider stops at the minimum; a new press returns to the list', () => {
    const {pane, pad, row, focusedTab, state} = setup();
    pane.open();
    pad('down'); pad('right');
    pad('down'); pad('down');
    expect(row()).toBe('Night darkness');
    expect(pane.el.querySelector('.settings-legend')?.textContent).toContain('←→Adjust');
    pad('left'); pad('left', true);
    expect(state.darkness).toBe(0);
    for (let i = 0; i < 5; i++) pad('left', true);
    expect(state.darkness).toBe(0);
    expect(row()).toBe('Night darkness');
    pad('left');
    expect(focusedTab()).toBe('Display');
    expect(state.darkness).toBe(0);
  });

  it('quick repeated presses reach the minimum, then the next press returns', () => {
    const {pane, pad, focusedTab, state} = setup();
    state.darkness = 10;
    pane.open();
    pad('down'); pad('right'); pad('down'); pad('down');
    pad('left'); pad('left');
    expect(state.darkness).toBe(0);
    expect(focusedTab()).toBe(null);
    pad('left');
    expect(focusedTab()).toBe('Display');
    pad('left'); // left on the list does nothing
    expect(focusedTab()).toBe('Display');
  });

  it('○ from any row returns to the list on the section it came from', () => {
    const {pane, pad, focusedTab, state} = setup();
    pane.open();
    pad('down'); pad('right'); pad('down');
    pad('back');
    expect(focusedTab()).toBe('Display');
    expect(state.size).toBe(2);
  });

  it('L1 / R1 switch sections from the list and from a row', () => {
    const {pane, pad, row, focusedTab} = setup();
    pane.open();
    pad('next');
    expect(focusedTab()).toBe('Display');
    pad('right');
    pad('next');
    expect(row()).toBe('Show metrics');
    pad('previous');
    expect(row()).toBe('Minimap');
  });
});

describe('Settings navigation with arrow keys', () => {
  it('follows the same table, including a held left on a slider', () => {
    const {pane, key, row, focusedTab, state} = setup();
    pane.open();
    key('ArrowDown');
    expect(focusedTab()).toBe('Display');
    key('ArrowRight');
    expect(row()).toBe('Minimap');
    key('ArrowLeft');
    expect(focusedTab()).toBe('Display');
    expect(state.minimap).toBe(true);
    key('Enter');
    key('ArrowDown'); key('ArrowDown');
    key('ArrowLeft'); key('ArrowLeft', true); key('ArrowLeft', true);
    expect(state.darkness).toBe(0);
    expect(row()).toBe('Night darkness');
    key('ArrowLeft');
    expect(focusedTab()).toBe('Display');
    key('Escape');
    expect(pane.el.classList.contains('open')).toBe(false);
  });
});

describe('Settings on a phone', () => {
  it('moves between tabs with left and right when the sections are a row of tabs', () => {
    const {pane, key, row, focusedTab} = setup();
    const tabs = Array.from(pane.el.querySelectorAll<HTMLElement>('[role=tab]'));
    tabs.forEach((tab, i) => {
      tab.getBoundingClientRect = () => ({top:0, bottom:44, left:i * 100, right:i * 100 + 90, height:44, width:90, x:i * 100, y:0} as DOMRect);
    });
    pane.open();
    key('ArrowRight');
    expect(focusedTab()).toBe('Display');
    key('ArrowLeft');
    expect(focusedTab()).toBe('Combat');
    key('ArrowDown');
    expect(row()).toBe('Chase opponent');
  });
});

describe('Settings explanations', () => {
  it('shows the focused option\'s hint in the help strip and under the row', () => {
    let follow = true;
    const pane = createSettingsPane([
      {kind:'toggle',section:'Display',label:'Minimap',obvious:true,defaultValue:true,get:()=>true,set:()=>{}},
      {kind:'choice',section:'Display',label:'Day and night',defaultValue:1,
        options:[{value:1,label:'Follow the game'},{value:0,label:'Fixed'}],
        getHint:()=>follow ? 'Nights get dark.' : 'Always the same.',
        get:()=>follow ? 1 : 0,set:v=>{follow = v === 1;}},
    ]);
    const pad = (action: string) => pane.el.dispatchEvent(new CustomEvent('settings-input',{detail:{action,pad:true}}));
    pane.open();
    const help = pane.el.querySelector('.settings-help')!;
    expect(help.textContent).toBe('');
    pad('right');
    expect(help.textContent).toBe('');
    pad('down');
    expect(help.textContent).toBe('Nights get dark.');
    pad('right');
    expect(help.textContent).toBe('Always the same.');
    const rows = pane.el.querySelectorAll<HTMLElement>('.settings-row .hint');
    expect(rows[0].hidden).toBe(true);
    expect(rows[1].textContent).toBe('Always the same.');
  });

  it('requires every option the game shows to explain itself or be marked obvious', () => {
    const explained: ExplainedSettingsEntry[] = [
      {kind:'toggle',section:'Display',label:'Minimap',obvious:true,defaultValue:true,get:()=>true,set:()=>{}},
      {kind:'toggle',section:'Combat',label:'Chase opponent',hint:'Walks after the monster.',defaultValue:false,get:()=>false,set:()=>{}},
      // @ts-expect-error an option with no hint and no obvious mark is refused by tsc
      {kind:'toggle',section:'Combat',label:'Mystery',defaultValue:false,get:()=>false,set:()=>{}},
    ];
    const menu: ExplainedMenuItem[] = [
      {label:'VIP',hint:'Your friends list.',onSelect:()=>{}},
      {label:'Chat',obvious:true,onSelect:()=>{}},
      // @ts-expect-error the same holds for game menu entries
      {label:'Mystery',onSelect:()=>{}},
    ];
    expect(explained).toHaveLength(3);
    expect(menu).toHaveLength(3);
  });

  it('shows menu hints under the label while the entry keeps its name', () => {
    const menu = createGameMenu([{label:'VIP',hint:'Your friends list: see who is online.',onSelect:()=>{}},{label:'Chat',onSelect:()=>{}}]);
    const [vip, chat] = Array.from(menu.el.querySelectorAll<HTMLButtonElement>('.game-menu-pane button'));
    expect(vip.getAttribute('aria-label')).toBe('VIP');
    expect(vip.querySelector('.game-menu-hint')?.textContent).toBe('Your friends list: see who is online.');
    expect(chat.querySelector('.game-menu-hint')).toBeNull();
    expect(chat.textContent).toBe('Chat');
  });

  it('describes Classic sticks the way defaultGestures binds both states', () => {
    const words: Record<string,string> = {
      'action:next':'targets', 'action:stop':'stops attacking', 'action:interact':'uses what is in front of you',
    };
    const hint = classicSticksHint(button => button.toUpperCase());
    const [off, on] = hint.split('On:');
    for (const [part, classic] of [[on, true], [off, false]] as const) {
      const gestures = defaultGestures(classic);
      expect(part).toContain('R3 ' + words[gestures.r3.press]);
      expect(part).toContain('L3 ' + words[gestures.l3.press]);
    }
    // Turning it on takes interaction off R3.
    expect(defaultGestures(true).r3.press).not.toBe('action:interact');
    expect(on).toContain('R3 no longer opens doors');
    expect(classicSticksHint(button => button === 'r3' ? 'RS' : 'LS')).toContain('On: RS targets and LS stops attacking');
    expect(leaveLootHint(button => ({cross:'A', circle:'B'})[button as 'cross'])).toBe('If you are hit while looting, A and B go back to casting spells.');
  });
});

it('dims the other side only for buttons and keys, not for a mouse or finger', () => {
  const {pane, pad} = setup();
  pane.open();
  expect(pane.el.dataset.focus).toBe('sections');
  pane.el.dispatchEvent(new Event('pointerdown'));
  expect(pane.el.dataset.focus).toBe('');
  pad('right');
  expect(pane.el.dataset.focus).toBe('options');
});

it('keeps the legend\'s space when a mouse takes over, so a press and its release hit the same row', () => {
  const {pane, pad} = setup();
  pane.open();
  const legend = pane.el.querySelector<HTMLElement>('.settings-legend')!;
  expect(legend.hidden).toBe(true);
  pad('right');
  expect(legend.hidden).toBe(false);
  expect(legend.style.visibility).toBe('');
  pane.el.dispatchEvent(new Event('pointerdown'));
  expect(legend.hidden).toBe(false);
  expect(legend.style.visibility).toBe('hidden');
});
