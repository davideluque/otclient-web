// Collects what the server does with each item from its data folder:
// items.xml, the door tables and the Lua actions. The scripts are read as
// text, never run, so ids they compute at run time are reported instead.

import type { ItemKnowledgeJson, IdRanges } from '../../src/lib/jamera/itemKnowledge';
import { OtbFlags, OtbGroups, type OtbFile } from '../../src/lib/otb';

export interface ServerScript {
  /** Path below the data folder, for messages. */
  path: string;
  text: string;
}

export interface ServerData {
  itemsXml: string;
  /** Every .lua file of data/lib and data/scripts. */
  scripts: ServerScript[];
}

export interface RoleExtraction {
  json: ItemKnowledgeJson;
  /** Registrations and tables the text reader could not resolve. */
  unresolved: string[];
}

interface XmlItem {
  name: string;
  /** Direct attributes, keys and values lower-cased, in file order. */
  attributes: Array<[string, string]>;
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const unescapeXml = (text: string) => text.replace(/&(\w+);/g, (all, name: string) => ENTITIES[name] ?? all);

function xmlAttributes(tag: string): Map<string, string> {
  return new Map([...tag.matchAll(/([\w-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)]
    .map((m) => [m[1].toLowerCase(), unescapeXml(m[2] ?? m[3])]));
}

export function parseItemsXml(xml: string): Map<number, XmlItem> {
  const items = new Map<number, XmlItem>();
  let current: XmlItem | null = null;
  let depth = 0;
  // Comments are matched as well, so that tags inside them are skipped.
  for (const [, closing, name, body, selfClosing] of xml
    .matchAll(/<!--[\s\S]*?-->|<(\/?)(item|attribute)\b((?:"[^"]*"|'[^']*'|[^>"'])*?)(\/?)>/g)) {
    if (name === undefined) continue;
    if (name === 'item') {
      if (closing) { current = null; continue; }
      const attributes = xmlAttributes(body);
      const first = Number(attributes.get('id') ?? attributes.get('fromid'));
      const last = Number(attributes.get('id') ?? attributes.get('toid'));
      const item: XmlItem = { name: attributes.get('name') ?? '', attributes: [] };
      for (let id = first; id <= last; id++) items.set(id, item);
      current = selfClosing ? null : item;
      depth = 0;
    } else if (closing) {
      depth--;
    } else {
      if (depth === 0 && current) {
        const attributes = xmlAttributes(body);
        current.attributes.push([(attributes.get('key') ?? '').toLowerCase(), (attributes.get('value') ?? '').toLowerCase()]);
      }
      if (!selfClosing) depth++;
    }
  }
  return items;
}

// --- Lua, read as text ---

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const stripLuaComments = (text: string) => text.replace(/--\[\[[\s\S]*?\]\]/g, '').replace(/--[^\n]*/g, '');

const blankStrings = (text: string) => text.replace(/"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'/g, (all) => ' '.repeat(all.length));

/** The text between the braces of `name = { ... }`, or null. */
function luaTable(text: string, name: string): string | null {
  const start = new RegExp(`(?:^|[^\\w.])${escapeRegExp(name)}\\s*=\\s*\\{`).exec(text);
  if (!start) return null;
  const from = start.index + start[0].length;
  let depth = 1;
  for (let i = from; i < text.length; i++) {
    if (text[i] === '{') depth++;
    else if (text[i] === '}' && --depth === 0) return text.slice(from, i);
  }
  return null;
}

/** The text between the innermost braces around `at`, or null. `code` has no strings. */
function tableAround(code: string, at: number): string | null {
  let depth = 0;
  let from = at - 1;
  for (; from >= 0; from--) {
    if (code[from] === '}') depth++;
    else if (code[from] === '{' && depth-- === 0) break;
  }
  if (from < 0) return null;
  depth = 0;
  for (let to = at; to < code.length; to++) {
    if (code[to] === '{') depth++;
    else if (code[to] === '}' && depth-- === 0) return code.slice(from + 1, to);
  }
  return null;
}

/** Table text with everything inside nested braces removed. */
function topLevel(table: string): string {
  let depth = 0;
  let out = '';
  for (const char of table) {
    if (char === '{') depth++;
    if (depth === 0) out += char;
    if (char === '}') depth--;
  }
  return out;
}

const numbers = (text: string) => [...text.matchAll(/(?<![\w.])\d+(?![\w.])/g)].map((m) => Number(m[0]));
const tableKeys = (table: string) => [...topLevel(table).matchAll(/\[\s*(\d+)\s*\]\s*=/g)].map((m) => Number(m[1]));

/** What `for _, value in pairs(table)` goes over: the plain numbers, and the source of every other value. */
function tableValues(table: string): { ids: number[]; others: string[] } {
  const ids: number[] = [];
  const others: string[] = [];
  let depth = 0;
  const entries = [''];
  for (const char of table) {
    if ('{(['.includes(char)) depth++;
    else if ('})]'.includes(char)) depth--;
    if (depth === 0 && (char === ',' || char === ';')) entries.push('');
    else entries[entries.length - 1] += char;
  }
  for (const entry of entries) {
    const value = entry.replace(/^\s*(?:\[[^\]]*\]|[A-Za-z_]\w*)\s*=(?!=)/, '').trim();
    if (/^\d+$/.test(value)) ids.push(Number(value));
    else if (value || entry.trim()) others.push(value.replace(/\s+/g, ' '));
  }
  return { ids, others };
}

interface ScriptAction {
  ids: Set<number>;
  /** Bodies of the action's own functions. */
  bodies: string[];
}

interface ScriptActions {
  actions: ScriptAction[];
  /** The script with the text of every string blanked. */
  code: string;
  /** Where `call` is used: by which actions, or null when the reader cannot tell. */
  users: (call: RegExp) => Set<ScriptAction> | null;
}

/** End of the block that the keyword at `start` (`function`, `do`) opens, or -1. `code` has no strings. */
function blockEnd(code: string, start: number): number {
  let depth = 0;
  // `for` and `while` open their block with `do`.
  const words = /(?<![\w.:])(?:(function|if|do|repeat)|(end|until))\b/g;
  words.lastIndex = start;
  for (let word = words.exec(code); word; word = words.exec(code)) {
    depth += word[1] ? 1 : -1;
    if (depth === 0) return words.lastIndex;
  }
  return -1;
}

/** The actions one file registers with `<action>:id(...)`. `library` holds shared tables and constants. */
function scriptActions(script: string, library: string, unresolved: (what: string) => void): ScriptActions {
  const table = (name: string) => luaTable(script, name) ?? luaTable(library, name);
  /** A plain number only: the value of an expression is not worked out. */
  const constant = (name: string): number | null => {
    const assignment = new RegExp(`(?:^|[^\\w.])${escapeRegExp(name)}\\s*=(?!=)\\s*`);
    for (const text of [script, library]) {
      const match = assignment.exec(text);
      if (!match) continue;
      const value = /^(\d+)(?![\w.])\s*(?![\s+*/%^<>=~]|-(?!-)|\.\.|and\b|or\b)/.exec(text.slice(match.index + match[0].length));
      return value && Number(value[1]);
    }
    return null;
  };
  const code = blankStrings(script);

  // Files reuse a variable for one registration after another, so an action
  // is a variable from one assignment to the next. Other events hold null.
  const declared = [...code.matchAll(/(?<![\w.])(\w+)\s*=\s*([A-Z]\w*)\(/g)].map((m) => ({
    name: m[1], at: m.index, action: m[2] === 'Action' ? { ids: new Set<number>(), bodies: [] } as ScriptAction : null,
  }));
  const owner = (name: string, at: number) => declared.findLast((d) => d.name === name && d.at < at);
  const actions = declared.flatMap(({ action }) => action ?? []);

  const functions: Array<{ from: number; to: number; action: ScriptAction | null }> = [];
  for (const m of code.matchAll(/(?<![\w.])(?:function\s+(\w+)\s*[.:]\s*\w+|(\w+)\.\w+\s*=\s*function)\s*\(/g)) {
    const from = m.index + m[0].indexOf('function');
    const to = blockEnd(code, from);
    const variable = owner(m[1] ?? m[2], m.index);
    if (to < 0 || !variable) continue;
    functions.push({ from, to, action: variable.action });
    variable.action?.bodies.push(code.slice(from, to));
  }
  const users = (call: RegExp) => {
    const found = new Set<ScriptAction>();
    for (const { index } of code.matchAll(call)) {
      const inside = functions.find(({ from, to }) => from <= index && index < to);
      if (inside) { if (inside.action) found.add(inside.action); continue; }
      // A shared helper can only belong to the file's one event, if there is just one.
      if (declared.length !== 1 && actions.length > 0) return null;
      actions.forEach((action) => found.add(action));
    }
    return found;
  };

  /** `part` of a match in `code`, with its strings. */
  const written = (match: RegExpExecArray, part: string | undefined) => {
    if (part === undefined) return undefined;
    const from = match.index + match[0].indexOf(part);
    return script.slice(from, from + part.length);
  };
  const loops = [...code.matchAll(/for\s+(\w+)\s*(?:,\s*(\w+)\s*)?(?:in\s+i?pairs\(\s*([\w.]+|\{(?:[^{}]|\{[^{}]*\})*\})\s*\)|=\s*([\w.]+)\s*,\s*([\w.]+))\s*do\b/g)].map((m) => {
    const to = blockEnd(code, m.index + m[0].length - 'do'.length);
    return { from: m.index, to: to < 0 ? code.length : to, variables: [m[1], m[2]], table: written(m, m[3]), first: m[4], last: m[5] };
  });

  for (const call of script.matchAll(/(\w+):id\(((?:[^()]|\([^()]*\))*)\)/g)) {
    const ids = owner(call[1], call.index)?.action?.ids;
    if (!ids) continue;
    // The innermost loop around the call that names the variable.
    const loopOf = (name: string) =>
      loops.findLast(({ from, to, variables }) => from < call.index && call.index < to && variables.includes(name));
    for (const argument of call[2].split(',').map((part) => part.trim())) {
      if (/^\d+$/.test(argument)) { ids.add(Number(argument)); continue; }
      const field = /^table\.unpack\((\w+)\.(\w+)\)$/.exec(argument);
      const loop = loopOf(field ? field[1] : argument);
      if (loop && !loop.table) {
        const [first, last] = [loop.first, loop.last].map((v) => /^\d+$/.test(v) ? Number(v) : constant(v));
        if (first !== null && last !== null) {
          for (let id = first; id <= last; id++) ids.add(id);
          continue;
        }
      }
      const source = loop?.table && (loop.table.startsWith('{') ? loop.table.slice(1, -1) : table(loop.table));
      if (loop && source) {
        if (!field && argument !== loop.variables[0]) {
          const values = tableValues(source);
          values.ids.forEach((id) => ids.add(id));
          if (values.others.length > 0) unresolved(`${call[0]}, where ${argument} is ${values.others.join(', ')}`);
          if (values.ids.length + values.others.length > 0) continue;
        }
        const found = field
          ? [...source.matchAll(new RegExp(`\\b${field[2]}\\s*=\\s*\\{([^}]*)\\}`, 'g'))].flatMap((m) => numbers(m[1]))
          : argument === loop.variables[0] ? tableKeys(source) : [];
        if (found.length > 0) { found.forEach((id) => ids.add(id)); continue; }
      }
      const value = /^[A-Za-z_][\w.]*$/.test(argument) && !loop ? constant(argument) : null;
      if (value !== null) ids.add(value);
      else unresolved(call[0]);
    }
  }
  return { actions, code, users };
}

/** Sorted ids with runs of three or more written as [first, last]. */
export function toRanges(ids: Iterable<number>): IdRanges {
  const sorted = [...new Set(ids)].sort((a, b) => a - b);
  const out: IdRanges = [];
  for (let i = 0; i < sorted.length;) {
    let end = i;
    while (end + 1 < sorted.length && sorted[end + 1] === sorted[end] + 1) end++;
    if (end - i >= 2) out.push([sorted[i], sorted[end]]);
    else for (let k = i; k <= end; k++) out.push(sorted[k]);
    i = end + 1;
  }
  return out;
}

/** `function <name>(...) ... end` in the shared scripts, without the text of its strings, or ''. */
function luaFunction(library: string, name: string): string {
  const code = blankStrings(library);
  const from = code.search(new RegExp(`(?<![\\w.:])function\\s+${escapeRegExp(name)}\\s*\\(`));
  const to = from < 0 ? -1 : blockEnd(code, from);
  return to < 0 ? '' : code.slice(from, to);
}

/** The ids that `Tile:isRopeSpot` looks for, and those `onUseRope` takes besides. */
function ropeSpotIds(library: string): number[] {
  const listed = [...luaFunction(library, 'Tile:isRopeSpot').matchAll(/\btable\.contains\(\s*(?:\{([^}]*)\}|(\w+))/g)]
    .flatMap(([, list, name]) => numbers(list ?? luaTable(library, name) ?? ''));
  const conditions = [...luaFunction(library, 'onUseRope').matchAll(/\b(?:else)?if\b((?:(?!\bthen\b)[\s\S])*:isRopeSpot\((?:(?!\bthen\b)[\s\S])*)\bthen\b/g)];
  return [...listed, ...conditions.flatMap(([, condition]) => [...condition.matchAll(/:getItemById\((\d+)\)/g)].map((m) => Number(m[1])))];
}

const DOOR_TABLES = ['KeyDoorTable', 'CustomDoorTable', 'QuestDoorTable', 'LevelDoorTable'];

export function extractRoles(data: ServerData, otb: OtbFile): RoleExtraction {
  const unresolved: string[] = [];
  const xml = parseItemsXml(data.itemsXml);
  const scripts = data.scripts.map(({ path, text }) => ({ path, text: stripLuaComments(text) }));
  const library = scripts.filter(({ path }) => /^(lib|scripts\/lib)\//.test(path)).map(({ text }) => text).join('\n');

  // Everything below is keyed by server id; clientIds() translates at the end.
  const stairs = new Set<number>();
  const ladders = new Set<number>();
  const floorChange = new Set<number>();
  const doors = new Set<number>();
  const distRead = new Set<number>();
  const useRead = new Set<number>();
  for (const item of otb.items) {
    if (item.flags & OtbFlags.AllowDistRead) distRead.add(item.serverId);
    if (item.flags & OtbFlags.Readable) useRead.add(item.serverId);
    if (item.group === OtbGroups.Door) doors.add(item.serverId);
  }
  const setIf = (set: Set<number>, id: number, on: boolean) => { if (on) set.add(id); else set.delete(id); };
  for (const [id, { name, attributes }] of xml) {
    for (const [key, value] of attributes) {
      if (key === 'floorchange') {
        floorChange.add(id);
        if (/stair/i.test(name)) stairs.add(id);
        else if (/ladder/i.test(name)) ladders.add(id);
      } else if (key === 'type' && value === 'door') doors.add(id);
      else if (key === 'allowdistread') setIf(distRead, id, /^(1|true|yes)$/.test(value));
      else if (key === 'readable' || key === 'writeable') setIf(useRead, id, /^(1|true|yes)$/.test(value));
    }
  }
  for (const name of DOOR_TABLES) {
    const table = luaTable(library, name);
    if (table === null) unresolved.push(`${name} (door table) not found`);
    else for (const m of table.matchAll(/\b(?:lockedDoor|closedDoor|openDoor)\s*=\s*(\d+)/g)) doors.add(Number(m[1]));
  }

  const food = new Set<number>();
  const scriptedItems = new Set<number>();
  const climb = new Set<number>();
  const ropes = new Set<number>();
  /** Also other tools, and those can jam. */
  const ropeTools = new Set<number>();
  for (const { path, text } of scripts) {
    // The server skips files whose name starts with '#'.
    if (!path.startsWith('scripts/') || /(^|\/)#/.test(path)) continue;
    // The door ids are collected into lists at run time; the tables above cover them.
    const report = (what: string) => { if (!DOOR_TABLES.some((name) => text.includes(name))) unresolved.push(`${path}: ${what}`); };
    const { actions, code, users } = scriptActions(text, library, report);
    for (const { ids } of actions) ids.forEach((id) => scriptedItems.add(id));
    /** A method is given with its colon. */
    const usersOf = (call: string) => {
      const found = users(new RegExp(`${call.startsWith(':') ? '' : '(?<![\\w.:]|function\\s+)'}${call}\\(`, 'g'));
      if (!found) unresolved.push(`${path}: which action calls ${call}()`);
      return found ?? [];
    };
    for (const { ids, bodies } of usersOf(':feed')) {
      // Ids registered without an entry in the food table do nothing.
      const looked = bodies.length > 0 ? bodies.join('\n') : code;
      const tables = [...new Set([...looked.matchAll(/(?<![\w.])(\w+)\[/g)].map((m) => m[1]))];
      const keys = new Set(tables.flatMap((name) => tableKeys(luaTable(text, name) ?? '')));
      for (const id of ids) if (keys.size === 0 || keys.has(id)) food.add(id);
    }
    for (const { ids } of usersOf(':moveUpstairs')) ids.forEach((id) => climb.add(id));
    for (const { ids, bodies } of usersOf('onUseRope')) {
      const only = !/\bonUse(?!Rope\b)[A-Z]\w*\(/.test(bodies.join('\n'));
      ids.forEach((id) => (only ? ropes : ropeTools).add(id));
    }
    // A list of tools: { ids = { ... }, callback = onUseRope }, in either order.
    for (const { index } of code.matchAll(/=\s*onUseRope\b(?!\s*\()/g)) {
      const ids = numbers(/\bids\s*=\s*\{([^}]*)\}/.exec(tableAround(code, index) ?? '')?.[1] ?? '');
      if (ids.length === 0) unresolved.push(`${path}: which items use onUseRope`);
      ids.forEach((id) => ropes.add(id));
    }
  }

  const ropeSpots = ropeSpotIds(library);
  if ((ropeSpots.length === 0) !== (ropes.size + ropeTools.size === 0)) {
    unresolved.push(ropeSpots.length === 0 ? 'Tile:isRopeSpot (where a rope leads up) not found' : 'which items are ropes');
  }

  const closedDoors = new Set<number>();
  const scripted = new Set<number>();
  const useable = new Set<number>(climb);
  const moveable = new Set<number>();
  const names: Record<string, string> = {};
  for (const { serverId, clientId, flags, group } of otb.items) {
    if (clientId <= 0) continue;
    const has = (bit: number) => (flags & bit) !== 0;
    const fixed = !has(OtbFlags.Pickupable);
    if (has(OtbFlags.Moveable)) moveable.add(serverId);
    if (doors.has(serverId)) {
      // An open door stays a walk target: using it would slam it shut.
      if (has(OtbFlags.BlockSolid)) { closedDoors.add(serverId); useable.add(serverId); }
    } else if (group === OtbGroups.Container || (fixed && has(OtbFlags.Useable))) {
      useable.add(serverId);
    } else if (fixed && scriptedItems.has(serverId)) {
      // What blocks the way can only be used; the rest can also be walked on.
      if (has(OtbFlags.BlockSolid)) useable.add(serverId); else scripted.add(serverId);
    }
    const name = xml.get(serverId)?.name;
    if (name && (!fixed || group === OtbGroups.Container)) names[clientId] = name;
  }
  climb.forEach((id) => ladders.add(id));

  const clientIds = (ids: Iterable<number>): IdRanges => {
    const out: number[] = [];
    for (const id of ids) {
      const clientId = otb.serverToClient.get(id);
      if (clientId) out.push(clientId);
    }
    return toRanges(out);
  };
  return {
    json: {
      format: 'otc-web-items-1',
      floorChange: clientIds(floorChange), stairs: clientIds(stairs), ladders: clientIds(ladders),
      doors: clientIds(doors), closedDoors: clientIds(closedDoors),
      food: clientIds(food), scripted: clientIds(scripted),
      distRead: clientIds(distRead), useRead: clientIds(useRead),
      useable: clientIds(useable), moveable: clientIds(moveable),
      ropeSpots: clientIds(ropeSpots), ropes: [...clientIds(ropes), ...clientIds(ropeTools)],
      names,
    },
    unresolved,
  };
}
