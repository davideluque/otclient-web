import type { WirePosition } from '../net/common/types';

/** `login`: outside the game world. */
export type Mood = 'login' | 'town' | 'wilderness' | 'dungeon';
export interface Zone {
  x1:number; x2:number; y1:number; y2:number; z1:number; z2:number; mood:Mood; name?:string;
}

/** A listed zone decides first: some towns, such as Kazordoon, are built
 * below ground. Any other floor below ground is a dungeon. */
export function moodAt(pos: WirePosition | null, zones: readonly Zone[]): Mood {
  if (!pos) return 'login';
  return zones.find(r => pos.x >= r.x1 && pos.x <= r.x2 && pos.y >= r.y1 &&
    pos.y <= r.y2 && pos.z >= r.z1 && pos.z <= r.z2)?.mood ?? (pos.z > 7 ? 'dungeon' : 'wilderness');
}

/** A new area counts after this long, so its music never starts for a step over the border. */
const SETTLE_MS = 3000, SETTLE_AGAIN_MS = 6000;
/** Entering and leaving the game happens once, with no border to step over again. */
const DOOR_MS = 1000;
/** Music plays at least this long before the next area can change it. */
const KEEP_MS = 25000;

export function watchMood(change: (mood:Mood) => void) {
  let current: Mood | null = null;
  let candidate: Mood | null = null;
  let timer: ReturnType<typeof setTimeout>;
  let changedAt = 0;
  return {
    update(mood:Mood) {
      if (mood === candidate) return;
      clearTimeout(timer);
      candidate = mood;
      if (mood !== current) {
        const wait = mood === 'login' || current === 'login' ? DOOR_MS
          : current === null ? SETTLE_MS : Math.max(SETTLE_AGAIN_MS, changedAt + KEEP_MS - performance.now());
        timer = setTimeout(() => { current = mood; changedAt = performance.now(); change(mood); },wait);
      }
    },
    destroy() { clearTimeout(timer); },
  };
}

export function fade(mix:(fraction:number) => void, done:() => void) {
  const started = performance.now();
  mix(0);
  const timer = setInterval(() => {
    const fraction = Math.min(1,(performance.now()-started)/2000);
    mix(fraction);
    if (fraction === 1) { clearInterval(timer); done(); }
  },50);
  return () => clearInterval(timer);
}
