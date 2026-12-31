import type { DiscoverProtocol, Point, Reveal, Town } from '../../discover/state';
import type { InputPacket } from '../common/InputPacket';
import { OutputPacket } from '../common/OutputPacket';
import { ClientOp } from './opcodes';

const CHANNEL = 70;
const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

export function choices(text: string): OutputPacket {
  const out = new OutputPacket();
  out.addU8(ClientOp.Extended);
  out.addU8(CHANNEL);
  out.addString(text);
  return out;
}

export function readChoices(packet: InputPacket): string | undefined {
  const channel = packet.getU8(), length = packet.getU16();
  if (channel !== CHANNEL) { packet.skip(length); return; }
  const bytes = packet.getBytes(length);
  try { return decoder.decode(bytes); } catch { return; }
}

const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const string = (v: unknown): v is string => typeof v === 'string';
const strings = (v: unknown): v is string[] => Array.isArray(v) && v.every(string);
const positive = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v > 0;
const rank = (v: unknown) => v === 1 || v === 2 || v === 3;
const optional = (v: unknown) => v === undefined || string(v);

function point(v: unknown): v is Point {
  return object(v) && string(v.id) && string(v.kind) && string(v.town) && optional(v.place)
    && [v.x, v.y, v.z].every(Number.isFinite) && rank(v.weight) && rank(v.level)
    && typeof v.been === 'boolean' && optional(v.nudge) && optional(v.title) && optional(v.lang)
    && (v.played === undefined || v.played === true) && (v.warnings === undefined || strings(v.warnings))
    && (v.alone === undefined || v.alone === 'yes' || v.alone === 'maybe' || v.alone === 'no');
}

function reveal(v: unknown): v is Reveal {
  if (!object(v) || !string(v.id)) return false;
  if (v.no !== undefined) return v.no === 'go-there' || v.no === 'unknown' || v.no === 'later';
  if (!optional(v.lang)) return false;
  if (v.level === 2) return typeof v.been === 'boolean' && string(v.nudge) && (v.warnings === undefined || strings(v.warnings));
  return v.level === 3 && v.been === true && string(v.title) && string(v.story)
    && positive(v.part) && positive(v.parts) && v.part <= v.parts;
}

/** A trail's next step and the line that calls there come together. A mistake there costs them, not the story. */
function checkNext(v: { opened?: string; call?: string }): void {
  if (string(v.opened) && v.opened && string(v.call) && v.call.trim() && [...v.call].length <= 130) return;
  delete v.opened;
  delete v.call;
}

/** One word for each warning, or none at all. */
function checkMarks(v: { warnings?: string[]; marks?: string[] }): void {
  if (!strings(v.marks) || v.marks.length !== v.warnings?.length) delete v.marks;
}

/** What only newer lists say. A mistake there costs that one thing, not the list. */
function checkExtras(v: Point): void {
  if (!string(v.when) || !v.when.trim() || [...v.when].length > 40) delete v.when;
  if (!string(v.trail) || !v.trail.trim() || !positive(v.step) || !positive(v.steps) || v.step > v.steps) {
    delete v.trail;
    delete v.step;
    delete v.steps;
  }
  if (!optional(v.teaser)) delete v.teaser;
  if (v.locked !== true) delete v.locked;
  if (v.mission !== true) delete v.mission;
  if (!positive(v.tiles)) delete v.tiles;
}

const town = (v: unknown): v is Town => object(v) && string(v.name) && Number.isFinite(v.x) && Number.isFinite(v.y);

export const discover: DiscoverProtocol = {
  build(request, spanish) {
    const command = 'cursor' in request ? 'list ' + (request.cursor ?? '-') : 'hint ' + request.id + ' ' + request.level;
    return choices('d1 ' + command + (spanish ? ' es' : ''));
  },
  parse(text) {
    if (text === 'can discover-v1') return 'offer';
    const page = text.startsWith('d1 page ');
    if (!page && !text.startsWith('d1 reveal ')) return;
    let v: unknown;
    try { v = JSON.parse(text.slice(page ? 8 : 10)); } catch { return; }
    if (!page) {
      if (!reveal(v)) return;
      if ('nudge' in v) checkMarks(v);
      if ('story' in v) checkNext(v);
      return { reveal: v };
    }
    if (!object(v)) return;
    if (v.no === 'later') return { page: { no: v.no } };
    const { rev, next, total, langs, points, towns } = v;
    if (string(rev) && (next === null || string(next)) && (total === 0 || positive(total))
      && strings(langs) && Array.isArray(points) && points.every(point)) {
      points.forEach(checkMarks);
      points.forEach(checkExtras);
      return { page: { rev, next, total, langs, points, towns: Array.isArray(towns) && towns.every(town) ? towns : undefined } };
    }
  },
};
