import type { WirePosition } from '../net/common/types';

export type Mood = 'town' | 'wilderness' | 'dungeon';
export interface Zone {
  x1:number; x2:number; y1:number; y2:number; z1:number; z2:number; mood:Mood; name?:string;
}

/** A listed zone decides first: some towns, such as Kazordoon, are built
 * below ground. Any other floor below ground is a dungeon. */
export function moodAt(pos: WirePosition, zones: readonly Zone[]): Mood {
  return zones.find(r => pos.x >= r.x1 && pos.x <= r.x2 && pos.y >= r.y1 &&
    pos.y <= r.y2 && pos.z >= r.z1 && pos.z <= r.z2)?.mood ?? (pos.z > 7 ? 'dungeon' : 'wilderness');
}

export function watchMood(change: (mood:Mood) => void) {
  let current: Mood | null = null;
  let candidate: Mood | null = null;
  let timer: ReturnType<typeof setTimeout>;
  return {
    update(mood:Mood) {
      if (mood === candidate) return;
      clearTimeout(timer);
      candidate = mood;
      if (mood !== current) timer = setTimeout(() => { current = mood; change(mood); },3000);
    },
    destroy() { clearTimeout(timer); },
  };
}

export function crossfade(mix:(fraction:number) => void, done:() => void) {
  const started = performance.now();
  mix(0);
  const timer = setInterval(() => {
    const fraction = Math.min(1,(performance.now()-started)/2000);
    mix(fraction);
    if (fraction === 1) { clearInterval(timer); done(); }
  },50);
  return () => clearInterval(timer);
}
