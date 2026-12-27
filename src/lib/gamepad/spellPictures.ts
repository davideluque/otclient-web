import type { SpellDef } from '../spells';
import { MID, all, box, dot, line, paint, ring, type Shape, type Sign, type Tint } from './actionIcons';

/**
 * Small pictures for the spells without a painted one in /assets/spells/, made like
 * those of the actions. The words of a spell say what it is: "flam" is fire, "mas"
 * is an area, "hur" a wave. So a spell a server adds has a fitting picture too.
 */
type Element = 'fire' | 'ice' | 'earth' | 'energy' | 'death' | 'holy' | 'physical';

const tints: Record<Element | 'healing' | 'support', Tint> = {
  fire: { base: [72, 18, 12], glow: [95, 48, 14] }, ice: { base: [16, 42, 68], glow: [38, 74, 84] },
  earth: { base: [26, 46, 16], glow: [46, 68, 24] }, energy: { base: [44, 20, 68], glow: [62, 36, 88] },
  death: { base: [30, 26, 36], glow: [38, 32, 50] }, holy: { base: [70, 52, 14], glow: [88, 70, 28] },
  physical: { base: [58, 24, 20], glow: [72, 34, 26] }, healing: { base: [12, 48, 72], glow: [28, 78, 92] },
  support: { base: [18, 50, 50], glow: [30, 72, 66] },
};
/** The two colours of a sign on a rune. */
const inks: Record<Element, [string, string]> = {
  fire: ['#e2572b', '#b5301a'], ice: ['#3f93d6', '#2468a8'], earth: ['#5c9a35', '#3d7020'], energy: ['#9a55d6', '#6d32a6'],
  death: ['#4a4058', '#2c2438'], holy: ['#d69a22', '#a87212'], physical: ['#a8584a', '#7c3a30'],
};
const elementWords: Record<string, Element> = { flam: 'fire', frigo: 'ice', tera: 'earth', pox: 'earth', vis: 'energy', mort: 'death', san: 'holy' };

/** The words for a vocation, and the colour it gets. */
const vocationWords: Record<string, Element> = { eq: 'physical', ico: 'physical', sac: 'holy', san: 'holy', dru: 'ice', ven: 'energy', tio: 'earth', mon: 'earth' };

const both = (...shapes: Shape[]): Shape => (x, y) => Math.max(...shapes.map(shape => shape(x, y)));
const scaled = (shape: Shape, by: number): Shape => (x, y) => shape(MID + (x - MID) / by, MID + (y - MID) / by) * by;

const shapes: Record<Element, Sign> = {
  fire: { main: all(dot(MID, 22, 7), dot(17.5, 15.5, 4.6), dot(19.5, 11, 2.8), dot(21, 8, 1.4)), over: all(dot(MID, 24, 3.4), dot(MID, 19.8, 1.8)), overLight: '#ffd36b', overDark: '#ff9b3d' },
  ice: { main: all(line(MID, 8, MID, 29, 1.3), line(9.4, 13.2, 27.6, 23.8, 1.3), line(27.6, 13.2, 9.4, 23.8, 1.3), ring(MID, MID, 5, 1)) },
  earth: { main: both(dot(9.5, MID, 14), dot(27.5, MID, 14)), over: line(MID, 11.5, MID, 26, .8), overLight: '#4d8a2c', overDark: '#3d7020' },
  energy: { main: all(line(23, 7.5, 13.5, 19, 1.9), line(13.5, 19, 23.5, 18, 1.9), line(23.5, 18, 14, 29.5, 1.9)) },
  death: { main: all(dot(MID, 16, 8), box(MID, 25, 4.4, 3.6)), over: all(dot(15, 16.5, .9), dot(22, 16.5, .9)), overLight: '#1a1622', overDark: '#1a1622' },
  holy: { main: all(dot(MID, MID, 5), ...[0, 1, 2, 3, 4, 5, 6, 7].map(i => { const a = i * Math.PI / 4, x = Math.cos(a), y = Math.sin(a); return line(MID + 8 * x, MID + 8 * y, MID + 11 * x, MID + 11 * y, 1.1); })) },
  physical: { main: all(line(14, 24, 27, 9.5, 1.8), line(11, 20.5, 17.5, 27, 1.3), line(14, 24, 9.5, 28.5, 1.4)) },
};
const spear = all(line(9.5, 27.5, 27, 10, 1.2), line(27, 10, 20, 11, 1.4), line(27, 10, 26, 17, 1.4), line(9.5, 27.5, 9.5, 22.5, 1), line(9.5, 27.5, 14.5, 27.5, 1));
const fist = all(...[11, 16, 21, 26].map(x => box(x, 14, 1.5, 4.5)), box(MID, 23.5, 9, 3.2));
const cross = all(box(MID, MID, 3, 9.5), box(MID, MID, 9.5, 3));
const shield = both(box(MID, 19, 8.5, 9), dot(10, 12, 17), dot(27, 12, 17));
const eye: Sign = { main: both(dot(MID, 9, 13.5), dot(MID, 28, 13.5)), over: dot(MID, MID, 2.4), overLight: '#26345c', overDark: '#26345c' };
const upward = all(line(11, 18, MID, 10.5, 1.6), line(MID, 10.5, 26, 18, 1.6), line(11, 26.5, MID, 19, 1.6), line(MID, 19, 26, 26.5, 1.6));
const people = all(dot(13, 13.5, 3.2), dot(24, 13.5, 3.2), box(13, 23, 4, 4.5), box(24, 23, 4, 4.5));
const house: Sign = { main: all(line(9.5, 17.5, MID, 10, 1.6), line(MID, 10, 27.5, 17.5, 1.6), box(MID, 22.5, 6.5, 5)), over: box(MID, 24.5, 1.6, 3), overLight: '#26345c', overDark: '#26345c' };
const paw = all(dot(MID, 22.5, 5), dot(11, 16, 2.5), dot(15.8, 11, 2.5), dot(21.2, 11, 2.5), dot(26, 16, 2.5));
const bubble: Sign = { main: all(box(MID, 16, 11, 7.5), box(13, 25.5, 2.5, 3)), over: all(line(MID, 11.5, MID, 16, 1.1), dot(MID, 20, 1.3)), overLight: '#26345c', overDark: '#26345c' };

/** What stands around a sign: a ring for an area, an arc for a wave, a floor for what lies on the ground, two walls for a wall, dots for the stronger ones. */
function around(has: (word: string) => boolean, onGround: boolean): Shape[] {
  const wall = has('grav') && has('mas'), marks: Shape[] = [];
  if (wall) marks.push(box(4, MID, 1, 9), box(33, MID, 1, 9));
  else if (has('mas')) marks.push(ring(MID, MID, 15.5, .9));
  else if (has('hur') || has('ulus')) marks.push((x, y) => Math.max(ring(13, MID, 17.5, 1.1)(x, y), 25 - x));
  // The dots stand below the sign, or in the corners outside a ring.
  const below = has('max') ? [13.5, MID, 23.5] : has('gran') || has('amp') ? [16, 21] : has('med') ? [10, 27] : has('infir') || has('min') || has('dis') ? [MID] : [];
  if (has('mas') && !wall) marks.push(...[[5, 5], [32, 5], [5, 32]].slice(0, below.length).map(([x, y]) => dot(x, y, 1.6)));
  else marks.push(...below.map(x => dot(x, 33.5, 1.3)));
  if (onGround) marks.push(box(MID, 33.5, 9, .9));
  return marks;
}

function signOf({ words, group }: SpellDef): [Sign, Tint] {
  const said = words.split(' '), has = (word: string) => said.includes(word);
  const vocation = said.map(word => vocationWords[word]).filter(Boolean).pop();
  const element = said.map(word => elementWords[word]).filter(Boolean).pop() ?? 'physical', drawn = shapes[element];
  if (group === 'conjure') {
    if (has('res')) return [{ main: paw }, tints[vocation ?? 'support']];
    if (has('con')) return [{ main: all(spear, ...around(has, false)) }, tints[element]];
    const [overLight, overDark] = inks[element];
    return [{ main: all(box(MID, MID, 8.5, 11), ...around(has, said[0] === 'adevo')), over: words === 'adori blank' ? undefined : scaled(drawn.main, .62), overLight, overDark }, tints[element]];
  }
  if (group === 'healing') {
    const sign = has('sio') ? people : said[0] === 'utura' ? all(scaled(cross, .8), ring(MID, MID, 12.5, 1)) : cross;
    return [{ main: all(sign, ...around(has, false)) }, said[0] === 'exana' ? tints[element] : tints[vocation ?? 'healing']];
  }
  if (group === 'support') {
    if (/^al/.test(words)) return [house, tints.support];
    if (has('sio') || has('other')) return [{ main: people }, tints.support];
    if (has('vid') || said[0] === 'exiva') return [eye, tints.support];
    if (said[0] === 'uteta') return [{ ...drawn, main: all(scaled(drawn.main, .8), ring(MID, MID, 14, 1)) }, tints[vocation ?? element]];
    return [{ main: all(said[0] === 'utamo' || has('res') ? shield : upward, ...around(has, false)) }, tints[vocation ?? 'support']];
  }
  const sign = has('pug') || has('nia') ? { main: fist } : has('con') || has('sonu') ? { main: spear } : drawn;
  // "utori" stays on the monster for a while, like what lies on the ground.
  return [{ ...sign, main: all(sign.main, ...around(has, said[0] === 'utori')) }, tints[element]];
}

const drawn = new Map<string, string>();
const once = (id: string, draw: () => string): string => {
  let url = drawn.get(id);
  // A browser without room for a canvas now may have it later.
  if (!url && (url = draw())) drawn.set(id, url);
  return url;
};
export const paintedSpellUrl = (spell: SpellDef): string => once(spell.group + spell.words, () => paint(...signOf(spell)));
/** For the player's own words. */
export const ownWordsUrl = (): string => once('own words', () => paint(bubble));
