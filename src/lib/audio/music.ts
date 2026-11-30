import type { WirePosition } from '../net/common/types';

export type Mood = 'town' | 'wilderness' | 'dungeon';
export interface Zone {
  x1:number; x2:number; y1:number; y2:number; z1:number; z2:number; mood:Mood; name?:string;
}

export function moodAt(pos: WirePosition, zones: readonly Zone[]): Mood {
  if (pos.z > 7) return 'dungeon';
  return zones.find(r => pos.x >= r.x1 && pos.x <= r.x2 && pos.y >= r.y1 &&
    pos.y <= r.y2 && pos.z >= r.z1 && pos.z <= r.z2)?.mood ?? 'wilderness';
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
