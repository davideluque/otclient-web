import { describe, expect, it } from 'vitest';
import { shortcutFor } from '../lib/jamera/desktopShortcuts';

describe('desktop shortcuts', () => {
  it('uses physical codes and keeps modified keys, repeats and text editing available', () => {
    expect(['F1','F2','F3','Enter','F10','KeyX'].map(code => shortcutFor(code,false,false,false)))
      .toEqual([0,1,2,'chat','help',null]);
    expect(shortcutFor('F1',true,false,false)).toBeNull();
    expect(shortcutFor('Enter',false,true,false)).toBeNull();
    expect(shortcutFor('F10',false,false,true)).toBeNull();
  });
});

