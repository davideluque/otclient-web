import { createSoundOutput } from '../jamera/soundOutput';
import type { WirePosition } from '../net/common/types';
import { strengthOf } from '../loudness';
import { fade, moodAt, watchMood, type Mood, type Zone } from './music';

/** The fade takes two seconds, and the timer that starts it looks four times a second. */
const LOOP_SECONDS = 2.5;
/**
 * A track starts here and is faded in. Not at 0: Safari lets silence start without a click, and pauses it without an
 * error once the fade makes it audible. This little it refuses at once, so the player can be told (#1014).
 */
const QUIET = .001;
interface Track {file:string; credit:string}
type Playlists = Record<Mood,Track[]>;
export function startMusic(position:() => WirePosition | null, volume:() => number, world:() => string, credit:(text:string)=>void,
  controller: boolean | (() => boolean) = false, output = createSoundOutput(false),
  /** Playback was asked for: is the browser waiting for a click or a key? */
  asked: (blocked: boolean) => void = () => {}) {
  const base = new URL('audio/',document.baseURI);
  const abort = new AbortController();
  const {channels,context,primer} = output;
  type Channel = typeof channels[number];
  const queues = new Map<Mood,Track[]>();
  let playlists: Playlists | undefined;
  let zones: Zone[] = [];
  let zonesOf = '';
  /** The towns are still on their way: without them a town would sound like the wilderness. */
  let waiting = false;
  let failed = false;
  let worlds: Record<string,string> = {};
  /** The file being heard. `credit` tells whose it is, or '' when nothing plays. */
  let playing = '';
  let active: Channel | null = null;
  let incoming: Channel | null = null;
  let mood: Mood | null = null;
  let cancelFade: (() => void) | null = null;
  let gap: ReturnType<typeof setTimeout>;
  let disposed = false;
  function refreshVolume() {
    for (const c of channels) {
      const value = strengthOf(volume())*c.level;
      if (c.gain) c.gain.gain.value = value;
      else c.el.volume = value;
    }
  }
  function resume() {
    if (document.hidden || disposed) return;
    asked(false); // A refusal follows at once.
    if (context?.state === 'suspended') void context.resume().catch(() => {});
    for (const c of channels) if (c.el.paused && (c === active || c === incoming || c.el.src === primer)) {
      const source = c.el.src;
      void c.el.play().catch((error: unknown) => {
        if (error instanceof DOMException && error.name === 'NotSupportedError' && c.el.src === source) {
          c.el.dispatchEvent(new Event('error'));
        }
        // The browser wants a gesture first: retry on the next press and say so once.
        if (error instanceof DOMException && error.name === 'NotAllowedError' && c.el.src !== primer && !disposed) asked(true);
      });
    }
  }
  function visibility() {
    if (document.hidden) channels.forEach(c => c.el.pause());
    else resume();
  }
  /** `again`: from the start, also when it is the same track. */
  function play(next:Mood, again = false) {
    if (!playlists || disposed) return;
    clearTimeout(gap); cancelFade?.(); cancelFade = null;
    mood = next;
    // The music of the new place is already playing: it goes on.
    if (active && !again && playlists[next]?.some(track => track.file === playing)) {
      const heard = active, from = heard.level;
      heard.el.onended = () => ended(heard); // A fade that was cancelled had taken it away.
      if (from < 1) cancelFade = fade(fraction => { heard.level = from+(1-from)*fraction; refreshVolume(); },() => { cancelFade = null; });
      return;
    }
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
    credit('');
  }
  function ended(c:Channel) {
    if (c !== active || incoming) return;
    cancelFade?.(); cancelFade = null;
    active = null;
    credit('');
    // The world has quiet moments between two tracks, the login screen has not.
    gap = setTimeout(() => { if (mood) play(mood); },mood === 'login' ? 0 : 12000+Math.random()*18000);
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
    c.level = QUIET; refreshVolume();
    c.el.onerror = () => {
      if (disposed || (c !== active && c !== incoming)) return;
      c.el.onerror = null; c.el.onplaying = null; c.el.onended = null;
      c.el.pause();
      if (c === incoming) incoming = null;
      if (c === active) active = null;
      credit('');
      if (!incoming) {
        clearTimeout(gap);
        gap = setTimeout(() => { if (mood) play(mood); },12000);
      }
    };
    c.el.src = url.href;
    c.el.onplaying = () => {
      if (disposed || incoming !== c) return;
      incoming = null; active = c; c.el.onplaying = null;
      playing = track.file;
      credit(track.credit);
      cancelFade = fade(fraction => { c.level = fraction; refreshVolume(); },() => { cancelFade = null; });
    };
    c.el.onended = () => ended(c);
    resume();
  }
  const watcher = watchMood(play);
  async function read(path:string) {
    const result = await fetch(new URL(path,base),{signal:abort.signal});
    if (!result.ok) throw Error('Audio configuration unavailable');
    return result.json();
  }
  /** The login screen's track loops: out softly just before its end, in again from the start. */
  function loop() {
    if (mood !== 'login' || !active || cancelFade || incoming) return;
    const {duration,currentTime} = active.el;
    if (duration-currentTime < LOOP_SECONDS) play('login',true);
  }
  async function load() {
    try {
      const manifest = await read('music.json');
      if (disposed || !manifest?.tracks) return;
      worlds = manifest.worlds ?? {};
      playlists = manifest.tracks;
      look();
    } catch { /* Missing media leaves the game playable. */ }
  }
  /** The towns of the world the player is in now. */
  async function loadZones() {
    zonesOf = world();
    zones = [];
    waiting = false;
    const file = worlds[zonesOf.toLowerCase()], of = zonesOf;
    if (typeof file !== 'string' || !/^[a-z0-9-]+\.json$/.test(file)) return;
    waiting = true;
    let found: Zone[] = [];
    try { found = await read(file); } catch { failed = true; /* The place is then told by its floor alone, until the next visit. */ }
    if (of === zonesOf) { zones = found; waiting = false; }
  }
  function look() {
    if (!position()) { if (failed) { failed = false; zonesOf = ''; } }
    else if (world() !== zonesOf) void loadZones();
    if (!waiting || !position()) watcher.update(moodAt(position(),zones));
  }
  void load();
  let padDown = false;
  const timer = setInterval(() => {
    if (document.hidden) return;
    if (playlists) { look(); loop(); }
    if (!(typeof controller === 'function' ? controller() : controller)) return;
    let down = false;
    try {
      down = Array.from(navigator.getGamepads?.() ?? []).some(pad => pad?.buttons.some(button => button.pressed));
    } catch { /* A browser policy may disable gamepad access. */ }
    if (down && !padDown) resume();
    padDown = down;
  },250);
  const events = ['click','keydown','touchend'] as const;
  // Before the page: Settings and the shop keep their clicks and keys to themselves.
  for (const event of events) window.addEventListener(event,resume,true);
  document.addEventListener('visibilitychange',visibility);
  return {refreshVolume,destroy() {
    disposed = true; abort.abort(); clearInterval(timer); clearTimeout(gap); watcher.destroy(); cancelFade?.();
    for (const event of events) window.removeEventListener(event,resume,true);
    document.removeEventListener('visibilitychange',visibility);
    output.destroy();
  }};
}
