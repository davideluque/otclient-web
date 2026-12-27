// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { strengthOf } from '../lib/audio/loudness';
import { startMusic } from '../lib/audio/player';
import { bindSoundSettings } from '../lib/jamera/soundSettings';
import { createSettingsPane } from '../lib/settingsPane';
import { hidePopup } from '../lib/ui/popup';

const position = () => ({x:100,y:100,z:7});
const world = () => 'Mock';
const channels: FakeAudio[] = [];
class FakeAudio {
  src = '';
  paused = true;
  onplaying: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onended: (() => void) | null = null;
  constructor() { channels.push(this); }
  play() { this.paused = false; return Promise.resolve(); }
  pause() { this.paused = true; }
  removeAttribute() {}
  load() {}
}
const manifest = {tracks:{wilderness:[
  {file:'valid.mp3',credit:'Test Composer · CC0'},
  {file:'missing.mp3',credit:'Missing'},
]}};

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('Audio',FakeAudio);
  vi.stubGlobal('fetch',vi.fn(async () => ({ok:true,json:async () => manifest})));
  vi.spyOn(Math,'random').mockReturnValue(0.99);
  channels.length = 0;
  localStorage.clear();
});
afterEach(() => {hidePopup();vi.restoreAllMocks();vi.unstubAllGlobals();vi.useRealTimers();});

it('advances past an unreadable track without a mood change',async () => {
  const music = startMusic(position,()=>12,world,vi.fn());
  try {
    await vi.advanceTimersByTimeAsync(3200);
    const failed = channels.find(ch=>ch.src.endsWith('/missing.mp3'));
    expect(failed).toBeDefined();
    failed!.onerror?.();
    await vi.advanceTimersByTimeAsync(32000);
    expect(channels.some(ch => ch.src.endsWith('/valid.mp3'))).toBe(true);
  } finally {music.destroy();}
});

it('continues music when the gamepad API is denied',async () => {
  const original = Object.getOwnPropertyDescriptor(navigator,'getGamepads');
  Object.defineProperty(navigator,'getGamepads',{configurable:true,value:()=>{throw new DOMException('Denied','SecurityError');}});
  const music = startMusic(position,()=>12,world,vi.fn(),true);
  try {await vi.advanceTimersByTimeAsync(3200);expect(channels.some(ch=>ch.src.endsWith('.mp3'))).toBe(true);}
  finally {
    music.destroy();
    if (original) Object.defineProperty(navigator,'getGamepads',original);
    else Reflect.deleteProperty(navigator,'getGamepads');
  }
});

it('says at the top of Sound which music plays, whatever is selected (#906)',async () => {
  const settings = bindSoundSettings(true,position,world,()=>pane.refresh());
  const pane = createSettingsPane(settings.entries,document.body,{facts:[settings.nowPlaying]});
  const line = () => pane.el.querySelector('.settings-fact')?.textContent;
  try {
    pane.open();
    expect(line()).toBe('No music');
    await vi.dynamicImportSettled();
    await vi.advanceTimersByTimeAsync(3200);
    const track = channels.find(ch=>ch.src.endsWith('/missing.mp3'))!;
    track.onplaying?.();
    expect(line()).toBe('Now playing: Missing');
    pane.el.querySelector<HTMLInputElement>('[aria-label="Music volume"]')!.focus();
    expect(line()).toBe('Now playing: Missing');
    // The quiet time between two tracks, then the next one.
    track.onended?.();
    expect(line()).toBe('No music');
    await vi.advanceTimersByTimeAsync(31000);
    track.onplaying?.();
    expect(line()).toBe('Now playing: Test Composer · CC0');
    pane.el.querySelector<HTMLButtonElement>('[role=switch][aria-label="Play music"]')!.click();
    expect(line()).toBe('No music');
  } finally {settings.destroy();pane.destroy();}
});

it('primes the reusable media element inside the enabling input handler',() => {
  const settings = bindSoundSettings(false,position,world);
  try {
    expect(channels).toHaveLength(0);
    const enabled = settings.entries.find(entry => entry.kind === 'toggle' && entry.label === 'Play music');
    if (enabled?.kind !== 'toggle') throw Error('Missing Music switch');
    expect(enabled.get()).toBe(true); // On a computer too.
    enabled.set(false);
    enabled.set(true);
    expect(channels.filter(ch=>!ch.paused)).toHaveLength(1);
  } finally {settings.destroy();}
});

it('keeps a volume from before as loud as it was', () => {
  localStorage.setItem('jamera.audio.v1',JSON.stringify({music:50,effects:0,mute:true}));
  const settings = bindSoundSettings(false,position,world);
  try {
    const music = settings.entries.find(item => item.label === 'Music volume');
    if (music?.kind !== 'slider') throw Error('Missing');
    expect(strengthOf(music.get())).toBeCloseTo(.5,1);
  } finally {settings.destroy();}
});

it('stays silent while muted, and moving the music volume switches it on',async () => {
  localStorage.setItem('jamera.audio.v2',JSON.stringify({music:12,effects:0,mute:true}));
  const settings = bindSoundSettings(false,position,world);
  try {
    const slider = (label:string) => {
      const entry = settings.entries.find(item => item.label === label);
      if (entry?.kind !== 'slider') throw Error('Missing '+label);
      return entry;
    };
    slider('Effects volume').set(40);
    slider('Music volume').set(0);
    await vi.advanceTimersByTimeAsync(3200);
    expect(JSON.parse(localStorage.getItem('jamera.audio.v2')!)).toEqual({music:0,effects:40,mute:true});
    expect(channels).toHaveLength(0);
    expect(fetch).not.toHaveBeenCalled();
    slider('Music volume').set(30);
    expect(JSON.parse(localStorage.getItem('jamera.audio.v2')!)).toEqual({music:30,effects:40,mute:false});
    expect(channels).toHaveLength(1);
  } finally {settings.destroy();}
});

it('retries a refused start on the next press and reports each refusal',async () => {
  let allowed = false;
  class GuardedAudio extends FakeAudio {
    override play() {
      if (!allowed && !this.src.startsWith('data:')) return Promise.reject(new DOMException('Needs a gesture','NotAllowedError'));
      return super.play();
    }
  }
  vi.stubGlobal('Audio',GuardedAudio);
  const blocked = vi.fn();
  const music = startMusic(position,()=>12,world,vi.fn(),true,undefined,refused => { if (refused) blocked(); });
  try {
    await vi.advanceTimersByTimeAsync(3200);
    const track = channels.find(ch => ch.src.endsWith('.mp3'))!;
    expect(track.paused).toBe(true);
    expect(blocked).toHaveBeenCalledOnce();
    document.dispatchEvent(new KeyboardEvent('keydown'));
    await vi.advanceTimersByTimeAsync(0);
    expect(blocked).toHaveBeenCalledTimes(2);
    allowed = true;
    document.dispatchEvent(new KeyboardEvent('keydown'));
    await vi.advanceTimersByTimeAsync(0);
    expect(track.paused).toBe(false);
  } finally {music.destroy();}
});

it('pauses while the TV is in standby or the tab is hidden and resumes after',async () => {
  let hidden = false;
  const original = Object.getOwnPropertyDescriptor(Document.prototype,'hidden');
  Object.defineProperty(document,'hidden',{configurable:true,get:() => hidden});
  const music = startMusic(position,()=>12,world,vi.fn());
  try {
    await vi.advanceTimersByTimeAsync(3200);
    const track = channels.find(ch => ch.src.endsWith('.mp3'))!;
    track.onplaying?.();
    expect(track.paused).toBe(false);
    hidden = true;
    document.dispatchEvent(new Event('visibilitychange'));
    expect(channels.every(ch => ch.paused)).toBe(true);
    hidden = false;
    document.dispatchEvent(new Event('visibilitychange'));
    expect(track.paused).toBe(false);
  } finally {
    music.destroy();
    Reflect.deleteProperty(document,'hidden');
    if (original) Object.defineProperty(Document.prototype,'hidden',original);
  }
});

it('leaves nothing playing after the session ends, so a new session plays one track',async () => {
  const first = bindSoundSettings(true,position,world);
  await vi.dynamicImportSettled();
  await vi.advanceTimersByTimeAsync(3200);
  expect(channels.some(ch => !ch.paused && ch.src.endsWith('.mp3'))).toBe(true);
  first.destroy();
  expect(channels.every(ch => ch.paused)).toBe(true);
  const firstSession = channels.length;
  const second = bindSoundSettings(true,position,world);
  try {
    await vi.dynamicImportSettled();
    await vi.advanceTimersByTimeAsync(3200);
    expect(channels.slice(0,firstSession).every(ch => ch.paused)).toBe(true);
    expect(channels.filter(ch => !ch.paused && ch.src.endsWith('.mp3'))).toHaveLength(1);
  } finally {second.destroy();}
});

/** As Safari does it: silence may start by itself, but it is paused, without an error, once the page makes it audible. */
function safari() {
  const input = {pressed:false};
  class SafariAudio extends FakeAudio {
    private unlocked = false;
    private loudness = 1;
    get volume() { return this.loudness; }
    set volume(value:number) {
      this.loudness = value;
      if (value && !this.unlocked) this.paused = true;
    }
    override play() {
      this.unlocked ||= input.pressed;
      if (this.loudness && !this.unlocked) return Promise.reject(new DOMException('Needs a gesture','NotAllowedError'));
      if (this.src.endsWith('.mp3')) queueMicrotask(() => this.onplaying?.());
      return super.play();
    }
  }
  vi.stubGlobal('Audio',SafariAudio);
  const during = (what: () => void) => { input.pressed = true; what(); input.pressed = false; };
  const press = (type:string, on:Element = document.body) => during(() => on.dispatchEvent(new Event(type,{bubbles:true})));
  return {press, playing:() => channels.some(ch => !ch.paused && ch.src.endsWith('.mp3'))};
}
const popup = () => document.querySelector('.gp-popup')?.textContent ?? '';
/** How often a popup came up in this time. */
async function popupsWithin(ms:number) {
  let seen = 0, was = popup();
  for (let at = 0; at < ms; at += 250) {
    await vi.advanceTimersByTimeAsync(250);
    if (popup() && popup() !== was) seen++;
    was = popup();
  }
  return seen;
}

it('tells once that the browser waits for a click, in Settings for as long as it waits, and then plays (#1014)',async () => {
  const {press,playing} = safari();
  const settings = bindSoundSettings(false,position,world);
  try {
    await vi.dynamicImportSettled();
    await vi.advanceTimersByTimeAsync(3300);
    expect(playing()).toBe(false);
    expect(popup()).toBe('Click once or press a key to start the music.');
    expect(settings.nowPlaying.text()).toBe('Click once or press a key to start the music.');
    expect(await popupsWithin(20_000)).toBe(0);
    document.dispatchEvent(new Event('keydown',{bubbles:true})); // Not an input that the browser accepts.
    expect(await popupsWithin(20_000)).toBe(0);
    expect(popup()).toBe('');
    expect(settings.nowPlaying.text()).toBe('Click once or press a key to start the music.');
    press('click');
    await vi.advanceTimersByTimeAsync(3000);
    expect(playing()).toBe(true);
    expect(channels.at(-1)).toHaveProperty('volume',expect.closeTo(.12,2));
    expect(settings.nowPlaying.text()).toBe('Now playing: Missing');
  } finally {settings.destroy();}
});

it('leaves time to sign in before it tells it on the login page, and takes it back with the click',async () => {
  vi.stubGlobal('fetch',vi.fn(async () => ({ok:true,json:async () => ({tracks:{login:manifest.tracks.wilderness}})})));
  const {press,playing} = safari();
  const settings = bindSoundSettings(false,() => null,world);
  try {
    await vi.dynamicImportSettled();
    await vi.advanceTimersByTimeAsync(4000);
    expect(popup()).toBe('');
    await vi.advanceTimersByTimeAsync(4000);
    expect(popup()).toBe('Click once or press a key to start the music.');
    press('click');
    await vi.advanceTimersByTimeAsync(100);
    expect(playing()).toBe(true);
    expect(popup()).toBe('');
  } finally {settings.destroy();}
});

it.each(['a click before it was told','music off'])('says nothing after %s',async how => {
  vi.stubGlobal('fetch',vi.fn(async () => ({ok:true,json:async () => ({tracks:{login:manifest.tracks.wilderness}})})));
  if (how === 'music off') localStorage.setItem('jamera.audio.v2',JSON.stringify({music:12,effects:0,mute:true}));
  const {press} = safari();
  const settings = bindSoundSettings(false,() => null,world);
  try {
    await vi.dynamicImportSettled();
    await vi.advanceTimersByTimeAsync(2000);
    if (how !== 'music off') press('click');
    expect(await popupsWithin(20_000)).toBe(0);
    expect(settings.nowPlaying.text()).toBe(how === 'music off' ? 'No music' : 'Now playing: Missing');
  } finally {settings.destroy();}
});

it('starts with a press that a screen keeps to itself',async () => {
  const {playing,press} = safari();
  const screen = document.body.appendChild(document.createElement('div'));
  screen.addEventListener('keydown',event => event.stopPropagation()); // As Settings does.
  const settings = bindSoundSettings(false,position,world);
  try {
    await vi.dynamicImportSettled();
    await vi.advanceTimersByTimeAsync(3300);
    press('keydown',screen);
    await vi.advanceTimersByTimeAsync(3000);
    expect(playing()).toBe(true);
    expect(popup()).toBe('');
  } finally {settings.destroy(); screen.remove();}
});

it('waits with telling until somebody looks at the page',async () => {
  safari();
  const hidden = vi.spyOn(document,'hidden','get').mockReturnValue(false);
  vi.stubGlobal('fetch',vi.fn(async () => ({ok:true,json:async () => ({tracks:{login:manifest.tracks.wilderness}})})));
  const settings = bindSoundSettings(false,() => null,world);
  try {
    await vi.dynamicImportSettled();
    await vi.advanceTimersByTimeAsync(3500);
    hidden.mockReturnValue(true);
    document.dispatchEvent(new Event('visibilitychange'));
    expect(await popupsWithin(20_000)).toBe(0);
    hidden.mockReturnValue(false);
    document.dispatchEvent(new Event('visibilitychange'));
    expect(await popupsWithin(20_000)).toBe(1);
  } finally {settings.destroy(); hidden.mockRestore();}
});

it('says nothing while a track that the browser allowed still loads',async () => {
  vi.stubGlobal('fetch',vi.fn(async () => ({ok:true,json:async () => ({tracks:{login:manifest.tracks.wilderness}})})));
  const {press} = safari();
  const settings = bindSoundSettings(false,() => null,world);
  try {
    await vi.dynamicImportSettled();
    await vi.advanceTimersByTimeAsync(3500);
    vi.spyOn(Audio.prototype,'play').mockReturnValue(new Promise(() => {})); // Allowed, but nothing to hear yet.
    press('click');
    expect(await popupsWithin(20_000)).toBe(0);
  } finally {settings.destroy(); vi.restoreAllMocks();}
});

it('names the button of the remote on a TV',async () => {
  safari();
  const settings = bindSoundSettings(true,position,world);
  try {
    await vi.dynamicImportSettled();
    await vi.advanceTimersByTimeAsync(3300);
    expect(popup()).toBe('Press OK on the remote to start the music.');
  } finally {settings.destroy();}
});

it('fades out, changes the track and fades in, with one track at a time (#819)',async () => {
  const at = {x:100,y:100,z:7};
  const moods = {tracks:{wilderness:[{file:'field.mp3',credit:''}],dungeon:[{file:'cave.mp3',credit:''}]}};
  vi.stubGlobal('fetch',vi.fn(async () => ({ok:true,json:async () => moods})));
  const music = startMusic(() => at,()=>50,world,vi.fn());
  const playing = () => channels.filter(ch => !ch.paused && ch.src.endsWith('.mp3')) as Array<FakeAudio & {volume:number}>;
  try {
    await vi.advanceTimersByTimeAsync(3300);
    playing()[0].onplaying?.();
    await vi.advanceTimersByTimeAsync(30000);
    expect(playing()[0].volume).toBeCloseTo(strengthOf(50));
    // A step over the border and back changes nothing.
    at.z = 8; await vi.advanceTimersByTimeAsync(4000);
    at.z = 7; await vi.advanceTimersByTimeAsync(10000);
    expect(playing()[0].src).toContain('field.mp3');
    expect(playing()[0].volume).toBeCloseTo(strengthOf(50));
    at.z = 8; await vi.advanceTimersByTimeAsync(7300);
    expect(playing()).toHaveLength(1);
    expect(playing()[0].src).toContain('field.mp3');
    expect(playing()[0].volume).toBeGreaterThan(0);
    expect(playing()[0].volume).toBeLessThan(.5);
    playing()[0].onended?.(); // The track runs out right now: the change still goes on.
    await vi.advanceTimersByTimeAsync(1500);
    expect(playing()).toHaveLength(1);
    expect(playing()[0].src).toContain('cave.mp3');
    expect(playing()[0].volume).toBeCloseTo(0,2);
    playing()[0].onplaying?.();
    await vi.advanceTimersByTimeAsync(2100);
    expect(playing()[0].volume).toBeCloseTo(strengthOf(50));
    // Back at once: the new music gets its time first.
    at.z = 7; await vi.advanceTimersByTimeAsync(15000);
    expect(playing()[0].src).toContain('cave.mp3');
    await vi.advanceTimersByTimeAsync(12000);
    expect(playing()[0].src).toContain('field.mp3');
  } finally {music.destroy();}
});

const field = {file:'field.mp3',credit:''}, song = {file:'song.mp3',credit:''};
const trackNow = () => channels[0] as FakeAudio & {volume:number; duration?:number; currentTime?:number};
async function atLogin(tracks: Record<string,unknown>) {
  vi.stubGlobal('fetch',vi.fn(async () => ({ok:true,json:async () => ({tracks})})));
  const place: {at: ReturnType<typeof position> | null} = {at:null};
  const music = startMusic(() => place.at,()=>50,world,vi.fn());
  await vi.advanceTimersByTimeAsync(1300);
  expect(trackNow().src).toContain('song.mp3');
  trackNow().onplaying?.();
  await vi.advanceTimersByTimeAsync(2100);
  return {music,place};
}

it('plays on the login screen, fades into the music of the place, and comes back after leaving',async () => {
  const {music,place} = await atLogin({login:[song],wilderness:[field]});
  try {
    place.at = position(); await vi.advanceTimersByTimeAsync(2300);
    expect(trackNow().src).toContain('song.mp3');
    expect(trackNow().volume).toBeLessThan(.5);
    await vi.advanceTimersByTimeAsync(1500);
    expect(trackNow().src).toContain('field.mp3');
    trackNow().onplaying?.(); await vi.advanceTimersByTimeAsync(2100);
    place.at = null; await vi.advanceTimersByTimeAsync(3600);
    expect(trackNow().src).toContain('song.mp3');
  } finally {music.destroy();}
});

it('goes on without a break when the place has the same track',async () => {
  const {music,place} = await atLogin({login:[song],wilderness:[song,field]});
  try {
    const play = vi.spyOn(trackNow(),'play');
    for (const at of [position(),null]) {
      place.at = at; await vi.advanceTimersByTimeAsync(5000);
      expect(trackNow().src).toContain('song.mp3');
      expect(trackNow().volume).toBeCloseTo(strengthOf(50));
    }
    expect(play).not.toHaveBeenCalled();
  } finally {music.destroy();}
});

it('loops on the login screen with a fade instead of a cut',async () => {
  const {music} = await atLogin({login:[song]});
  try {
    const track = trackNow();
    track.duration = 100; track.currentTime = 90;
    await vi.advanceTimersByTimeAsync(1000);
    expect(track.volume).toBeCloseTo(strengthOf(50));
    const play = vi.spyOn(track,'play');
    track.currentTime = 97.8; await vi.advanceTimersByTimeAsync(1300);
    expect(track.volume).toBeLessThan(.5);
    expect(play).not.toHaveBeenCalled();
    track.currentTime = 0; await vi.advanceTimersByTimeAsync(1200);
    expect(play).toHaveBeenCalledOnce();
    expect(track.volume).toBeCloseTo(0,2);
    track.onplaying?.(); await vi.advanceTimersByTimeAsync(2100);
    expect(track.volume).toBeCloseTo(strengthOf(50));
  } finally {music.destroy();}
});

it('still changes to the next track when a loop was starting while the player entered',async () => {
  const {music,place} = await atLogin({login:[song],wilderness:[song,field]});
  try {
    const track = trackNow();
    track.duration = 100; track.currentTime = 97.8;
    place.at = position(); await vi.advanceTimersByTimeAsync(1100); // The loop fades out, then the world keeps the track.
    expect(track.src).toContain('song.mp3');
    await vi.advanceTimersByTimeAsync(2500);
    expect(track.volume).toBeCloseTo(strengthOf(50));
    track.onended?.();
    await vi.advanceTimersByTimeAsync(31000);
    expect(track.volume).toBeCloseTo(0,2); // The next one is starting.
  } finally {music.destroy();}
});

it('asks for the towns of a world again at the next visit when they could not be loaded',async () => {
  const zones = vi.fn(() => { throw Error('offline'); });
  vi.stubGlobal('fetch',vi.fn(async (url: URL) => String(url).endsWith('mock.json') ? zones()
    : {ok:true,json:async () => ({tracks:{login:[song],wilderness:[field]},worlds:{mock:'mock.json'}})}));
  const place: {at: ReturnType<typeof position> | null} = {at:null};
  const music = startMusic(() => place.at,()=>50,world,vi.fn());
  try {
    await vi.advanceTimersByTimeAsync(1000);
    place.at = position(); await vi.advanceTimersByTimeAsync(5000);
    expect(zones).toHaveBeenCalledOnce();
    place.at = null; await vi.advanceTimersByTimeAsync(1000);
    place.at = position(); await vi.advanceTimersByTimeAsync(1000);
    expect(zones).toHaveBeenCalledTimes(2);
  } finally {music.destroy();}
});
