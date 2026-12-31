// @vitest-environment happy-dom
// The table of all controls: nothing missing, nothing said twice, and the game does what it says.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import raw from '../lib/controls/controller.json?raw';
import { controlTable, decided, keyTable, panelAction, type Cells, type Control, type ControlTable, type With } from '../lib/controls/table';
import { namedActions } from '../lib/gamepad/actions';
import { defaultBindings, loadLootButton } from '../lib/gamepad/bindings';
import { defaultGestures, gestureKey, gestureNames, turnBindings } from '../lib/gamepad/gestures';
import { characterHotkeys } from '../lib/gamepad/characterHotkeys';
import { placeOf } from '../lib/keyMap';
import { createKeyboard, DEFAULT_BINDINGS, Diagonal } from '../lib/keyboard';
import { Direction } from '../lib/player';
import { bindDesktopShortcuts, shortcutFor } from '../lib/jamera/desktopShortcuts';
import { buttons, idle, mapFrame, slots, type Button, type Mapping, type Mode, type Snapshot } from '../lib/gamepad/mapping';
import type { OpenableThing, TileActions } from '../lib/jamera/interactions';
import type { WorldCreature } from '../lib/GameWorld';
import { controlName, controlsPage } from './helpers/controlsPage';
import { lootPadIn } from './helpers/lootPad';
import { ANNA, door, endPlay, L1, ladder, L3, play, R2, R3, RAT, startClock, WOLF } from './helpers/controllerPlay';

const everyWith: With[] = ['', 'l1', 'l2', 'l1+l2'];
/** All there is on a controller; the D-pad and each stick count as one. */
const everyButton = [...buttons.filter(button => !['up', 'right', 'down', 'left'].includes(button)), 'dpad', 'leftStick', 'rightStick'];
const cellsOf = (control: Control): Cells[] => [control.press, ...typeof control.hold === 'string' ? [] : [control.hold]];

/** Keys that stand twice in the same object, at any depth of a JSON text. */
function saidTwice(text: string): string[] {
  const twice: string[] = [], open: Set<string>[] = [];
  for (const [token, string, colon] of text.matchAll(/("(?:[^"\\]|\\.)*")(\s*:)?|[{}]/g)) {
    if (token === '{') open.push(new Set());
    else if (token === '}') open.pop();
    else if (colon) {
      const keys = open[open.length - 1];
      if (keys.has(string)) twice.push(JSON.parse(string) as string);
      keys.add(string);
    }
  }
  return twice;
}

/** What is wrong with a table, in words. */
function problems(table: ControlTable, text = JSON.stringify(table)): string[] {
  const found: string[] = [], ids = table.situations.map(({ id }) => id);
  // A key said twice is silently lost when the file is read, so the text itself is looked at.
  for (const key of saidTwice(text)) found.push('"' + key + '" stands twice');
  if (new Set(ids).size !== ids.length) found.push('a situation has two places in the order');
  if (ids.at(-1) !== 'nothing') found.push('the last situation has to be "nothing"');
  for (const button of everyButton) for (const held of everyWith) {
    if (held.split('+').includes(button)) continue;
    const said = table.controls.filter(control => control.buttons.includes(button) && control.with.includes(held)).length;
    if (said !== 1) found.push(`${button}${held && ' with ' + held}: ${said ? 'said ' + said + ' times' : 'missing'}`);
  }
  for (const control of table.controls) {
    const name = control.buttons.join(' ') + (control.with[0] && ' with ' + control.with[0]);
    for (const button of control.buttons) if (!everyButton.includes(button)) found.push(name + ': no such button');
    for (const cells of cellsOf(control)) {
      for (const id of ids) {
        if (!cells[id]) found.push(`${name}: nothing said for "${id}"`);
        else if (cells[id] !== '-' && !table.actions[cells[id]]) found.push(`${name}: "${cells[id]}" is not an action`);
      }
      for (const id of Object.keys(cells)) if (!ids.includes(id)) found.push(`${name}: "${id}" has no place in the order`);
      if (cells.nothing === '-') found.push(name + ': does nothing at all in the end');
    }
    if (!control.why || !control.history.length) found.push(name + ': why, and since when?');
    if (control.history.some(({ date, pr, what }, i, all) => !/^\d{4}-\d\d-\d\d$/.test(date) || !(pr > 0) || !what || i > 0 && date < all[i - 1].date)) found.push(name + ': its history is not in order');
  }
  // Check the effective result, not just whether a word occurs somewhere in the file.
  const used = new Set(table.controls.flatMap(cellsOf).flatMap(cells => ids.map(id => decided(table, cells, new Set([id])))));
  for (const [id, panel] of Object.entries(table.panels)) {
    const keys = new Set<string>();
    for (const button of everyButton) for (const held of everyWith) {
      if (held.split('+').includes(button)) continue;
      keys.add(held ? held + '+' + button : button);
      for (const long of [false, true]) {
        const job = panelAction(panel, button, held, long);
        if (!job || typeof job !== 'string') found.push(id + ': missing ' + button);
      }
    }
    for (const [key, action] of Object.entries(panel.buttons)) {
      if (!keys.has(key)) found.push(id + ': unreachable ' + key);
      if (Array.isArray(action) && action.length !== 2) found.push(id + ': expected press and hold for ' + key);
    }
  }
  for (const id of Object.keys(table.actions)) if (!used.has(id)) found.push(`the action "${id}" is on no button`);
  return found;
}

describe('the table of all controls', () => {
  it('says something for every button in every situation, and nothing twice', () => {
    expect(problems(controlTable, raw)).toEqual([]);
  });

  it('notices what is missing, said twice or without an order', () => {
    const broken = (change: (table: ControlTable) => void) => { const table = structuredClone(controlTable); change(table); return problems(table); };
    expect(broken(table => { delete table.panels.aim.buttons.r2; })).toContain('aim: missing r2');
    expect(broken(table => { table.panels.chat.buttons['l3+r2'] = 'Send'; })).toContain('chat: unreachable l3+r2');
    expect(broken(table => { delete table.controls[0].press.way; })).toContain('r3: nothing said for "way"');
    expect(broken(table => { table.controls[0].press.rope = 'climb'; })).toContain('r3: "rope" has no place in the order');
    expect(broken(table => { table.situations.unshift({ id: 'rope', name: 'A rope spot', why: 'Leaving' }); })).toContain('l3: nothing said for "rope"');
    expect(broken(table => { table.controls.push(structuredClone(table.controls[1])); })).toContain('l3 with l1: said 2 times');
    expect(broken(table => { table.controls.splice(1, 1); })).toContain('l3: missing');
    expect(broken(table => { table.controls[0].press.way = 'fly'; })).toContain('r3: "fly" is not an action');
    expect(problems(controlTable, raw.replace('"way": "climb"', '"way": "climb", "way": "attack"'))).toEqual(['"way" stands twice']);
    expect(problems(controlTable, raw.replace('"rule":', '"actions": {}, "rule":'))).toEqual(['"actions" stands twice']);
  });

  it('has a page to read that is up to date', async () => {
    await expect(controlsPage(controlTable, keyTable)).toMatchFileSnapshot('../../docs/tv/TABLE.md');
  });
});

describe('the keys of the keyboard', () => {
  /** Presses the key with the real listener for walking, and says where that goes. */
  const walked = (code: string, held = ''): string | null => {
    const turned: Direction[] = [], keys = createKeyboard({ hotkey: e => !!characterHotkeys.keys.binding(placeOf(e)), onTurn: way => turned.push(way) });
    window.dispatchEvent(new KeyboardEvent('keydown', { code, ctrlKey: held === 'ctrl', shiftKey: held === 'shift', metaKey: held === 'cmd', altKey: held === 'alt', cancelable: true }));
    const way = keys.heldDirection;
    keys.destroy();
    return turned.length ? 'turn ' + turned[0] : way !== null ? 'walk ' + way : null;
  };
  /** All that a key does. Walking and the shortcuts are two listeners: a key in both would do two things at once. */
  const all = (code: string, held = '') => [walked(code, held), shortcutFor(placeOf({ code, ctrlKey: held === 'ctrl', metaKey: held === 'cmd', shiftKey: held === 'shift', altKey: held === 'alt' }))].filter(one => one !== null);
  const row = (name: string) => keyTable.keys.find(one => one.name === name)!.keys.flatMap(key => { const [code, held] = key.split('+').reverse(); return all(code, held); });
  /** What walks on with these held. Anything else with them needs a line of its own. */
  const walksOn = { shift: /./, alt: /./, ctrl: /^Numpad/, cmd: /^$/ };

  it('each do one thing, and there is no key without a line or a line without a key', () => {
    const said = keyTable.keys.flatMap(({ keys }) => keys);
    expect(said.filter((one, i) => said.indexOf(one) !== i)).toEqual([]);
    const codes = new Set([...Object.keys(DEFAULT_BINDINGS), ...said.map(key => key.split('+').pop()!),
      ...Array.from({ length: 12 }, (_, i) => 'F' + (i + 1)), ...Array.from({ length: 10 }, (_, i) => ['Digit' + i, 'Numpad' + i]).flat(),
      ...Array.from({ length: 26 }, (_, i) => 'Key' + String.fromCharCode(65 + i)), 'Tab', 'Backspace', 'NumpadEnter']);
    for (const code of codes) {
      expect(all(code).length, code).toBe(said.includes(code) ? 1 : 0);
      for (const [held, on] of Object.entries(walksOn)) {
        const key = held + '+' + code, does = all(code, held);
        if (!said.includes(key)) { expect(does, key).toEqual(on.test(code) && walked(code) !== null ? [walked(code)] : []); continue; }
        expect(does.length, key).toBe(1);
        expect(does, key).not.toEqual(all(code));
      }
    }
    expect(keyTable.keys.filter(one => !one.keys.length || !one.why || !one.history.length)).toEqual([]);
  });

  it('do what their line says', () => {
    const { North, East, South, West } = Direction, straight = [North, East, South, West];
    const corners = [Diagonal.NorthWest, Diagonal.NorthEast, Diagonal.SouthWest, Diagonal.SouthEast];
    expect(row('Arrows or W A S D')).toEqual([...straight, ...straight, ...straight].map(way => 'walk ' + way));
    expect(row('Q E Z C')).toEqual([...corners, ...corners].map(way => 'walk ' + way));
    expect(row('Shift + W A S D')).toEqual([...straight, ...straight, ...straight].map(way => 'turn ' + way));
    expect(row('Alt + Q')).toEqual(['action:loot-nearby']);
    expect(row('1–6')).toEqual([0, 1, 2, 3, 4, 5, 0, 1, 2, 3, 4, 5]);
    expect(row('Shift + 1–6')).toEqual([6, 7, 8, 9, 10, 11]);
    expect(row('Shift + Enter')).toEqual(['stay']);
    expect(['R', 'Space', 'I', 'M', 'Enter', 'Esc', 'F10'].flatMap(row)).toEqual(['action:next-set', 'action:attack', 'action:inventory', 'action:map', 'chat', 'stop', 'help']);
  });

  it('all stand in the list behind F10', () => {
    HTMLDialogElement.prototype.showModal ??= () => {};
    document.documentElement.classList.add('computer');
    const stop = bindDesktopShortcuts(() => {}, () => {});
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'F10', cancelable: true }));
    document.documentElement.classList.remove('computer');
    const lines = document.querySelector('dialog p')!.textContent.split('\n');
    expect(lines).toHaveLength(18);
    expect(lines.flatMap(line => line.split('    ')).filter(line => !/click {3}|^Drag {3}/i.test(line))).toEqual(keyTable.keys.map(({ name, does }) => name + '   ' + does));
    stop();
  });
});

/** All ways in which these can be true or not. */
const subsets = (ids: string[]): Set<string>[] => ids.reduce<Set<string>[]>((all, id) => all.flatMap(one => [one, new Set([...one, id])]), [new Set()]);
const words = Array.from({ length: 24 }, (_, i) => 'word ' + i);
const names = (now: Set<string>) => [...now].join(' + ') || 'nothing';

/** Presses this control in the real rules for the buttons, and says what comes out, by the table's own names for it. */
function runs(button: string, held: With, now: Set<string>, long: boolean): string[] {
  const mode: Mode = now.has('panel') ? 'ui' : 'game';
  const loot = lootPadIn(now);
  const layout = defaultGestures();
  const mods = held.split('+').filter(Boolean) as Button[];
  const pad = (down: boolean): Snapshot => ({
    pressed: new Set([...mods, ...!down || button.endsWith('Stick') ? [] : [button === 'dpad' ? 'up' : button as Button]]),
    left: down && button === 'leftStick' ? [0, -1] : [0, 0],
    right: !down || button !== 'rightStick' ? [0, 0] : held.includes('l2') ? [.8, -.8] : [0, -1],
  });
  let state: Mapping = idle();
  const out: string[] = [];
  const frame = (down: boolean, at: number) => {
    state = mapFrame(state, pad(down), mode, words, at, undefined, layout, loot);
    for (const action of state.actions) {
      const job = typeof action === 'string' ? action : Object.keys(action)[0];
      // Only a direction can repeat in this layout. A second attack, even in the same frame, is a failure.
      if ((job === 'focus' || job === 'lootMove') && out.includes(job)) continue;
      out.push(job);
    }
    if (down && state.held !== null && !out.includes('walk') && !out.includes('diagonal')) out.push(state.held > 3 ? 'diagonal' : 'walk');
  };
  frame(false, 0); frame(false, 16); frame(true, 32);
  if ((button === 'l1' || button === 'l2') && mode === 'game' && state.layer & (button === 'l1' ? 1 : 2)) out.push('layer');
  if (long) frame(true, 700);
  frame(false, long ? 716 : 112);
  return out;
}

describe('the buttons do what the table says', () => {
  // An item is selected or not, so these two are never true together.
  const plain = subsets(['list', 'fight', 'items', 'bodies', 'kill']).filter(now => !now.has('items') || !now.has('bodies'));
  it.each(controlTable.controls.map(control => [controlName(control), control] as const))('%s', (_name, control) => {
    for (const button of control.buttons) for (const held of control.with) {
      if (held.split('+').includes(button)) continue;
      const at = (now: Set<string>, long: boolean) => `${button} ${held} ${long ? 'held' : 'pressed'}: ${names(now)}`;
      for (const now of plain) {
        const press = decided(controlTable, control.press, now)!;
        expect(runs(button, held, now, false), at(now, false)).toEqual([controlTable.actions[press].runs]);
        const long = typeof control.hold === 'string' ? press : decided(controlTable, control.hold, now)!;
        expect(runs(button, held, now, true), at(now, true)).toEqual([controlTable.actions[long].runs]);
      }
      for (const long of [false, true]) {
        // Panel presses and holds, including their modifiers, cannot leak into the game.
        const inPanel = runs(button, held, new Set(['panel', 'items', 'kill']), long);
        if (button === 'options') expect(inPanel).toEqual(['menu']);
        else expect(inPanel.filter(one => !['activate', 'back', 'sheet', 'focus'].includes(one))).toEqual([]);
      }
    }
  });

  it('keeps the essential controls reachable on each panel, with or without a touchpad', () => {
    const needed: Record<string, string[]> = {
      menu:['Select','Back'], bag:['Use or put down','Pick up','Close inventory','Aim','More'],
      shop:['Buy','Sell','Less','More items','Trade','Close shop'], npc:['Say','Type','Bye'],
      chat:['Send','Previous tab','Next tab','Back'], map:['Pan','Walk here','Set or edit marker','Close map'],
      login:['Move','Select'], aim:['Aim','Next target','Use here','Cancel'], death:['Continue'],
    };
    expect(Object.keys(controlTable.panels).sort()).toEqual(Object.keys(needed).sort());
    for (const [id, jobs] of Object.entries(needed)) for (const held of everyWith) {
      const panel = controlTable.panels[id];
      const reachable = everyButton.filter(button => button !== 'touchpad')
        .flatMap(button => [false,true].map(long => panelAction(panel, button, held, long)));
      expect(reachable, id + ' ' + held).toEqual(expect.arrayContaining(jobs));
      for (const long of [false,true]) {
        const touch = panelAction(panel, 'touchpad', held, long);
        if (touch !== '-') expect(reachable, id + ' without touchpad').toContain(touch);
      }
    }
  });

  it('keeps game actions reachable without a touchpad, including the menu route to Map', () => {
    const jobs = new Set<string>();
    for (const button of everyButton.filter(button => button !== 'touchpad')) for (const held of everyWith) {
      if (held.split('+').includes(button)) continue;
      for (const long of [false, true]) for (const job of runs(button, held, new Set(), long)) jobs.add(job);
    }
    for (const job of ['next','stop','use','battle','inventory','next-preset','full-chat','quick-chat','menu','walk','turn','diagonal','cast']) {
      expect(jobs.has(job), job).toBe(true);
    }
    expect(controlTable.pads.noTouchpad).toContain('Options → Map');
  });

  it('a new player starts with what the table says', () => {
    const start = defaultGestures(), told = new Set<string>();
    const named = new Map<string, string>(namedActions.map(({ id, action }) => [id, action]));
    for (const { buttons: [button], with: held, default: said, press, hold } of controlTable.controls) {
      if (!said) continue;
      if (said.gesture === 'stick') {
        expect(controlTable.actions[press.nothing].runs).toBe('turn');
        for (const { id, direction } of turnBindings) { const name = (['stickNorth', 'stickEast', 'stickSouth', 'stickWest'] as const)[direction]; expect(start[name]).toEqual({ press: id, hold: '' }); told.add(name); }
        continue;
      }
      for (const one of held) expect(gestureKey(button as 'r3', one.includes('l1'), one.includes('l2')), button + ' ' + one).toBe(said.gesture);
      expect(start[said.gesture as 'r3'], said.gesture).toEqual({ press: said.press, hold: said.hold });
      told.add(said.gesture);
      expect(named.get(said.press)).toBe(controlTable.actions[press.nothing].runs);
      expect(named.get(said.hold)).toBe(typeof hold === 'string' ? undefined : controlTable.actions[hold.nothing].runs);
    }
    expect([...told].sort()).toEqual([...gestureNames].sort());
    expect(loadLootButton()).toBe(controlTable.hotkeys.loot);
    const words = defaultBindings();
    expect(words.slice(0, slots.length)).toEqual(controlTable.hotkeys.base);
    for (const [layer, held] of everyWith.entries()) if (held) {
      const set = controlTable.hotkeys.layers[held];
      expect(words.slice(layer * slots.length, (layer + 1) * slots.length)).toEqual(slots.map(key => set?.[key] ?? ''));
    }
  });

  it('casts the hotkey of the pressed button in the set that is held', () => {
    for (const [layer, held] of everyWith.entries()) for (const [slot, button] of slots.entries()) {
      const mods = held.split('+').filter(Boolean) as Button[];
      let state: Mapping = idle();
      for (const [at, pressed] of [[0, mods], [16, mods], [32, [...mods, button]]] as const) {
        state = mapFrame(state, { pressed: new Set(pressed), left: [0, 0], right: [0, 0] }, 'game', words, at);
      }
      const control = controlTable.controls.find(row => row.buttons.includes(button) && row.with.includes(held))!;
      const job = controlTable.actions[control.press.nothing].runs;
      expect(state.actions, button + ' ' + held).toEqual([job === 'cast' ? { cast: words[layer * slots.length + slot] } : job]);
    }
  });

  it('walks and turns to all four sides', () => {
    const sides = [['up', [0, -1]], ['right', [1, 0]], ['down', [0, 1]], ['left', [-1, 0]]] as const;
    const after = (snapshot: Partial<Snapshot>) => [0, 16, 32].reduce((state, at) =>
      mapFrame(state, { pressed: new Set(), left: [0, 0], right: [0, 0], ...at === 32 ? snapshot : {} }, 'game', words, at), idle());
    sides.forEach(([dpad, stick], side) => {
      expect(after({ pressed: new Set([dpad]) }).held, dpad).toBe(side);
      expect(after({ left: [...stick] }).held, 'left stick ' + dpad).toBe(side);
      expect(after({ right: [...stick] }).actions, 'right stick ' + dpad).toEqual([{ turn: side }]);
    });
  });
});

/** The situations around the character, made on the map. `pane` needs a screen: scripts/e2e-tv-hud.mjs tries that one. */
const around = ['way', 'fight', 'kill', 'monster', 'thing', 'far', 'somebody'];
/** Without a monster anywhere there is no fight here, and a monster is somebody. */
const possible = subsets(around).filter(now => (!now.has('fight') || now.has('monster') || now.has('far')) && (now.has('somebody') || !now.has('monster') && !now.has('far')));
function meet(now: Set<string>) {
  const tiles: Record<string, Partial<TileActions>> = {};
  if (now.has('way')) tiles['100,100'] = ladder();
  if (now.has('thing')) tiles['101,100'] = door;
  const t = play(tiles);
  const [rat, wolf] = t.creatures;
  if (!now.has('fight')) rat.x = 98; // Two tiles away and calm; else right beside you.
  const there = [...now.has('monster') ? [rat] : [], ...now.has('far') ? [Object.assign(wolf, { x: 95 })] : []];
  // Without a monster it is a player, where no button reaches them.
  if (now.has('somebody') && !there.length) there.push(Object.assign(wolf, { id: ANNA, name: 'Anna', x: 95 }));
  t.creatures.splice(0, 2, ...there);
  t.world.creatureRevision++;
  if (now.has('kill')) {
    const position = { x: 100, y: 99, z: 7 };
    t.bodies['100,99'] = [{ position, thingId: 106, stackPos: 1, item: { id: 106 } } as OpenableThing];
    t.world.onCreatureDied!({ id: 0x40000009, ...position, health: 0 } as WorldCreature);
  }
  t.wait(1000);
  if (now.has('fight') && !now.has('monster')) t.world.onAttackedBy!(WOLF); // From afar.
  const cast = vi.spyOn(t.combat, 'cast');
  return { ...t, did(): string {
    const { climbed, combat, interactions } = t;
    if (document.querySelector('.battle-pick')) return 'battle-list';
    if (document.querySelector('.action-sheet')) return 'tile-menu';
    if (climbed.length) return climbed[0] === '100,100,7' ? 'climb' : 'use';
    if (vi.mocked(interactions.openThing).mock.calls.length) return 'loot';
    if (cast.mock.calls.length) return 'hotkey';
    if (combat.targetId === RAT) return 'near';
    return combat.targetId === WOLF ? 'far' : 'none';
  } };
}

describe('in the game, whatever is around you', () => {
  beforeEach(startClock);
  afterEach(endPlay);
  const control = (button: string) => controlTable.controls.find(one => one.buttons.includes(button) && one.with.includes(''))!;
  /** What it looks like from outside. The near monster is the first target whenever there is one. */
  const looks = (action: string, now: Set<string>) => ['attack', 'next-target'].includes(action) ? now.has('monster') ? 'near' : now.has('far') ? 'far' : 'none' : action === 'show-tile' ? 'none' : action;

  it.each(possible.map(now => [names(now), now] as const))('%s', (_name, now) => {
    for (const [button, index, held] of [['r2', R2, false], ['r3', R3, false], ['r3', R3, true], ['l3', L3, false], ['cross', 0, false]] as const) {
      const t = meet(now);
      if (held) { t.hold(L1, true); t.tap(index); t.hold(L1, false); } else t.tap(index);
      expect(t.did(), button + (held ? ' with L1' : '')).toBe(looks(decided(controlTable, control(button).press, now)!, now));
      endPlay(); startClock();
    }
    const menu = meet(now);
    menu.tap(R3, 700);
    expect(menu.did(), 'r3 held').toBe(decided(controlTable, control('r3').hold as Cells, now));
    endPlay(); startClock();
    const fight = meet(now);
    fight.tap(L3); fight.tap(L3, 700);
    expect(fight.combat.targetId, 'l3 held').toBe(0);
  });
});
