// @vitest-environment happy-dom

import { afterEach, describe, expect, it, vi } from 'vitest';
import { createSettingsPane, type ExplainedSettingsEntry, type SettingsEntry } from '../lib/settingsPane';
import { defaultGestures } from '../lib/gamepad/gestures';
import { buttonName } from '../lib/gamepad/buttonNames';
import { stickTargetHint, stopLootingHint } from '../lib/controllerHints';
import { namedText, type PadInput, type PadInputDetail } from '../lib/ui/gamePanel';

const PS = (button: Parameters<typeof buttonName>[0]) => buttonName(button, 'playstation');
const root = document.documentElement;
afterEach(() => { document.body.replaceChildren(); root.classList.remove('pad-input'); });

// Settings as a TV player sees it: Combat first, then Display with every kind of row.
function setup() {
  root.classList.add('pad-input');
  const state = {chase:false, secure:true, stance:2, minimap:true, size:2, darkness:10, opened:0};
  const entries: SettingsEntry[] = [
    {kind:'toggle',section:'Combat',label:'Chase opponent',hint:'Walks after the monster.',defaultValue:false,get:()=>state.chase,set:v=>{state.chase=v;}},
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
  const pane = createSettingsPane(entries, document.body, {buttonName: () => PS});
  const pad = (input: PadInput, repeat = false) =>
    pane.el.dispatchEvent(new CustomEvent<PadInputDetail>('pad-input',{cancelable:true,detail:{input,repeat}}));
  const key = (name: string, repeat = false) =>
    document.activeElement?.dispatchEvent(new KeyboardEvent('keydown',{key:name,bubbles:true,repeat}));
  const tab = () => pane.el.querySelector('[role=tab][aria-selected=true]')?.textContent;
  const selected = () => Array.from(pane.el.querySelectorAll('.settings-row.selected:not([hidden]) .gp-label')).map(el => el.textContent);
  const focusedRow = () => document.activeElement?.closest('.settings-row')?.querySelector('.gp-label')?.textContent ?? null;
  const hints = () => pane.el.querySelector('.gp-hints')?.textContent;
  return {pane, state, pad, key, tab, selected, focusedRow, hints};
}

describe('Settings with a controller', () => {
  it('shows a fact in its own section only, and never selects it', () => {
    root.classList.add('pad-input');
    const entries: SettingsEntry[] = (['Display','Sound'] as const).map(section =>
      ({kind:'toggle',section,label:section + ' on',defaultValue:true,get:()=>true,set:()=>{}}));
    const pane = createSettingsPane(entries, document.body, {facts:[{section:'Sound',text:() => 'No music'}]});
    const press = (input: PadInput) => pane.el.dispatchEvent(new CustomEvent('pad-input',{cancelable:true,detail:{input,repeat:false}}));
    const fact = pane.el.querySelector<HTMLElement>('.settings-fact')!;
    pane.open();
    expect(fact.hidden).toBe(true);
    press('r1');
    expect(fact.hidden).toBe(false);
    press('up');
    expect(document.activeElement?.closest('.settings-row')?.textContent).toContain('Sound on');
    pane.destroy();
  });

  it('opens with the first setting selected and its explanation at the bottom', () => {
    const {pane, tab, selected, focusedRow} = setup();
    pane.open();
    expect(tab()).toBe('Combat');
    expect(selected()).toEqual(['Chase opponent']);
    expect(focusedRow()).toBe('Chase opponent');
    expect(pane.el.querySelector('.settings-help')?.textContent).toBe('Walks after the monster.');
  });

  it('draws the tab buttons at the ends and the change buttons on the selected row only, never again below', () => {
    const {pane, pad, hints} = setup();
    pane.open();
    const tabs = pane.el.querySelector('.settings-tabs')!;
    expect(tabs.firstElementChild?.textContent).toBe('L1');
    expect(tabs.lastElementChild?.textContent).toBe('R1');
    pad('down');
    const steps = () => Array.from(pane.el.querySelectorAll('.settings-step'));
    expect(steps().map(step => step.textContent)).toEqual(['L2', 'R2']);
    expect(steps().every(step => step.closest('.settings-row.selected'))).toBe(true);
    expect(hints()).toBe('○Back');
  });

  it('moves between settings with up and down, going round on a new press only', () => {
    const {pane, pad, selected} = setup();
    pane.open();
    pad('down'); pad('down');
    expect(selected()).toEqual(['Fight stance']);
    pad('down',true);
    expect(selected()).toEqual(['Fight stance']);
    pad('down');
    expect(selected()).toEqual(['Chase opponent']);
    pad('up');
    expect(selected()).toEqual(['Fight stance']);
  });

  it('turns a switch off with L2 or left and on with R2 or right', () => {
    const {pane, pad, state} = setup();
    pane.open();
    pad('l2');
    expect(state.chase).toBe(false);
    pad('r2');
    expect(state.chase).toBe(true);
    pad('right');
    expect(state.chase).toBe(true);
    pad('left');
    expect(state.chase).toBe(false);
    pad('activate');
    expect(state.chase).toBe(true);
    pad('activate',true); // a held button does not flicker
    expect(state.chase).toBe(true);
  });

  it('steps through a choice, going round on a new press only', () => {
    const {pane, pad, state} = setup();
    pane.open();
    pad('down'); pad('down');
    pad('r2');
    expect(state.stance).toBe(3);
    expect(document.activeElement?.textContent).toBe('Defensive');
    pad('r2',true);
    expect(state.stance).toBe(3);
    pad('r2');
    expect(state.stance).toBe(1);
    pad('l2');
    expect(state.stance).toBe(3);
    pad('activate');
    expect(state.stance).toBe(1);
  });

  it('moves a slider and stops at its ends', () => {
    const {pane, pad, state, focusedRow} = setup();
    pane.open();
    pad('r1'); pad('up'); pad('up');
    expect(focusedRow()).toBe('Night darkness');
    pad('l2'); pad('l2',true); pad('l2',true); pad('l2');
    expect(state.darkness).toBe(0);
    pad('right');
    expect(state.darkness).toBe(5);
    expect(focusedRow()).toBe('Night darkness');
  });

  it('runs an action with ✕ only', () => {
    const {pane, pad, state, hints} = setup();
    pane.open();
    pad('r1'); pad('up');
    expect(hints()).toBe('✕Open○Back');
    pad('left'); pad('r2');
    expect(state.opened).toBe(0);
    pad('activate');
    expect(state.opened).toBe(1);
  });

  it('offers △ only while the setting is not at its default', () => {
    const {pane, pad, state, hints} = setup();
    pane.open();
    pad('r2');
    expect(hints()).toBe('△Reset○Back');
    pad('triangle');
    expect(state.chase).toBe(false);
    expect(hints()).toBe('○Back');
  });

  it('changes the tab with L1 and R1 and remembers the row during one visit', () => {
    const {pane, pad, tab, selected} = setup();
    pane.open();
    pad('down');
    pad('r1');
    expect(tab()).toBe('Display');
    expect(selected()).toEqual(['Minimap']);
    pad('l1');
    expect(selected()).toEqual(['Secure mode']);
    pad('l1');
    expect(tab()).toBe('Advanced');
    pad('back');
    pane.open();
    expect(tab()).toBe('Combat');
    expect(selected()).toEqual(['Chase opponent']);
  });

  it('closes with one press of ○', () => {
    const {pane, pad} = setup();
    pane.open();
    pad('down');
    pad('back');
    expect(pane.el.classList.contains('open')).toBe(false);
  });
});

describe('Settings with arrow keys', () => {
  it('reaches the tabs from the first setting, since keys have no shoulder buttons', () => {
    const {pane, key, tab, focusedRow, state} = setup();
    pane.open();
    key('ArrowUp');
    expect(document.activeElement?.getAttribute('role')).toBe('tab');
    key('ArrowRight');
    expect(tab()).toBe('Display');
    key('ArrowDown');
    expect(focusedRow()).toBe('Minimap');
    key('ArrowLeft');
    expect(state.minimap).toBe(false);
    key('Enter');
    expect(state.minimap).toBe(true);
    key('ArrowDown'); key('ArrowDown');
    key('ArrowLeft'); key('ArrowLeft',true); key('ArrowLeft',true);
    expect(state.darkness).toBe(0);
    key('Escape');
    expect(pane.el.classList.contains('open')).toBe(false);
  });
});

describe('Settings with a mouse', () => {
  it('shows every choice, no button names, and follows the pointer', () => {
    const {pane, state, selected, hints} = setup();
    root.classList.remove('pad-input');
    pane.open();
    expect(pane.el.querySelector('.gp-key')).toBeNull();
    expect(hints()).toBe('');
    const option = Array.from(pane.el.querySelectorAll<HTMLElement>('.settings-choice button')).find(b => b.textContent === 'Offensive')!;
    option.focus();
    option.click();
    expect(state.stance).toBe(1);
    expect(selected()).toEqual(['Fight stance']);
  });

  it('selects the row whose switch is clicked, also in a browser that does not focus it', () => {
    const {pane, state, selected} = setup();
    root.classList.remove('pad-input');
    pane.open();
    pane.el.querySelectorAll<HTMLElement>('.settings-row [role=switch]')[1].click();
    expect(state.secure).toBe(false);
    expect(selected()).toEqual(['Secure mode']);
  });

  it('steps on when a pointer on a TV presses the value or its buttons', () => {
    const {pane, pad, state} = setup();
    pane.open();
    pad('down'); pad('down');
    pane.el.querySelector<HTMLElement>('.settings-step.more')!.click();
    expect(state.stance).toBe(3);
    pane.el.querySelector<HTMLElement>('.settings-choice [aria-pressed=true]')!
      .dispatchEvent(new MouseEvent('click',{bubbles:true,detail:1}));
    expect(state.stance).toBe(1);
  });

  it('swaps the button names when the pad is put down', async () => {
    const {pane} = setup();
    pane.open();
    expect(pane.el.querySelectorAll('.gp-key').length).toBeGreaterThan(0);
    root.classList.remove('pad-input');
    await vi.waitFor(() => expect(pane.el.querySelector('.gp-key')).toBeNull());
  });
});

describe('Settings explanations', () => {
  it('follows the value of the selected setting and draws the buttons it names', () => {
    let follow = true;
    root.classList.add('pad-input');
    const pane = createSettingsPane([
      {kind:'choice',section:'Display',label:'{r3} decides',defaultValue:1,
        options:[{value:1,label:'Follow the game'},{value:0,label:'Fixed'}],
        getHint:()=>follow ? 'Nights get dark.' : 'Press {circle} to leave.',
        get:()=>follow ? 1 : 0,set:v=>{follow = v === 1;}},
    ], document.body, {buttonName: () => PS});
    pane.open();
    const help = pane.el.querySelector('.settings-help')!;
    expect(pane.el.querySelector('.gp-label')?.textContent).toBe('R3 decides');
    expect(help.textContent).toBe('Nights get dark.');
    pane.el.dispatchEvent(new CustomEvent<PadInputDetail>('pad-input',{cancelable:true,detail:{input:'r2',repeat:false}}));
    expect(help.textContent).toBe('Press ○ to leave.');
    expect(help.querySelector('.gp-key')?.textContent).toBe('○');
  });

  it('requires every option the game shows to explain itself or be marked obvious', () => {
    const explained: ExplainedSettingsEntry[] = [
      {kind:'toggle',section:'Display',label:'Minimap',obvious:true,defaultValue:true,get:()=>true,set:()=>{}},
      {kind:'toggle',section:'Combat',label:'Chase opponent',hint:'Walks after the monster.',defaultValue:false,get:()=>false,set:()=>{}},
      // @ts-expect-error an option with no hint and no obvious mark is refused by tsc
      {kind:'toggle',section:'Combat',label:'Mystery',defaultValue:false,get:()=>false,set:()=>{}},
    ];
    expect(explained).toHaveLength(3);
  });

  it('describes "R3 picks the target" the way defaultGestures binds both states', () => {
    const words: Record<string,string> = {
      'action:next':'targets', 'action:stop':'stops attacking', 'action:interact':'uses what is in front of you',
    };
    const [on, off] = namedText(stickTargetHint, PS).split('Off,');
    for (const [part, classic] of [[on, true], [off, false]] as const) {
      const gestures = defaultGestures(classic);
      expect(part).toContain('R3 ' + words[gestures.r3.press]);
      expect(part).toContain('L3 ' + words[gestures.l3.press]);
    }
    // Turning it on takes interaction off R3.
    expect(defaultGestures(true).r3.press).not.toBe('action:interact');
    expect(on).toContain('R3 no longer opens doors');
    expect(namedText(stickTargetHint, button => buttonName(button, 'xbox'))).toContain('RS targets the next monster and LS stops attacking');
    expect(namedText(stopLootingHint, button => buttonName(button, 'xbox'))).toContain('A, B, X and Y go back to your spells');
  });
});
