import type { WirePosition } from '../net/common/types';
import { crossfade, moodAt, watchMood, type Mood, type Zone } from './music';

interface Track {file:string; credit:string}
type Playlists = Record<Mood,Track[]>;
const primer = 'data:audio/wav;base64,UklGRjQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YRAAAACAgICAgICAgICAgICAgICA';

export function startMusic(position:() => WirePosition, volume:() => number, world:string, credit:(text:string)=>void) {
  const base = new URL('audio/',document.baseURI);
  const abort = new AbortController();
  const Context = window.AudioContext || (window as Window & {webkitAudioContext?:typeof AudioContext}).webkitAudioContext;
  let context:AudioContext | undefined;
  try { if (Context) context = new Context(); } catch { /* HTML volume remains available. */ }
  function channel() {
    const el = new Audio();
    let gain: GainNode | undefined;
    if (context) {
      gain = context.createGain();
      context.createMediaElementSource(el).connect(gain); gain.connect(context.destination);
    }
    el.preload = 'none'; el.src = primer;
    return {el,gain,level:0};
  }
  const channels = [channel(),channel()];
  type Channel = typeof channels[number];
  const queues = new Map<Mood,Track[]>();
  let playlists: Playlists | undefined;
  let zones: Zone[] = [];
  let active: Channel | null = null;
  let incoming: Channel | null = null;
  let mood: Mood | null = null;
  let cancelFade: (() => void) | null = null;
  let gap: ReturnType<typeof setTimeout>;
  let disposed = false;
  function refreshVolume() {
    for (const c of channels) {
      const value = volume()/100*c.level;
      if (c.gain) c.gain.gain.value = value;
      else c.el.volume = value;
    }
  }
  function resume() {
    if (document.hidden || disposed) return;
    if (context?.state === 'suspended') void context.resume().catch(() => {});
    for (const c of channels) if (c.el.paused && (c === active || c === incoming || c.el.src === primer)) {
      void c.el.play().catch(() => { /* Keep current music until the next gesture. */ });
    }
  }
  function visibility() {
    if (document.hidden) channels.forEach(c => c.el.pause());
    else resume();
  }
  function play(next:Mood) {
    if (!playlists || disposed) return;
    clearTimeout(gap); cancelFade?.(); cancelFade = null;
    const old = active;
    const c = channels.find(ch => ch !== active)!;
    c.el.onplaying = null; c.el.onended = null; c.el.pause();
    incoming = c; mood = next;
    let queue = queues.get(next);
    if (!queue?.length) {
      queue = (playlists[next] ?? []).slice();
      for (let i=queue.length-1;i>0;i--) {
        const j=Math.floor(Math.random()*(i+1)); [queue[i],queue[j]]=[queue[j],queue[i]];
      }
      queues.set(next,queue);
    }
    const track = queue.pop();
    if (!track) {incoming = null; return;}
    const url = new URL(track.file,base);
    if (url.origin !== base.origin || !url.pathname.startsWith(base.pathname)) {incoming = null; return;}
    c.level = 0; refreshVolume(); c.el.src = url.href;
    c.el.onplaying = () => {
      if (disposed || incoming !== c) return;
      incoming = null; active = c; c.el.onplaying = null;
      const previous = old?.level ?? 0;
      credit(track.credit);
      cancelFade = crossfade(fraction => {
        c.level = fraction;
        if (old) old.level = previous*(1-fraction);
        refreshVolume();
      },() => { old?.el.pause(); cancelFade = null; });
    };
    c.el.onended = () => {
      if (c !== active || incoming) return;
      cancelFade?.(); cancelFade = null;
      old?.el.pause(); active = null;
      gap = setTimeout(() => { if (mood) play(mood); },12000+Math.random()*18000);
    };
    resume();
  }
  const watcher = watchMood(play);
  async function load() {
    const read = async (path:string) => {
      const result = await fetch(new URL(path,base),{signal:abort.signal});
      if (!result.ok) throw Error('Audio configuration unavailable');
      return result.json();
    };
    try {
      const manifest = await read('music.json');
      if (disposed || !manifest?.tracks) return;
      const file = manifest.worlds?.[world.toLowerCase()];
      if (typeof file === 'string' && /^[a-z0-9-]+\.json$/.test(file)) zones = await read(file);
      if (disposed) return;
      playlists = manifest.tracks;
      watcher.update(moodAt(position(),zones));
    } catch { /* Missing media leaves the game playable. */ }
  }
  void load();
  let padDown = false;
  const timer = setInterval(() => {
    if (document.hidden) return;
    if (playlists) watcher.update(moodAt(position(),zones));
    const pads = navigator.getGamepads?.();
    const down = pads && Array.from(pads).some(pad => pad?.buttons.some(button => button.pressed)) || false;
    if (down && !padDown) resume();
    padDown = down;
  },250);
  const events = ['click','keydown','touchend'] as const;
  for (const event of events) document.addEventListener(event,resume);
  document.addEventListener('visibilitychange',visibility);
  return {refreshVolume,resume,destroy() {
    disposed = true; abort.abort(); clearInterval(timer); clearTimeout(gap); watcher.destroy(); cancelFade?.();
    for (const event of events) document.removeEventListener(event,resume);
    document.removeEventListener('visibilitychange',visibility);
    for (const c of channels) { c.el.onplaying = null; c.el.onended = null; c.el.pause(); c.el.removeAttribute('src'); c.el.load(); c.gain?.disconnect(); }
    void context?.close().catch(() => {});
  }};
}
