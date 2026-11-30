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
