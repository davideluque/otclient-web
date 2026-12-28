// @vitest-environment happy-dom
import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  activeFamily, buttonName, combo, detectFamily, familyChoice, hasTouchpad, layerNames, liveText,
  resetButtonNames, setDetectedPad, setFamilyChoice, slotNames, type PadFamily,
} from '../lib/gamepad/buttonNames';
import { gestureLabel } from '../lib/gamepad/gestures';

afterEach(() => { resetButtonNames(); localStorage.clear(); });

describe('detectFamily', () => {
  // Real Gamepad.id strings as browsers report them.
  const ids: [string, PadFamily][] = [
    // Chrome / Edge, also webOS (Chromium)
    ['DualSense Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 0ce6)', 'playstation'],
    ['Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 09cc)', 'playstation'],
    ['Sony Interactive Entertainment Wireless Controller (Vendor: 054c Product: 0ce6)', 'playstation'],
    ['Xbox Wireless Controller (STANDARD GAMEPAD Vendor: 045e Product: 0b13)', 'xbox'],
    ['Xbox 360 Controller (XInput STANDARD GAMEPAD)', 'xbox'],
    ['Microsoft X-Box 360 pad (STANDARD GAMEPAD Vendor: 045e Product: 028e)', 'xbox'],
    ['Pro Controller (STANDARD GAMEPAD Vendor: 057e Product: 2009)', 'nintendo'],
    ['Joy-Con L+R (STANDARD GAMEPAD Vendor: 057e Product: 200e)', 'nintendo'],
    // Firefox: vendor-product-name, leading zeros dropped on macOS
    ['054c-0ce6-DualSense Wireless Controller', 'playstation'],
    ['54c-9cc-Wireless Controller', 'playstation'],
    ['45e-b13-Xbox Wireless Controller', 'xbox'],
    ['xinput', 'xbox'],
    ['057e-2009-Pro Controller', 'nintendo'],
    // Safari
    ['DualSense Wireless Controller Extended Gamepad', 'playstation'],
    ['DUALSHOCK 4 Wireless Controller Extended Gamepad', 'playstation'],
    ['Xbox Wireless Controller Extended Gamepad', 'xbox'],
    ['Pro Controller Extended Gamepad', 'nintendo'],
    // Unknown pads still work, with position names
    ['8BitDo SN30 Pro (STANDARD GAMEPAD Vendor: 2dc8 Product: 6001)', 'unknown'],
    ['Steam Virtual Gamepad', 'unknown'],
    ['Test standard controller', 'unknown'],
    ['', 'unknown'],
  ];
  for (const [id, family] of ids) it(JSON.stringify(id) + ' → ' + family, () => expect(detectFamily(id)).toBe(family));
});

describe('button names by position', () => {
  it('follows the table for each family', () => {
    const order = ['cross', 'circle', 'square', 'triangle', 'l1', 'r1', 'l2', 'r2', 'l3', 'r3', 'create', 'options'] as const;
    const row = (family: PadFamily) => order.map(button => buttonName(button, family));
    expect(row('playstation')).toEqual(['✕', '○', '□', '△', 'L1', 'R1', 'L2', 'R2', 'L3', 'R3', 'Create', 'Options']);
    expect(row('xbox')).toEqual(['A', 'B', 'X', 'Y', 'LB', 'RB', 'LT', 'RT', 'LS', 'RS', 'View', 'Menu']);
    expect(row('nintendo')).toEqual(['B', 'A', 'Y', 'X', 'L', 'R', 'ZL', 'ZR', 'LS', 'RS', '−', '+']);
    expect(row('unknown')).toEqual(['Bottom', 'Right', 'Left', 'Top', 'L1', 'R1', 'L2', 'R2', 'L3', 'R3', 'Select', 'Start']);
  });

  it('names slots, layers and combinations for the pad in use', () => {
    setDetectedPad('Xbox Wireless Controller (STANDARD GAMEPAD Vendor: 045e Product: 0b13)');
    expect(slotNames()).toEqual(['A', 'B', 'X', 'Y', 'RB', 'RT']);
    expect(layerNames()).toEqual(['Base', 'LB', 'LT', 'LB + LT']);
    expect(combo('options', 'circle')).toBe('Menu + B');
    expect(gestureLabel('l1Create')).toBe('LB + View');
    expect(gestureLabel('stickNorth')).toBe('Right stick ↑');
    expect(buttonName('rstick')).toBe('Right stick');
    expect(hasTouchpad()).toBe(false);
  });

  it('follows the pad pressed last, and the manual choice wins', () => {
    setDetectedPad('Pro Controller (STANDARD GAMEPAD Vendor: 057e Product: 2009)');
    expect(buttonName('cross')).toBe('B');
    setDetectedPad('054c-0ce6-DualSense Wireless Controller');
    expect(buttonName('cross')).toBe('✕');
    expect(hasTouchpad()).toBe(true);
    // Steam presenting a PlayStation pad as Xbox: choose PlayStation.
    setFamilyChoice('playstation');
    setDetectedPad('Xbox 360 Controller (XInput STANDARD GAMEPAD)');
    expect(activeFamily()).toBe('playstation');
    expect(localStorage.getItem('otclient.controller.buttonNames')).toBe('playstation');
    resetButtonNames();
    expect(familyChoice()).toBe('playstation');
  });

  it('keeps the last names after unplugging', () => {
    setDetectedPad('Xbox Wireless Controller Extended Gamepad');
    setDetectedPad(null);
    expect(buttonName('cross')).toBe('A');
  });

  it('redraws live text at once when the family changes, and stops for removed elements', () => {
    const el = document.body.appendChild(document.createElement('p'));
    liveText(el, () => buttonName('cross') + ' Select');
    expect(el.textContent).toBe('Bottom Select');
    setDetectedPad('xinput');
    expect(el.textContent).toBe('A Select');
    el.remove();
    setDetectedPad('054c-0ce6-DualSense Wireless Controller');
    expect(el.textContent).toBe('A Select');
  });
});

// "No screen writes a button name by hand": PlayStation glyphs and button
// words in string literals belong in buttonNames.ts only.
describe('button names live in one module', () => {
  const root = resolve(__dirname, '../lib');
  const files = [
    ...readdirSync(join(root, 'gamepad')).filter(f => f.endsWith('.ts') && f !== 'buttonNames.ts').map(f => join(root, 'gamepad', f)),
    join(root, 'settingsPane.ts'), join(root, 'jamera/main.ts'),
  ];
  const literal = /'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"|`(?:[^`\\]|\\.)*`/g;
  const handWritten = /[✕○□△]|\b[LR][123]\b|\b(?:Options|Create|Touchpad)\b/;
  for (const file of files) it(file.slice(root.length + 1), () => {
    const code = readFileSync(file, 'utf8').split('\n').filter(line => !line.trim().startsWith('//') && !line.trim().startsWith('*'));
    const offenders = code.flatMap(line => (line.match(literal) ?? []).filter(text => handWritten.test(text)));
    expect(offenders).toEqual([]);
  });
});
