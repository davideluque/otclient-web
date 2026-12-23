// @vitest-environment happy-dom

import { afterEach, describe, expect, it } from 'vitest';
import { createSettingsPane } from '../lib/settingsPane';

afterEach(() => document.body.replaceChildren());

function sw(label: string): HTMLButtonElement {
  return document.querySelector(`.settings-switch[aria-label="${label}"]`) as HTMLButtonElement;
}

describe('createSettingsPane', () => {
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

  it('closes via ✕ and backs out from settings to the section list before closing', () => {
    const pane = createSettingsPane([
      { kind: 'toggle', section:'Display', defaultValue:false, label: 'X', get: () => false, set: () => {} },
    ]);
    const el = document.querySelector('.settings-pane') as HTMLElement;
    pane.open();
    (document.querySelector('.settings-head button') as HTMLButtonElement).click();
    expect(el.classList.contains('open')).toBe(false);

    pane.open();
    const back = () => document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', {key:'Escape', bubbles:true}));
    document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', {key:'ArrowRight', bubbles:true}));
    expect(document.activeElement).toBe(sw('X'));
    back();
    expect(el.classList.contains('open')).toBe(true);
    expect(document.activeElement?.getAttribute('role')).toBe('tab');
    back();
    expect(el.classList.contains('open')).toBe(false);

    pane.destroy();
    expect(document.querySelector('.settings-pane')).toBeNull();
  });
});

it('runs a settings action from its labelled row and supplies the focus return button', () => {
  let invoked: HTMLButtonElement | undefined;
  const pane = createSettingsPane([{kind:'action',section:'Controller',label:'Controller input tester',hint:'Inspect the pad.',
    run: button => { invoked = button; }}]);
  try {
    pane.open();
    const button = Array.from(pane.el.querySelectorAll('button')).find(b => b.textContent === 'Controller input tester')!;
    button.click();
    expect(invoked).toBe(button);
    expect(button.closest('.settings-row')?.textContent).toContain('Inspect the pad.');
  } finally { pane.destroy(); }
});

it('keeps focus on a visible row when a device disconnects', () => {
  let connected = true;
  const pane = createSettingsPane([
    {kind:'toggle',section:'Display',label:'Minimap',defaultValue:true,get:()=>true,set:()=>{}},
    {kind:'toggle',section:'Controller',label:'Classic sticks',defaultValue:false,visible:()=>connected,get:()=>false,set:()=>{}},
  ]);
  pane.open();
  pane.el.dispatchEvent(new CustomEvent('settings-input',{detail:{action:'right',pad:true}}));
  pane.el.dispatchEvent(new CustomEvent('settings-input',{detail:{action:'next',pad:true}}));
  expect(document.activeElement).toBe(sw('Classic sticks'));
  connected = false;
  pane.refresh();
  expect(document.activeElement).toBe(sw('Minimap'));
  pane.destroy();
});

it('shows the left and right controls in the slider legend', () => {
  const pane = createSettingsPane([{kind:'slider',section:'Display',label:'Brightness',defaultValue:100,min:0,max:100,step:5,get:()=>100,set:()=>{}}]);
  pane.open();
  pane.el.dispatchEvent(new CustomEvent('settings-input',{detail:{action:'right',pad:true}}));
  pane.el.dispatchEvent(new CustomEvent('settings-input',{detail:{action:'left',pad:true}}));
  expect(pane.el.querySelector('.settings-legend')?.textContent).toContain('←→');
  expect(pane.el.querySelector('.settings-legend')?.textContent).not.toContain('✕Change');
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
  const input = (action: string) => pane.el.dispatchEvent(new CustomEvent('settings-input',{detail:{action,pad:true}}));
  try {
    pane.open();
    input('right'); // into Display
    input('right');
    expect(size).toBe(3);
    expect(document.activeElement).toBe(option('Large'));
    input('reset');
    expect(size).toBe(2);
    expect(option('Medium').getAttribute('aria-pressed')).toBe('true');
    expect(document.activeElement).toBe(option('Medium'));
    (document.activeElement as HTMLElement).click(); // what Space does on the focused button
    expect(size).toBe(2);
    expect(option('Medium').getAttribute('aria-pressed')).toBe('true');
    expect(document.activeElement).toBe(option('Medium'));
  } finally { pane.destroy(); }
});
