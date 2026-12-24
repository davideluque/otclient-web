import { createSoundOutput } from '../jamera/soundOutput';
import type { WirePosition } from '../net/common/types';
import { fade, moodAt, watchMood, type Mood, type Zone } from './music';

interface Track {file:string; credit:string}
type Playlists = Record<Mood,Track[]>;
export function startMusic(position:() => WirePosition, volume:() => number, world:string, credit:(text:string)=>void,
  controller: boolean | (() => boolean) = false, output = createSoundOutput(false), blocked = () => {}) {
  const base = new URL('audio/',document.baseURI);
  const abort = new AbortController();
  const {channels,context,primer} = output;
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
      const source = c.el.src;
      void c.el.play().catch((error: unknown) => {
        if (error instanceof DOMException && error.name === 'NotSupportedError' && c.el.src === source) {
          c.el.dispatchEvent(new Event('error'));
        }
        // The browser wants a gesture first: retry on the next press and say so once.
        if (error instanceof DOMException && error.name === 'NotAllowedError' && c.el.src !== primer && !disposed) blocked();
      });
    }
  }
  function visibility() {
    if (document.hidden) channels.forEach(c => c.el.pause());
    else resume();
  }
  function play(next:Mood) {
    if (!playlists || disposed) return;
    clearTimeout(gap); cancelFade?.(); cancelFade = null;
    mood = next;
    if (incoming) { silence(incoming); incoming = null; }
    const old = active;
    if (!old) { start(next); return; }
    // A TV plays one track at a time and cuts the first off when a second
    // starts (#819): fade out, change, fade in.
    const from = old.level;
    old.el.onended = null; // Its last seconds may run out during the fade: the change goes on.
    cancelFade = fade(fraction => { old.level = from*(1-fraction); refreshVolume(); },() => {
      cancelFade = null;
      silence(old);
      if (active === old) active = null;
      start(next);
    });
  }
  function silence(c:Channel) {
    c.el.onplaying = null; c.el.onended = null; c.el.onerror = null; c.el.pause();
  }
  function start(next:Mood) {
    if (!playlists || disposed) return;
    clearTimeout(gap);
    const c = channels[0];
    silence(c);
    incoming = c;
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
    c.level = 0; refreshVolume();
    c.el.onerror = () => {
      if (disposed || (c !== active && c !== incoming)) return;
      c.el.onerror = null; c.el.onplaying = null; c.el.onended = null;
      c.el.pause();
      if (c === incoming) incoming = null;
      if (c === active) active = null;
      if (!incoming) {
        clearTimeout(gap);
        gap = setTimeout(() => { if (mood) play(mood); },12000);
      }
    };
    c.el.src = url.href;
    c.el.onplaying = () => {
      if (disposed || incoming !== c) return;
      incoming = null; active = c; c.el.onplaying = null;
      credit(track.credit);
      cancelFade = fade(fraction => { c.level = fraction; refreshVolume(); },() => { cancelFade = null; });
    };
    c.el.onended = () => {
      if (c !== active || incoming) return;
      cancelFade?.(); cancelFade = null;
      active = null;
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
    if (!(typeof controller === 'function' ? controller() : controller)) return;
    let down = false;
    try {
      down = Array.from(navigator.getGamepads?.() ?? []).some(pad => pad?.buttons.some(button => button.pressed));
    } catch { /* A browser policy may disable gamepad access. */ }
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
    output.destroy();
  }};
}
