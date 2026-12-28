import { controllerDefaults } from '../controls/defaults';
import { pushedSticks } from '../firstTouch';
import { buttons, type Button, type Snapshot } from './mapping';

export const controls = [...buttons, 'leftX+', 'leftX-', 'leftY+', 'leftY-', 'rightX+', 'rightX-', 'rightY+', 'rightY-'] as const;
export type Control = typeof controls[number];
export type Source = { button: number } | { axis: number; neutral: number; active: number };
export type Profile = Record<Control, Source | null>;
export interface RawPad {
  id: string;
  mapping: string;
  buttons: readonly { value: number; pressed: boolean }[];
  axes: readonly number[];
}
const standardOrder: Button[] = ['cross','circle','square','triangle','l1','r1','l2','r2','create','options','l3','r3','up','down','left','right'];
export function standardProfile(): Profile {
  const profile = {} as Profile;
  standardOrder.forEach((name, button) => { profile[name] = { button }; });
  profile.touchpad = { button:17 }; // Button 16 belongs to the system.
  controls.slice(buttons.length).forEach((name, i) => {
    profile[name] = { axis: Math.floor(i / 2), neutral: 0, active: i % 2 === 0 ? 1 : -1 };
  });
  return profile;
}

const cardinals = ['up','right','down','left'] as const;
type Cardinal = typeof cardinals[number];
type Hat = { axis: number; rest: number; tolerance: number; sectors: {value: number; directions: Cardinal[]}[] };
const hats = new WeakMap<Profile, Hat | null>();

function calibratedHat(profile: Profile): Hat | null {
  const up = profile.up;
  if (!up || !('axis' in up)) return null;
  if (hats.has(profile)) return hats.get(profile) ?? null;
  const points: {value: number; direction: Cardinal}[] = [];
  for (const direction of cardinals) {
    const source = profile[direction];
    if (!source || !('axis' in source) || source.axis !== up.axis) break;
    points.push({value:source.active, direction});
  }
  let hat: Hat | null = null;
  if (points.length === 4) {
    points.sort((a,b) => a.value-b.value);
    const step = (points[3].value-points[0].value)/6;
    const regular = points.every((point,i) => {
      const next = points[(i+1)%4];
      return Math.abs(cardinals.indexOf(point.direction)-cardinals.indexOf(next.direction)) % 2 === 1
        && Math.abs(point.value-points[0].value-i*2*step) < step/2;
    });
    if (step > 0 && regular) {
      const sectors = points.map(p => ({value:p.value, directions:[p.direction]}));
      for (let i = 1; i < points.length; i++) {
        sectors.push({value:(points[i-1].value+points[i].value)/2, directions:[points[i-1].direction,points[i].direction]});
      }
      // The remaining diagonal lies outside the sampled cardinals, at
      // the end of the normalized axis with room for one more sector.
      const wrap = points[0].value + 1 > 1 - points[3].value ? points[0].value-step : points[3].value+step;
      sectors.push({value:wrap, directions:[points[3].direction,points[0].direction]});
      hat = {axis:up.axis,rest:up.neutral,tolerance:step/2,sectors};
    }
  }
  hats.set(profile,hat);
  return hat;
}

/** The buttons that are down, by number. A trigger under a light touch says pressed before it has travelled (#707). */
export function rawButtons(pad: Pick<RawPad, 'buttons'>): number[] {
  return pad.buttons.flatMap((b, i) => b.value > .5 || b.pressed && !b.value ? [i] : []);
}

export function normalize(pad: RawPad, profile: Profile, previous?: ReadonlySet<Button>): Snapshot {
  const rawButtons = pad.buttons, axes = pad.axes;
  function value(control: Control): number {
    const src = profile[control];
    if (!src) return 0;
    if ('button' in src) {
      const b = rawButtons[src.button];
      if (!b) return 0;
      // Browsers mark an analog trigger pressed at a light touch (#707): read its travel.
      if ((control === 'l2' || control === 'r2') && b.value > 0) return b.value;
      return b.pressed ? 1 : b.value;
    }
    const raw = axes[src.axis] ?? src.neutral;
    // A hat encodes positions on ONE axis. Two cardinal positions on the
    // same side of neutral cannot be distinguished by signed magnitude.
    if (control === 'up' || control === 'down' || control === 'left' || control === 'right') {
      return Math.abs(raw - src.active) < 0.12 ? 1 : 0;
    }
    // Some browsers say 0 until a trigger was moved once, also where it rests at -1: that is not half a pull.
    if ((control === 'l2' || control === 'r2') && raw === 0) return 0;
    return Math.max(0, Math.min(1, (raw - src.neutral) / (src.active - src.neutral)));
  }
  const hat = calibratedHat(profile);
  const raw = hat && axes[hat.axis];
  const sector = hat && raw != null ? hat.sectors.find(s => {
    const distance = Math.abs(raw-s.value);
    return distance <= hat.tolerance && distance < Math.abs(raw-hat.rest);
  }) : undefined;
  const pressed = new Set(buttons.filter(name => {
    // The long triggers count early and stay down until clearly let go. Both alike: L2 with R2 is a spell, not an attack.
    if (name === 'l2' || name === 'r2') return value(name) >= (previous?.has(name) ? controllerDefaults.trigger.release : controllerDefaults.trigger.press);
    if (hat && cardinals.includes(name as Cardinal)) return sector?.directions.includes(name as Cardinal);
    return value(name) > .5;
  }));
  return {
    pressed,
    hatDiagonal: sector?.directions.length === 2,
    left: [value('leftX+') - value('leftX-'), value('leftY+') - value('leftY-')],
    right: [value('rightX+') - value('rightX-'), value('rightY+') - value('rightY-')],
  };
}

export function hasNavigation(profile: Profile): boolean {
  if (!profile.cross || !profile.circle || !profile.options) return false;
  return (['up','down','left','right'] as const).every(key => !!profile[key])
    || (['leftX+','leftX-','leftY+','leftY-'] as const).every(key => !!profile[key]);
}

export function loadProfile(pad: RawPad): Profile | null {
  try {
    const saved = JSON.parse(localStorage.getItem('jamera.pad.' + pad.id) ?? 'null');
    if (saved === 'standard') return standardProfile();
    // Profiles saved before touchpad calibration have no entry for it.
    if (saved && typeof saved === 'object' && !('touchpad' in saved)) saved.touchpad = null;
    if (saved && controls.every((name) => {
      const src = saved[name];
      if (src === null) return true;
      return src && (Number.isInteger(src.button) && src.button >= 0 && src.button < pad.buttons.length
        || Number.isInteger(src.axis) && src.axis >= 0 && src.axis < pad.axes.length
        && Number.isFinite(src.active) && Number.isFinite(src.neutral) && src.active !== src.neutral);
    }) && hasNavigation(saved)) return saved as Profile;
  } catch { /* Storage can be disabled. */ }
  return pad.mapping === 'standard' ? standardProfile() : null;
}
export function saveProfile(id: string, profile: Profile | 'standard'): void {
  try { localStorage.setItem('jamera.pad.' + id, JSON.stringify(profile)); } catch { /* Session profile remains usable. */ }
}

export function createDevice(onFrame: (pad: Gamepad | null, time: number, switching: boolean, pads: readonly (Gamepad | null)[]) => void,
  read: () => (Gamepad | null)[] = () => navigator.getGamepads?.() ?? [],
  request = requestAnimationFrame, cancel = cancelAnimationFrame, firstPad?: number) {
  // Gamepad objects may be mutated in place. Remember button levels, never the snapshot.
  const activity = new Map<number,{id:string; held:boolean[]; pushed:[boolean,boolean]; lastPress:number; frame:number}>();
  let frame = 0, sequence = 0;
  let previous: {id:string; index:number} | null = null;
  let raf = 0;
  let running = true;
  function readPads(): (Gamepad | null)[] {
    try { return read(); } catch { return []; }
  }
  const tick = (now: number) => {
    const pads = readPads();
    frame++;
    let selected: Gamepad | null = null;
    let latest = 0;
    let pushedPad: Gamepad | null = null;
    for (const pad of pads) {
      if (!pad?.connected) continue;
      let entry = activity.get(pad.index);
      if (!entry || entry.id !== pad.id) {
        // The press that loaded controller support happened before the first frame.
        const loadedBy = pad.index === firstPad;
        if (loadedBy) firstPad = undefined;
        entry = {id:pad.id,held:[],pushed:[true,true],lastPress:loadedBy ? ++sequence : 0,frame};
        activity.set(pad.index,entry);
      }
      entry.frame = frame;
      const rawButtons = pad.buttons;
      for (let i = 0; i < rawButtons.length; i++) {
        const down = rawButtons[i].pressed || rawButtons[i].value > .6;
        if (down && !entry.held[i]) entry.lastPress = ++sequence;
        entry.held[i] = down;
      }
      entry.held.length = rawButtons.length;
      const pushed = pushedSticks(pad);
      if (pushed.some((on,i) => on && !entry.pushed[i])) pushedPad = pad;
      entry.pushed = pushed;
      if (entry.lastPress > latest) { selected = pad; latest = entry.lastPress; }
    }
    // While no button chose a controller, a stick can, once it was seen at rest.
    const first = !selected && pushedPad && activity.get(pushedPad.index);
    if (first) { selected = pushedPad; first.lastPress = ++sequence; }
    for (const [index,entry] of activity) if (entry.frame !== frame) activity.delete(index);
    // Clear held actions before emitting a different controller, including equal ids in different slots.
    const switching = !!(previous && selected && (selected.id !== previous.id || selected.index !== previous.index));
    if (switching) selected = null;
    if (!selected) previous = null;
    else if (!previous) previous = {id:selected.id,index:selected.index};
    onFrame(selected,now,switching,pads);
    if (running) raf = request(tick);
  };
  raf = request(tick);
  return {
    readSelected() {
      if (!running || !previous) return null;
      const pad = readPads()[previous.index];
      return pad?.connected && pad.id === previous.id ? pad : null;
    },
    destroy() { running = false; cancel(raf); },
  };
}

/** Capture the largest axis displacement, including hats resting outside [-1, 1]. */
export function captureSource(pad: RawPad, neutral: readonly number[]): Source | null {
  const button = pad.buttons.findIndex((b) => b.pressed || b.value > 0.6);
  if (button >= 0) return { button };
  let best = 0.12;
  let result: Source | null = null;
  pad.axes.forEach((active, axis) => {
    const delta = Math.abs(active - neutral[axis]);
    if (delta > best) {
      best = delta;
      result = { axis, neutral: neutral[axis], active };
    }
  });
  return result;
}

export function forgetProfile(id: string): void {
  try { localStorage.removeItem('jamera.pad.' + id); } catch { /* Storage unavailable. */ }
}
export function consumeProfileReset(): void {
  const url = new URL(location.href);
  if (url.searchParams.get('reset-pad') !== '1') return;
  try {
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const key = localStorage.key(i);
      if (key?.startsWith('jamera.pad.')) localStorage.removeItem(key);
    }
  } catch { /* Storage unavailable. */ } finally {
    url.searchParams.delete('reset-pad');
    history.replaceState(history.state,'',url.href);
  }
}
