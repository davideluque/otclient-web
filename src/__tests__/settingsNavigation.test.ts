// @vitest-environment happy-dom

import { afterEach, describe, expect, it, vi } from 'vitest';
import { createSettingsPane, type ExplainedSettingsEntry, type SettingsEntry } from '../lib/settingsPane';
import { buttonName } from '../lib/gamepad/buttonNames';
import { buildMessageRow, chatLevelsSetting } from '../lib/chat/chatDom';
import { resetDeviceSettingCache } from '../lib/deviceSettings';
import { type PadInput, type PadInputDetail } from '../lib/ui/gamePanel';

const PS = (button: Parameters<typeof buttonName>[0]) => buttonName(button, 'playstation');
const root = document.documentElement;
afterEach(() => { document.body.replaceChildren(); root.classList.remove('pad-input'); });

// Settings as a TV player sees it: Gameplay first, then Display with every kind of row.
function setup() {
  root.classList.add('pad-input');
  const state = {chase:false, secure:true, stance:2, minimap:true, size:2, darkness:10, opened:0};
  const entries: SettingsEntry[] = [
    {kind:'toggle',section:'Gameplay',label:'Chase opponent',hint:'Walks after the monster.',defaultValue:false,get:()=>state.chase,set:v=>{state.chase=v;}},
    {kind:'toggle',section:'Gameplay',label:'Secure mode',hint:'Protects players.',defaultValue:true,get:()=>state.secure,set:v=>{state.secure=v;}},
    {kind:'choice',section:'Gameplay',label:'Fighting style',defaultValue:2,
      options:[{value:1,label:'Full attack'},{value:2,label:'Balanced'},{value:3,label:'Full defense'}],
      get:()=>state.stance,set:v=>{state.stance=v;}},
    {kind:'toggle',section:'Display',label:'Minimap',defaultValue:true,get:()=>state.minimap,set:v=>{state.minimap=v;}},
    chatLevelsSetting,
    {kind:'choice',section:'Display',label:'Text size',defaultValue:2,
      options:[{value:1,label:'Small'},{value:2,label:'Medium'},{value:3,label:'Large'}],
      get:()=>state.size,set:v=>{state.size=v;}},
    {kind:'slider',section:'Display',label:'Brightness at night',defaultValue:100,min:0,max:100,step:5,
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
  it('shows levels by default and changes old and new lines in every chat view', () => {
    const {pane, pad, focusedRow} = setup();
    const msg = {senderName:'Sir Bob', messageType:'say' as const, text:'hello', timestamp:1};
    const rows = ['msg','chat-glance-msg','strip-message'].map(kind => buildMessageRow({...msg,level:23},kind));
    document.body.append(...rows);
    expect(buildMessageRow(msg).querySelector('.sender')?.textContent).toBe('Sir Bob: ');
    expect(chatLevelsSetting.get()).toBe(true);
    for (const row of rows) expect(row.textContent).toContain('Sir Bob [23]: hello');
    pane.open();
    pad('r1'); pad('down');
    expect(focusedRow()).toBe('Levels in chat');
    pad('activate');
    resetDeviceSettingCache('chatLevels');
    expect(chatLevelsSetting.get()).toBe(false);
    const next = buildMessageRow({...msg,level:1234});
    document.body.append(next);
    const levels = [...document.querySelectorAll<HTMLElement>('.sender-level')];
    expect(levels).toHaveLength(4);
    expect(levels.every(level => level.hidden)).toBe(true);
    pad('triangle');
    expect(levels.every(level => !level.hidden)).toBe(true);
    pane.destroy();
  });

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
    expect(tab()).toBe('Gameplay');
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
    expect(pane.el.querySelector('.settings-step')).toBeNull(); // On and off both stand there.
    expect(hints()).toBe('L2R2Change○Back✕Turn on');
    pad('down'); pad('down');
    const steps = () => Array.from(pane.el.querySelectorAll('.settings-step'));
    expect(steps().map(step => step.textContent)).toEqual(['‹', '›']);
    expect(steps().every(step => step.closest('.settings-row.selected'))).toBe(true);
    expect(hints()).toBe('L2R2Change○Back');
  });

  it('moves between settings with up and down, going round on a new press only', () => {
    const {pane, pad, selected} = setup();
    pane.open();
    pad('down'); pad('down');
    expect(selected()).toEqual(['Fighting style']);
    pad('down',true);
    expect(selected()).toEqual(['Fighting style']);
    pad('down');
    expect(selected()).toEqual(['Chase opponent']);
    pad('up');
    expect(selected()).toEqual(['Fighting style']);
  });

  it('turns a switch off with left or L2, on with right or R2, and over with ✕', () => {
    const {pane, pad, state} = setup();
    pane.open();
    pad('right');
    expect(state.chase).toBe(true);
    pad('right');
    expect(state.chase).toBe(true);
    pad('l2');
    expect(state.chase).toBe(false);
    pad('r2');
    expect(state.chase).toBe(true);
    pad('left');
    expect(state.chase).toBe(false);
    pad('activate');
    expect(state.chase).toBe(true);
    pad('activate',true); // a held button does not flicker
    expect(state.chase).toBe(true);
  });

  it('steps through a choice with left and right or L2 and R2, going round on a new press', () => {
    const {pane, pad, state} = setup();
    pane.open();
    pad('down'); pad('down');
    pad('right');
    expect(state.stance).toBe(3);
    expect(document.activeElement?.textContent).toBe('Full defense');
    pad('right',true);
    expect(state.stance).toBe(3);
    pad('right');
    expect(state.stance).toBe(1);
    pad('left');
    expect(state.stance).toBe(3);
    pad('activate');
    expect(state.stance).toBe(3);
    pad('l2');
    expect(state.stance).toBe(2);
    pad('r2');
    expect(state.stance).toBe(3);
  });

  it('moves a slider and stops at its ends', () => {
    const {pane, pad, state, focusedRow} = setup();
    pane.open();
    pad('r1'); pad('up'); pad('up');
    expect(focusedRow()).toBe('Brightness at night');
    pad('left'); pad('left',true); pad('left',true); pad('left');
    expect(state.darkness).toBe(0);
    pad('right');
    expect(state.darkness).toBe(5);
    pad('r2');
    expect(state.darkness).toBe(10);
    pad('l2');
    expect(state.darkness).toBe(5);
    expect(focusedRow()).toBe('Brightness at night');
  });

  it('runs an action with ✕ only', () => {
    const {pane, pad, state, hints} = setup();
    pane.open();
    pad('r1'); pad('up');
    expect(hints()).toBe('○Back✕Open');
    pad('left'); pad('right'); pad('l2'); pad('r2');
    expect(state.opened).toBe(0);
    pad('activate');
    expect(state.opened).toBe(1);
  });

  it('offers △ only while the setting is not at its default', () => {
    const {pane, pad, state, hints} = setup();
    pane.open();
    pad('right');
    expect(hints()).toBe('L2R2Change△Reset○Back✕Turn off');
    pad('triangle');
    expect(state.chase).toBe(false);
    expect(hints()).toBe('L2R2Change○Back✕Turn on');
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
    expect(tab()).toBe('Gameplay');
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
    key('ArrowDown'); key('ArrowDown'); key('ArrowDown');
    key('ArrowLeft'); key('ArrowLeft',true); key('ArrowLeft',true);
    expect(state.darkness).toBe(0);
    key('Escape');
    expect(pane.el.classList.contains('open')).toBe(false);
  });
});

it('clears the explanation only when a finger scrolls the selected row out of view', () => {
  const {pane, key} = setup();
  root.classList.remove('pad-input');
  pane.open();
  const list = pane.el.querySelector<HTMLElement>('.settings-list')!;
  const help = pane.el.querySelector('.settings-help')!;
  const [chase, secure] = list.querySelectorAll<HTMLElement>('.settings-row');
  list.getBoundingClientRect = () => new DOMRect(0, 100, 320, 150);
  let top = 50;
  chase.getBoundingClientRect = () => new DOMRect(0, top, 320, 50);
  secure.getBoundingClientRect = () => new DOMRect(0, 120, 320, 50);
  const scroll = () => list.dispatchEvent(new Event('scroll'));
  scroll();
  expect(help.textContent).toBe('Walks after the monster.');
  list.dispatchEvent(new PointerEvent('pointerdown', {pointerType:'touch'}));
  scroll();
  expect(help.textContent).toBe('');
  top = 51;
  scroll();
  expect(help.textContent).toBe('Walks after the monster.');
  top = 250;
  scroll();
  expect(help.textContent).toBe('');
  secure.querySelector<HTMLElement>('.gp-label')!.click();
  expect(secure.classList.contains('selected')).toBe(true);
  expect(help.textContent).toBe('Protects players.');
  key('ArrowUp');
  expect(help.textContent).toBe('Walks after the monster.');
  pane.destroy();
});

describe('Settings with a mouse', () => {
  it('shows every choice, no button names, and follows the pointer', () => {
    const {pane, state, selected, hints} = setup();
    root.classList.remove('pad-input');
    pane.open();
    expect(pane.el.querySelector('.gp-key')).toBeNull();
    expect(hints()).toBe('');
    const option = Array.from(pane.el.querySelectorAll<HTMLElement>('.settings-choice button')).find(b => b.textContent === 'Full attack')!;
    option.focus();
    option.click();
    expect(state.stance).toBe(1);
    expect(selected()).toEqual(['Fighting style']);
  });

  it('selects the row whose switch is clicked, also in a browser that does not focus it', () => {
    const {pane, state, selected} = setup();
    root.classList.remove('pad-input');
    pane.open();
    pane.el.querySelectorAll<HTMLElement>('.settings-row [role=switch]')[1].click();
    expect(state.secure).toBe(false);
    expect(selected()).toEqual(['Secure mode']);
  });

  it('sets what the pointer is on, and stays when that is already so', () => {
    const {pane, state} = setup();
    root.classList.remove('pad-input');
    pane.open();
    const secure = pane.el.querySelectorAll<HTMLElement>('.settings-row [role=switch]')[1];
    const press = (part: string) => secure.querySelector<HTMLElement>(part)!.click();
    press('.on');
    expect(state.secure).toBe(true);
    press('.off');
    expect(state.secure).toBe(false);
    press('.off');
    expect(state.secure).toBe(false);
    press('.on');
    expect(state.secure).toBe(true);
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
    pane.el.dispatchEvent(new CustomEvent<PadInputDetail>('pad-input',{cancelable:true,detail:{input:'right',repeat:false}}));
    expect(help.textContent).toBe('Press ○ to leave.');
    expect(help.querySelector('.gp-key')?.textContent).toBe('○');
  });

  it('requires every option the game shows to explain itself or be marked obvious', () => {
    const explained: ExplainedSettingsEntry[] = [
      {kind:'toggle',section:'Display',label:'Minimap',obvious:true,defaultValue:true,get:()=>true,set:()=>{}},
      {kind:'toggle',section:'Gameplay',label:'Chase opponent',hint:'Walks after the monster.',defaultValue:false,get:()=>false,set:()=>{}},
      // @ts-expect-error an option with no hint and no obvious mark is refused by tsc
      {kind:'toggle',section:'Gameplay',label:'Mystery',defaultValue:false,get:()=>false,set:()=>{}},
    ];
    expect(explained).toHaveLength(3);
  });
});
