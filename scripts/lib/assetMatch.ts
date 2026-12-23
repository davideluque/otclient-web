// Says whether the official files and a server's items.otb describe the same
// items: ids, flags, and the MD5 of each item's first picture.

import { createHash } from 'node:crypto';
import { OtbFlags, OtbGroups, type OtbFile, type OtbItem } from '../../src/lib/otb';
import { CELL_BYTES, type Appearances } from './officialAppearances';
import { hexHash, isBlankHash } from './itemAttributes';

export type Verdict = 'MATCH' | 'DOES NOT MATCH' | 'INCONCLUSIVE';

export interface MatchReport {
  verdict: Verdict;
  lines: string[];
  /** Share of compared pictures that are identical, 0 to 1; null when none could be compared. */
  pictures: number | null;
}

interface MatchInput {
  otb: OtbFile;
  appearances: Appearances;
  /** Outfits the server's data files mention. */
  lookTypes: ReadonlySet<number>;
  /** Cells of an item's first frame, all layers; undefined when it has no appearance. */
  firstFrame: (clientId: number) => number[] | undefined;
  /** Items the server hides although the game files show something. */
  hidden: ReadonlySet<number>;
  /** Sprite ids the appearances use but no sheet contains. */
  missingSprites: readonly number[];
  readCell: (id: number) => Uint8Array;
}

type FlagCheck = readonly [name: string, flag: number, server: (item: OtbItem) => boolean];
const bit = (mask: number) => (item: OtbItem) => (item.flags & mask) !== 0;
const group = (value: number) => (item: OtbItem) => item.group === value;

/** The converter takes these from items.otb, so a difference only hints at another version. */
const FLAG_CHECKS: readonly FlagCheck[] = [
  ['stackable', 6, bit(OtbFlags.Stackable)],
  ['fluid container', 19, group(OtbGroups.Fluid)],
  ['splash', 12, group(OtbGroups.Splash)],
  ['ground', 1, group(OtbGroups.Ground)],
  ['container', 5, group(OtbGroups.Container)],
  ['pickupable', 18, bit(OtbFlags.Pickupable)],
  ['blocking', 13, bit(OtbFlags.BlockSolid)],
];

/** The hash ItemEditor stores: every cell bottom row first, as BGR0, with 0x11 where transparent. */
export function pictureHash(cells: readonly number[], readCell: (id: number) => Uint8Array): string {
  const md5 = createHash('md5');
  const out = new Uint8Array(CELL_BYTES);
  for (const id of cells) {
    const rgba = readCell(id);
    for (let y = 0; y < 32; y++) for (let x = 0; x < 32; x++) {
      const from = (y * 32 + x) * 4;
      const to = ((31 - y) * 32 + x) * 4;
      const visible = rgba[from + 3] !== 0;
      out[to] = visible ? rgba[from + 2] : 0x11;
      out[to + 1] = visible ? rgba[from + 1] : 0x11;
      out[to + 2] = visible ? rgba[from] : 0x11;
      out[to + 3] = 0;
    }
    md5.update(out);
  }
  return md5.digest('hex');
}

const MAX_LISTED = 12;
const listIds = (ids: readonly number[]) =>
  ids.slice(0, MAX_LISTED).join(', ') + (ids.length > MAX_LISTED ? `, and ${ids.length - MAX_LISTED} more` : '');

export function compareWithServer({ otb, appearances, lookTypes, firstFrame, hidden, missingSprites, readCell }: MatchInput): MatchReport {
  const items = otb.items.filter(({ clientId }) => clientId >= 100);
  const missing = items.filter(({ clientId }) => !appearances.objects.has(clientId));
  const visibleMissing = missing.filter(({ spriteHash }) => !isBlankHash(spriteHash)).map(({ clientId }) => clientId);
  const shared = items.filter(({ clientId }) => appearances.objects.has(clientId));
  const highest = (ids: Iterable<number>) => Math.max(0, ...ids);
  const lines = [
    `items.otb ${otb.version.majorVersion}.${otb.version.minorVersion}, ${items.length} items up to id ${highest(items.map((i) => i.clientId))}`,
    `game files: ${appearances.objects.size} items up to id ${highest(appearances.objects.keys())}`,
    `items without a picture in the game files: ${missing.length}, of which ${missing.length - visibleMissing.length} are invisible on the server too`
      + (visibleMissing.length > 0 ? ` (placeholders: ${listIds(visibleMissing)})` : ''),
  ];

  if (hidden.size > 0) lines.push(`items the server hides, left empty: ${hidden.size} (${listIds([...hidden])})`);
  if (missingSprites.length > 0) lines.push(`sprites no sheet contains (placeholders): ${missingSprites.length} (${listIds(missingSprites)})`);

  let worstFlagShare = 0;
  for (const [name, flag, server] of FLAG_CHECKS) {
    const different = shared.filter((item) => server(item) !== appearances.objects.get(item.clientId)!.flags.has(flag));
    worstFlagShare = Math.max(worstFlagShare, different.length / Math.max(1, shared.length));
    lines.push(`${name}: ${different.length} differences${different.length > 0 ? ` (${listIds(different.map((i) => i.clientId))})` : ''}`);
  }

  let compared = 0;
  const changed: number[] = [];
  for (const item of shared) {
    // Blank pictures agree with any other blank one and would only inflate the result.
    if (!item.spriteHash || isBlankHash(item.spriteHash)) continue;
    const cells = firstFrame(item.clientId);
    if (!cells) continue;
    compared++;
    if (pictureHash(cells, readCell) !== hexHash(item.spriteHash)) changed.push(item.clientId);
  }
  const pictures = compared === 0 ? null : (compared - changed.length) / compared;
  lines.push(pictures === null
    ? 'pictures: items.otb has no picture hashes to compare'
    : `pictures: ${(pictures * 100).toFixed(1)}% of ${compared} are identical${changed.length > 0 ? ` (different: ${listIds(changed)})` : ''}`);

  const missingLooks = [...lookTypes].filter((id) => !appearances.outfits.has(id)).sort((a, b) => a - b);
  lines.push(`outfits the server mentions: ${lookTypes.size}, not in the game files: ${missingLooks.length}`
    + (missingLooks.length > 0 ? ` (${listIds(missingLooks)})` : ''));

  return { verdict: judge(items.length, shared.length, worstFlagShare, pictures), lines, pictures };
}

/** Enough identical pictures settle it: another item list would shift nearly all of them. */
function judge(items: number, shared: number, worstFlagShare: number, pictures: number | null): Verdict {
  if (items === 0 || shared < items / 2 || worstFlagShare > 0.05) return 'DOES NOT MATCH';
  if (pictures === null) return 'INCONCLUSIVE';
  if (pictures >= 0.95) return 'MATCH';
  return pictures < 0.5 ? 'DOES NOT MATCH' : 'INCONCLUSIVE';
}
