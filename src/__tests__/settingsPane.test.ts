// @vitest-environment happy-dom

import { afterEach, describe, expect, it } from 'vitest';
import { createSettingsPane } from '../lib/settingsPane';
import { setMissingButtons, type PadInput, type PadInputDetail } from '../lib/ui/gamePanel';

afterEach(() => { document.body.replaceChildren(); document.documentElement.className = ''; setMissingButtons([]); });

function sw(label: string): HTMLButtonElement {
  return document.querySelector(`.settings-switch[aria-label="${label}"]`) as HTMLButtonElement;
}

function press(el: HTMLElement, input: PadInput) {
  el.dispatchEvent(new CustomEvent<PadInputDetail>('pad-input', {cancelable:true, detail:{input, repeat:false}}));
}

describe('createSettingsPane', () => {
  it('reaches the sections with the D-pad alone when the pad has no shoulder buttons mapped', () => {
    document.documentElement.className = 'pad-input';
    let on = false;
    const pane = createSettingsPane([
      { kind: 'toggle' as const, section:'Display', defaultValue:false, label: 'One', get: () => on, set: (v: boolean) => { on = v; } },
      { kind: 'toggle' as const, section:'Gameplay', defaultValue:false, label: 'Two', get: () => on, set: (v: boolean) => { on = v; } },
    ], document.body, {buttonName: () => button => button.toUpperCase()});
    const keys = () => [...pane.el.querySelectorAll('.gp-key')].map(key => key.textContent);
    pane.open();
    press(pane.el, 'right'); // Not the default any more, so Reset is offered.
    expect(keys()).toEqual(['L1','R1','L2','R2','TRIANGLE','CIRCLE','CROSS']);
    press(pane.el, 'up');
    expect(document.activeElement?.getAttribute('role')).toBe('switch'); // With L1 and R1, up goes round.
    setMissingButtons(['l1','r1','l2','r2','triangle']);
    pane.refresh();
    expect(keys()).toEqual(['CIRCLE','CROSS']);
    press(pane.el, 'up');
    const tab = () => document.activeElement?.getAttribute('role') === 'tab' ? document.activeElement.textContent : null;
    const first = tab();
    expect(first).not.toBeNull();
    press(pane.el, 'right');
    expect(tab()).not.toBe(first);
    press(pane.el, 'down');
    expect(document.activeElement?.getAttribute('role')).toBe('switch');
    pane.destroy();
  });

  it('clicking a switch writes through set() and re-reads get()', () => {
    let on = false;
    const pane = createSettingsPane([
      { kind: 'toggle' as const, section:'Display', defaultValue:false, label: 'Auto-attack', get: () => on, set: (v: boolean) => { on = v; } },
    ]);
    // role="switch" must carry aria-checked from creation, pre-open.
    expect(sw('Auto-attack').getAttribute('aria-checked')).toBe('false');
    pane.open();
    expect(sw('Auto-attack').getAttribute('aria-checked')).toBe('false');

    sw('Auto-attack').click();
    expect(on).toBe(true);
    expect(sw('Auto-attack').getAttribute('aria-checked')).toBe('true');
    pane.destroy();
  });

  it('a set() that refuses keeps the switch honest', () => {
    const pane = createSettingsPane([
      { kind: 'toggle' as const, section:'Display', defaultValue:false, label: 'Stubborn', get: () => false, set: () => { /* refuses */ } },
    ]);
    pane.open();
    sw('Stubborn').click();
    // set() didn't take — the switch must show the real state, not the wish.
    expect(sw('Stubborn').getAttribute('aria-checked')).toBe('false');
    pane.destroy();
  });

  it('re-syncs from live state on every open (external ⚔ flips)', () => {
    let on = false;
    const pane = createSettingsPane([
      { kind: 'toggle' as const, section:'Display', defaultValue:false, label: 'Auto-attack', get: () => on, set: (v: boolean) => { on = v; } },
    ]);
    pane.open();
    expect(sw('Auto-attack').getAttribute('aria-checked')).toBe('false');
    pane.close();

    on = true; // flipped from the combat bar while the pane was closed
    pane.open();
    expect(sw('Auto-attack').getAttribute('aria-checked')).toBe('true');
    pane.destroy();
  });

  it('opens on the first setting and closes with ✕, Escape or a click beside it', () => {
    const pane = createSettingsPane([
      { kind: 'toggle', section:'Display', defaultValue:false, label: 'X', get: () => false, set: () => {} },
    ]);
    const el = document.querySelector('.settings-pane') as HTMLElement;
    const open = () => el.classList.contains('open');
    pane.open();
    expect(document.activeElement).toBe(sw('X'));
    (document.querySelector('.settings-head button') as HTMLButtonElement).click();
    expect(open()).toBe(false);

    pane.open();
    document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', {key:'Escape', bubbles:true}));
    expect(open()).toBe(false);

    pane.open();
    (el.querySelector('.settings-panel') as HTMLElement).click();
    expect(open()).toBe(true);
    el.click();
    expect(open()).toBe(false);

    pane.destroy();
    expect(document.querySelector('.settings-pane')).toBeNull();
  });
});

it('runs a settings action from its labelled row and supplies the focus return button', () => {
  let invoked: HTMLButtonElement | undefined;
  const pane = createSettingsPane([{kind:'action',section:'Sound',label:'Test buttons',hint:'Inspect the pad.',
    run: button => { invoked = button; }}]);
  try {
    pane.open();
    const button = Array.from(pane.el.querySelectorAll('button')).find(b => b.textContent === 'Test buttons')!;
    button.click();
    expect(invoked).toBe(button);
    expect(pane.el.querySelector('.settings-help')?.textContent).toBe('Inspect the pad.');
  } finally { pane.destroy(); }
});

it('the press that hides the selected row does not change the row selected instead', async () => {
  let mouse = true, style = 1;
  const pane = createSettingsPane([
    { kind: 'choice', section: 'Gameplay', label: 'Fighting style', defaultValue: 1, options: [{ value: 1, label: 'Full attack' }, { value: 2, label: 'Balanced' }], get: () => style, set: v => { style = v; } },
    { kind: 'toggle', section: 'Gameplay', label: 'Tap to walk', defaultValue: true, visible: () => mouse, get: () => true, set: () => {} },
  ]);
  pane.open();
  sw('Tap to walk').focus();
  mouse = false; // The controller takes over with R2, and this same press goes on to the page.
  pane.refresh();
  press(pane.el, 'r2');
  expect(style).toBe(1);
  await Promise.resolve();
  press(pane.el, 'r2');
  expect(style).toBe(2);
  pane.destroy();
});

it('keeps focus on a visible row when a device disconnects', () => {
  let connected = true;
  const pane = createSettingsPane([
    {kind:'toggle',section:'Display',label:'Minimap',defaultValue:true,get:()=>true,set:()=>{}},
    {kind:'toggle',section:'Sound',label:'Vibrate when hit',defaultValue:false,visible:()=>connected,get:()=>false,set:()=>{}},
  ]);
  pane.open();
  press(pane.el,'r1');
  expect(document.activeElement).toBe(sw('Vibrate when hit'));
  connected = false;
  pane.refresh();
  expect(document.activeElement).toBe(sw('Minimap'));
  pane.destroy();
});

it('keeps walking keys off the game while Settings has focus', () => {
  const pane = createSettingsPane([{kind:'toggle',section:'Display',label:'Minimap',defaultValue:true,get:()=>true,set:()=>{}}]);
  let reachedGame = false;
  const gameKey = () => { reachedGame = true; };
  window.addEventListener('keydown', gameKey);
  try {
    pane.open();
    sw('Minimap').dispatchEvent(new KeyboardEvent('keydown',{key:'w',code:'KeyW',bubbles:true}));
    expect(reachedGame).toBe(false);
  } finally { window.removeEventListener('keydown',gameKey); pane.destroy(); }
});

it('moves focus to the default option after a controller reset so Space keeps it', () => {
  let size = 2;
  const pane = createSettingsPane([{kind:'choice',section:'Display',label:'Text size',defaultValue:2,
    options:[{value:1,label:'Small'},{value:2,label:'Medium'},{value:3,label:'Large'}],
    get:()=>size,set:v=>{size=v;}}]);
  const option = (label: string) => Array.from(pane.el.querySelectorAll<HTMLElement>('.settings-choice button')).find(b => b.textContent === label)!;
  try {
    pane.open();
    press(pane.el,'right');
    expect(size).toBe(3);
    expect(document.activeElement).toBe(option('Large'));
    press(pane.el,'triangle');
    expect(size).toBe(2);
    expect(option('Medium').getAttribute('aria-pressed')).toBe('true');
    expect(document.activeElement).toBe(option('Medium'));
    (document.activeElement as HTMLElement).click(); // what Space does on the focused button
    expect(size).toBe(2);
    expect(option('Medium').getAttribute('aria-pressed')).toBe('true');
    expect(document.activeElement).toBe(option('Medium'));
  } finally { pane.destroy(); }
});
