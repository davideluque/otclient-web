// @vitest-environment jsdom
import { expect, it, vi } from 'vitest';
import { dialog, focusAction, neighbour } from '../lib/gamepad/focus';
import { textEntry } from '../lib/gamepad/textKeyboard';
import { setMissingButtons } from '../lib/ui/gamePanel';
import { Direction } from '../lib/player';
it('moves around a two-dimensional grid and stays on its edge', () => {
  const rects = [[0,0],[100,0],[0,50],[100,50]].map(([left, top]) => ({left, top, width:80, height:40} as DOMRect));
  expect(neighbour(rects,0,Direction.East)).toBe(1);
  expect(neighbour(rects,1,Direction.South)).toBe(3);
  expect(neighbour(rects,3,Direction.South)).toBe(3);
  expect(neighbour(rects,-1,Direction.West)).toBe(0);
});

it('selects a switch by its whole row, not by the small switch at its end (#894)', () => {
  const scope = document.createElement('section');
  scope.innerHTML = '<button>Above</button><label>Remember <input type="checkbox"></label><button>Below</button>';
  document.body.appendChild(scope);
  const [above, row, below] = Array.from(scope.children) as HTMLElement[], box = row.querySelector('input')!;
  const place = (el: HTMLElement, left: number, top: number, width: number) => {
    const rect = { left, top, width, height: 40 } as DOMRect;
    el.getClientRects = () => [rect] as unknown as DOMRectList;
    el.getBoundingClientRect = () => rect;
    el.scrollIntoView = () => {};
  };
  place(above, 0, 0, 400); place(row, 0, 50, 400); place(box, 350, 50, 50); place(below, 0, 100, 400);
  above.focus();
  for (const [direction, next] of [[Direction.South, box], [Direction.South, below], [Direction.North, box], [Direction.North, above]] as const) {
    focusAction(scope, direction);
    expect(document.activeElement).toBe(next);
  }
  scope.remove();
});

it('goes down from a wide field to the two buttons side by side below it, not past them (#972)', () => {
  const scope = document.body.appendChild(document.createElement('section'));
  scope.innerHTML = '<button>Name</button><div data-pad-together><button>Male</button><button>Female</button></div><button>Send</button>';
  const [name, male, female, send] = Array.from(scope.querySelectorAll('button'));
  const place = (el: HTMLElement, left: number, top: number, width: number) => {
    const rect = { left, top, width, height: 40 } as DOMRect;
    el.getClientRects = () => [rect] as unknown as DOMRectList;
    el.getBoundingClientRect = () => rect;
    el.scrollIntoView = () => {};
  };
  place(name, 0, 0, 400); place(male.parentElement!, 0, 50, 400); place(male, 0, 50, 195); place(female, 205, 50, 195); place(send, 0, 100, 400);
  name.focus();
  for (const [direction, next] of [[Direction.South, male], [Direction.East, female], [Direction.South, send], [Direction.North, male], [Direction.North, name]] as const) {
    focusAction(scope, direction);
    expect(document.activeElement).toBe(next);
  }
  scope.remove();
});

it('does not search rendered chat history for navigation surfaces', async () => {
  const { observeSurfaces } = await import('../lib/gamepad/focus');
  const history = document.createElement('div');
  history.className = 'full-chat-messages';
  document.body.appendChild(history);
  const entries = document.createElement('div');
  entries.appendChild(document.createElement('span'));
  const search = vi.spyOn(entries,'querySelectorAll');
  const observer = observeSurfaces(() => {});
  try {
    history.appendChild(entries);
    await Promise.resolve();
    expect(search).not.toHaveBeenCalled();
  } finally { observer.disconnect(); history.remove(); }
});

it('stops watching a list that its panel replaced, and the last one when it closes', () => {
  const scrolls = (stop: { mock: { calls: unknown[][] } }) => stop.mock.calls.filter(([type]) => type === 'scroll').length;
  const panel = dialog('Lists');
  const first = panel.list(), stopFirst = vi.spyOn(first, 'removeEventListener');
  first.remove();
  const second = panel.list(), stopSecond = vi.spyOn(second, 'removeEventListener');
  expect(scrolls(stopFirst)).toBe(1);
  expect(stopSecond).not.toHaveBeenCalled();
  panel.close();
  expect(scrolls(stopFirst)).toBe(1);
  expect(scrolls(stopSecond)).toBe(1);
});

it('a pointer finishes the text keyboard with its keys', () => {
  const field = document.createElement('input');
  field.type = 'text';
  field.value = 'ab';
  document.body.appendChild(field);
  textEntry(field);
  const key = (label: string) => document.querySelector<HTMLElement>('.pad-keyboard [aria-label="' + label + '"]')!;
  for (const label of ['Delete', 'Space', 'Done']) key(label).click();
  expect(field.value).toBe('a ');
  expect(document.querySelector('.pad-keyboard')).toBeNull();
  textEntry(field);
  key('Delete').click();
  key('Back').click();
  expect(document.querySelector('.pad-keyboard')).toBeNull();
  expect(field.value).toBe('a ');
  field.remove();
});

it('drops the hints of buttons that a newly used pad does not have', async () => {
  const panel = dialog('Phrase', [[['square'],'Delete'], [['circle'],'Cancel']]);
  const labels = () => [...panel.el.querySelectorAll('.gp-hint > :not(.gp-key)')].map(el => el.textContent).filter(Boolean);
  expect(labels()).toContain('Delete');
  setMissingButtons(['square']);
  await Promise.resolve();
  expect(labels()).not.toContain('Delete');
  expect(labels()).toContain('Cancel');
  setMissingButtons([]);
  panel.close();
});

it('stops the controller text grid at the field maxLength', () => {
  const scope = document.createElement('div');
  const field = document.createElement('input');
  field.type = 'text';
  field.maxLength = 2;
  scope.appendChild(field);
  document.body.appendChild(scope);
  const rects = vi.spyOn(Element.prototype, 'getClientRects').mockReturnValue([{}] as unknown as DOMRectList);
  focusAction(scope, 'activate');
  rects.mockRestore();
  const key = (label: string) => Array.from(document.querySelectorAll<HTMLButtonElement>('button')).find(b => b.textContent === label)!;
  for (let i = 0; i < 3; i++) key('a').click();
  key('Done').click();
  expect(field.value).toBe('aa');
  scope.remove();
});

it('keeps pad focus off editable fields and masks the password on its focus target', () => {
  const scope = document.createElement('section');
  const field = document.createElement('input');
  field.type = 'password';
  field.setAttribute('aria-label', 'Password');
  field.value = 'private';
  field.scrollIntoView = vi.fn();
  scope.appendChild(field);
  document.body.appendChild(scope);
  const rects = vi.spyOn(Element.prototype, 'getClientRects').mockReturnValue([{}] as unknown as DOMRectList);
  try {
    focusAction(scope, Direction.South);
    expect(document.activeElement).not.toBe(field);
    expect(document.activeElement?.getAttribute('role')).toBe('button');
    expect(document.activeElement?.getAttribute('aria-label')).toContain('Password');
    expect(document.activeElement?.textContent).toContain('•••••••');
    expect(document.activeElement?.textContent).not.toContain(field.value);
    focusAction(scope, 'activate');
    expect(document.activeElement?.tagName).toBe('BUTTON');
    expect(document.querySelector('output')?.textContent).toBe('•••••••');
  } finally {
    rects.mockRestore();
    document.querySelector('[data-pad-dialog]')?.remove();
    scope.remove();
  }
});

it('opens the letters page with QWERTY rows and preserves every printable ASCII character across pages', () => {
  const scope = document.createElement('div');
  scope.appendChild(document.createElement('input'));
  document.body.appendChild(scope);
  const rects = vi.spyOn(Element.prototype, 'getClientRects').mockReturnValue([{}] as unknown as DOMRectList);
  try {
    focusAction(scope, 'activate');
    const panel = document.querySelector<HTMLElement>('[data-pad-dialog]')!;
    const seen = new Set<string>();
    const collect = () => panel.querySelectorAll('button').forEach(button => seen.add(button.textContent === 'Space' ? ' ' : button.textContent!));
    const key = (name: string) => Array.from(panel.querySelectorAll('button')).find(b => b.textContent === name)!;
    expect(panel.querySelector('.pad-key-row:nth-child(2)')?.textContent).toBe('qwertyuiop[]\\');
    collect();
    key('Shift').click();
    collect();
    key('Shift').click();
    key('Symbols').click();
    collect();
    for (let code = 32; code <= 126; code++) expect(seen).toContain(String.fromCharCode(code));
  } finally {
    rects.mockRestore();
    document.querySelector('[data-pad-dialog]')?.remove();
    scope.remove();
  }
});

it('stays on a phrase row horizontally and visits the adjacent row vertically', () => {
  const rects = [[0,0],[400,50],[0,100]].map(([left,top]) => ({left,top,width:80,height:40} as DOMRect));
  expect(neighbour(rects,0,Direction.South,true)).toBe(1);
  expect(neighbour(rects,1,Direction.West,true)).toBe(1);
});

it('offers quick words and saved phrases only where something is said (#810)', () => {
  localStorage.setItem('otclient.pad.phrases', JSON.stringify(['Follow me, please']));
  const field = document.createElement('input');
  field.type = 'text';
  document.body.appendChild(field);
  const key = (label: string) => [...document.querySelectorAll<HTMLElement>('.pad-keyboard button')].find(el => (el.getAttribute('aria-label') ?? el.textContent) === label);
  textEntry(field); // A name: nobody asked for words.
  expect(key('thanks')).toBeUndefined();
  key('Back')!.click();
  field.dataset.padWords = '';
  textEntry(field);
  expect(document.activeElement).toBe(key('hi'));
  for (const label of ['hi', 'Follow me, please', '?', 'Done']) key(label)!.click();
  expect(field.value).toBe('hi Follow me, please?');
  field.remove();
  localStorage.clear();
});

it('keeps up and down in their column where columns stand side by side, and goes sideways between them', () => {
  const scope = document.createElement('section');
  scope.innerHTML = '<div data-pad-columns><button>Outfit</button><button>Skills</button><button>Attack</button><button>Defense</button></div>';
  document.body.appendChild(scope);
  const [outfit, skills, attack, defense] = Array.from(scope.querySelectorAll('button'));
  const place = (el: HTMLElement, left: number, top: number) => {
    const rect = { left, right: left + 200, top, width: 200, height: 40 } as DOMRect;
    el.getClientRects = () => [rect] as unknown as DOMRectList;
    el.getBoundingClientRect = () => rect;
    el.scrollIntoView = () => {};
  };
  const go = (from: HTMLElement, direction: Direction) => { from.focus(); focusAction(scope, direction); return document.activeElement?.textContent; };
  place(outfit, 0, 50); place(skills, 0, 110); place(attack, 220, 40); place(defense, 220, 100); // Skills stands a little lower.
  expect(go(defense, Direction.South)).toBe('Defense');
  expect(go(skills, Direction.South)).toBe('Skills');
  expect(go(skills, Direction.East)).toBe('Defense');
  expect(go(defense, Direction.West)).toBe('Skills');
  place(attack, 0, 170); place(defense, 0, 230); // Upright, one below the other.
  expect(go(skills, Direction.South)).toBe('Attack');
  scope.remove();
});
