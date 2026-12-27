import { ParseError } from '../parseError';
import type { WireData } from './assetPipeline';

/** Client ids: single ones, or [first, last] for a run. */
export type IdRanges = Array<number | [number, number]>;

/**
 * What a server does with its items, keyed by client id. Servers whose
 * items.otb has no doors, floor changes or known ids (the 8.60 set) keep
 * this in items.xml and Lua; `npm run assets:roles` collects it into this file.
 */
export interface ItemKnowledgeJson {
  format: 'otc-web-items-1';
  /** Stepping on it changes the floor. `stairs` and `ladders` name the obvious ones. */
  floorChange: IdRanges;
  stairs: IdRanges;
  /** Also holds ladders and grates that have to be used. */
  ladders: IdRanges;
  doors: IdRanges;
  closedDoors: IdRanges;
  food: IdRanges;
  /** Fixed, walkable objects with a server action. */
  scripted: IdRanges;
  /** Look shows the text. */
  distRead: IdRanges;
  /** Use opens the text window. */
  useRead: IdRanges;
  /** A tap uses these: containers, closed doors, ladders, levers. */
  useable: IdRanges;
  moveable: IdRanges;
  /** A rope used on a tile with one of these leads up. Sets made before 27 December 2026 have neither this nor `ropes`. */
  ropeSpots?: IdRanges;
  /** What works as a rope there, the best first. */
  ropes?: IdRanges;
  /** Names of items that can be carried or opened. */
  names: Record<string, string>;
}

const ID_FIELDS = [
  'floorChange', 'stairs', 'ladders', 'doors', 'closedDoors', 'food',
  'scripted', 'distRead', 'useRead', 'useable', 'moveable',
] as const;
type IdField = typeof ID_FIELDS[number];

function readIds(value: unknown, field: string): Set<number> {
  const ids = new Set<number>();
  if (!Array.isArray(value)) throw new ParseError(`Item roles: "${field}" is missing`);
  for (const entry of value as unknown[]) {
    const [first, last] = Array.isArray(entry) ? entry as unknown[] : [entry, entry];
    if (!isId(first) || !isId(last) || last < first) throw new ParseError(`Item roles: bad id in "${field}"`);
    for (let id = first; id <= last; id++) ids.add(id);
  }
  return ids;
}

const isId = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value > 0 && value <= 0xffff;

/** Turn the roles file into what the interaction layer needs. Throws ParseError on a bad file. */
export function parseItemKnowledge(text: string): WireData {
  let json: Partial<Record<string, unknown>> | null;
  try {
    json = JSON.parse(text) as Partial<Record<string, unknown>> | null;
  } catch {
    throw new ParseError('Item roles: not a JSON file');
  }
  if (json?.format !== 'otc-web-items-1') throw new ParseError('Item roles: unknown format');
  const ids = {} as Record<IdField, Set<number>>;
  for (const field of ID_FIELDS) ids[field] = readIds(json[field], field);
  if (!json.names || typeof json.names !== 'object') throw new ParseError('Item roles: "names" is missing');

  const walkOnTransitions = new Map<number, string>();
  ids.ladders.forEach((id) => walkOnTransitions.set(id, 'ladder'));
  ids.stairs.forEach((id) => walkOnTransitions.set(id, 'stairs'));
  const itemNames = new Map(Object.entries(json.names as Record<string, string>).map(([id, name]) => [Number(id), name]));
  // "lit torch" and "torch": whatever has a lit form is a light.
  const lit = new Set([...itemNames.values()].filter(name => name.startsWith('lit ')));
  return {
    walkOnTransitions,
    sceneryIds: ids.doors,
    floorChangeIds: ids.floorChange,
    useableIds: ids.useable,
    moveableIds: ids.moveable,
    objectRoles: {
      food: ids.food, scripted: ids.scripted, closedDoors: ids.closedDoors, doors: ids.doors,
      distRead: ids.distRead, useRead: ids.useRead,
      lights: new Set([...itemNames].filter(([, name]) => lit.has(name) || lit.has('lit ' + name)).map(([id]) => id)),
      ropeSpots: readIds(json.ropeSpots ?? [], 'ropeSpots'), ropes: readIds(json.ropes ?? [], 'ropes'),
    },
    itemNames,
  };
}
