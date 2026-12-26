import { activeFamily, buttonName, hasTouchpad, slotButtons } from './buttonNames';
import type { Button } from './mapping';

/** The Hotkeys page is drawn on this many units; the picture of the controller stands in the middle of it. */
export const PICTURE = { width: 860, height: 500 };
const SCALE = .92, MID_X = 430, MID_Y = 265;
type Point = readonly [x: number, y: number];

/** Xbox and Nintendo have the left stick above the D-pad. */
const stickAbove = () => { const family = activeFamily(); return family === 'xbox' || family === 'nintendo'; };

const half = (side: 1 | -1): string => [[100, -103, 140, -110, 164, -98], [192, -86, 203, -58, 210, -18], [222, 42, 231, 108, 221, 150],
  [213, 184, 180, 190, 161, 160], [143, 132, 130, 103, 106, 92], [92, 86, 60, 85, 0, 85]]
  .map(([a, b, c, d, e, f]) => `C${side * a} ${b} ${side * c} ${d} ${side * e} ${f}`).join('');

const faces: Partial<Record<Button, { at: Point; path: string; color: string }>> = {
  triangle: { at: [140, -69], path: 'M12 5L19 17.500H5z', color: '#6fe0b4' },
  circle: { at: [171, -38], path: 'M12 5.200a6.800 6.800 0 1 0 .01 0z', color: '#ff9086' },
  cross: { at: [140, -7], path: 'M6 6L18 18M18 6L6 18', color: '#9cc4ff' },
  square: { at: [109, -38], path: 'M6 6H18V18H6z', color: '#f4a6d4' },
};

const text = (x: number, y: number, words: string, color: string) =>
  `<text x="${x}" y="${y}" text-anchor="middle" font-size="19" font-weight="800" fill="${color}">${words}</text>`;

/** The controller in use, with what is held lit and the chosen button marked. Two shapes: sticks side by side, or the left one above. */
export function padPicture(held: readonly Button[], chosen: string): string {
  const family = activeFamily(), symbols = family === 'playstation' || family === 'unknown', touch = hasTouchpad();
  const edge = (button: Button) => held.includes(button) || chosen === button ? '#fff2c4' : '#0b0705';
  const fill = (button: Button) => held.includes(button) ? '#f0d68a' : 'url(#pad-dark)';
  const ink = (button: Button) => held.includes(button) ? '#0b0705' : '#efe6d2';
  const shoulder = (side: 1 | -1, trigger: Button, bumper: Button) => {
    const x = (value: number) => side * value;
    return `<path d="M${x(86)} -122C${x(86)} -146 ${x(92)} -162 ${x(108)} -164L${x(140)} -162C${x(158)} -160 ${x(166)} -142 ${x(167)} -122z" fill="${fill(trigger)}" stroke="${edge(trigger)}" stroke-width="2.500"/>`
      + `<path d="M${x(82)} -92L${x(84)} -108C${x(86)} -117 ${x(92)} -118 ${x(100)} -118L${x(150)} -116C${x(166)} -115 ${x(172)} -106 ${x(176)} -92z" fill="${fill(bumper)}" stroke="${edge(bumper)}" stroke-width="2.500"/>`
      + text(x(126), -138, buttonName(trigger), ink(trigger)) + text(x(126), -100, buttonName(bumper), ink(bumper));
  };
  const face = slotButtons.map(button => {
    const shape = faces[button];
    if (!shape) return '';
    const [x, y] = shape.at, on = chosen === button;
    return `<circle cx="${x}" cy="${y}" r="17" fill="#0b0705"/><circle cx="${x}" cy="${y}" r="15" fill="${on ? '#46361a' : 'url(#pad-cap)'}" stroke="${on ? '#f0d68a' : '#8d7a5a'}" stroke-width="${on ? 3 : 1.5}"/>`
      + (symbols ? `<path transform="translate(${x - 10} ${y - 10}) scale(.833)" d="${shape.path}" fill="none" stroke="${shape.color}" stroke-width="2.800" stroke-linejoin="round" stroke-linecap="round"/>`
        : text(x, y + 6.500, buttonName(button), '#efe6d2'));
  }).join('');
  const stick = ([x, y]: Point, on: boolean) => `<circle cx="${x}" cy="${y}" r="35" fill="#0b0705"/><circle cx="${x}" cy="${y}" r="32" fill="url(#pad-well)" stroke="${on ? '#f0d68a' : '#8d7a5a'}" stroke-width="${on ? 3 : 1.5}"/>`
    + `<circle cx="${x}" cy="${y - 1}" r="23" fill="url(#pad-stick)" stroke="#0b0705" stroke-width="2"/><circle cx="${x}" cy="${y - 1}" r="15" fill="none" stroke="#120c08" stroke-width="1.500" opacity=".7"/>`;
  const upper: Point = [-140, -38], lower: Point = [-62, 42];
  const [cross, left] = stickAbove() ? [lower, upper] : [upper, lower];
  const arrows = [0, 90, 180, 270].map(turn => `<g transform="translate(${cross[0]} ${cross[1]}) rotate(${turn})"><path d="M-9 -34H9V-17L0 -8L-9 -17z" fill="url(#pad-cap)" stroke="#8d7a5a" stroke-width="1.500" stroke-linejoin="round"/><path d="M0 -30L4.500 -23.500H-4.500z" fill="#b9aa8e"/></g>`).join('');
  const small = (button: Button, x: number, y: number) => `<rect x="${x - 4.5}" y="${y}" width="9" height="19" rx="4.500" fill="url(#pad-cap)" stroke="${chosen === button ? '#f0d68a' : '#8d7a5a'}" stroke-width="${chosen === button ? 3 : 1.3}"/>`;
  const middle = touch
    ? `<path d="M-74 -89H74C75 -60 74 -30 68 -8C66 -2 62 1 56 1H-56C-62 1 -66 -2 -68 -8C-74 -30 -75 -60 -74 -89z" fill="url(#pad-touch)" stroke="${chosen === 'touchpad' ? '#f0d68a' : '#0b0705'}" stroke-width="${chosen === 'touchpad' ? 4 : 2.5}"/>` + small('create', -94, -80) + small('options', 94, -80)
    : small('create', -30, -48) + small('options', 30, -48);
  const color = (id: string, from: string, to: string) => `<linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${from}"/><stop offset="1" stop-color="${to}"/></linearGradient>`;
  return `<defs>${color('pad-plate', '#d9ccb0', '#75674f')}${color('pad-dark', '#6a5a43', '#3a2c1e')}${color('pad-mid', '#3a2d20', '#1c140e')}${color('pad-touch', '#e6dabf', '#b9aa8a')}`
    + `${color('pad-cap', '#3b2d20', '#120c08')}${color('pad-stick', '#6a5a43', '#241a12')}<radialGradient id="pad-well"><stop offset=".6" stop-color="#120c08"/><stop offset="1" stop-color="#3a2c1e"/></radialGradient></defs>`
    + `<g transform="translate(${MID_X} ${MID_Y}) scale(${SCALE})"><g transform="translate(0 -17)">${shoulder(-1, 'l2', 'l1')}${shoulder(1, 'r2', 'r1')}</g>`
    + ([1, -1] as const).map(side => `<path d="M0 -92H${side * 78}${half(side)}V-92z" fill="url(#pad-plate)" stroke="#0b0705" stroke-width="3" stroke-linejoin="round"/>`).join('')
    + `<path d="M-84 -90H84C86 -52 88 -26 84 -6C96 2 104 18 104 42C104 64 98 78 88 84C60 83 -60 83 -88 84C-98 78 -104 64 -104 42C-104 18 -96 2 -84 -6C-88 -26 -86 -52 -84 -90z" fill="url(#pad-mid)" stroke="#0b0705" stroke-width="2"/>`
    + middle + arrows + face + stick(left, chosen === 'l3') + stick([62, 42], chosen === 'r3' || chosen === 'stick') + '</g>';
}

/** Where a label stands and the line from it to its button. */
export interface Place { x: number; y: number; width: number; side: 'left' | 'right' | 'top' | 'bottom'; line: readonly Point[] }
const right = (y: number, ...line: Point[]): Place => ({ x: 660, y: y - 26, width: 200, side: 'right', line: [...line, [660, y]] });
export function placeOf(spot: Button | 'stick' | 'walk'): Place {
  const above = stickAbove(), touch = hasTouchpad();
  switch (spot) {
    case 'r2': return right(122, [585, 120]);
    case 'r1': return right(180, [592, 155], [640, 180]);
    case 'triangle': return right(238, [572, 194], [600, 190], [640, 238]);
    case 'circle': return right(296, [602, 235], [622, 252], [640, 296]);
    case 'cross': return right(354, [568, 271], [640, 354]);
    case 'square': return right(412, [524, 243], [540, 300], [640, 412]);
    case 'create': return { x: 206, y: 40, width: 160, side: 'top', line: [...(touch ? [[345, 191], [345, 183]] : [[402, 222]]) as Point[], [363, 166], [363, 106], [330, 92]] };
    case 'options': return { x: 494, y: 40, width: 160, side: 'top', line: [...(touch ? [[515, 191], [515, 183]] : [[458, 222]]) as Point[], [497, 166], [497, 106], [530, 92]] };
    case 'touchpad': return { x: 370, y: 40, width: 120, side: 'top', line: [[430, 186], [430, 92]] };
    case 'l3': return above ? { x: 0, y: 200, width: 200, side: 'left', line: [[272, 230], [232, 226], [200, 226]] }
      : { x: 180, y: 436, width: 205, side: 'bottom', line: [[373, 304], [373, 436]] };
    case 'r3': return { x: 400, y: 436, width: 205, side: 'bottom', line: [[487, 304], [487, 436]] };
    case 'stick': return { x: 625, y: 446, width: 235, side: 'bottom', line: [[516, 312], [600, 440], [640, 452]] };
    default: return { x: 0, y: above ? 278 : 230, width: 200, side: 'left', line: above ? [[345, 304], [200, 304]] : [[277, 230], [232, 256], [200, 256]] };
  }
}

const path = (points: readonly Point[], color: string, width: number) =>
  `<polyline points="${points.map(point => point.join(',')).join(' ')}" fill="none" stroke="${color}" stroke-width="${width}" stroke-linejoin="round"/>`;
export function lineTo({ line }: Place, on: boolean): string {
  const [x, y] = line[0];
  return path(line, '#0b0705', on ? 6 : 4.5) + path(line, on ? '#f0d68a' : '#b9aa8e', on ? 3 : 1.6)
    + `<circle cx="${x}" cy="${y}" r="${on ? 5 : 3.5}" fill="${on ? '#f0d68a' : '#efe6d2'}" stroke="#0b0705" stroke-width="1.500"/>`;
}
