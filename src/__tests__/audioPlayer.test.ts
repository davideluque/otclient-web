// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { startMusic } from '../lib/audio/player';
import { bindSoundSettings } from '../lib/jamera/soundSettings';
import { createSettingsPane } from '../lib/settingsPane';

const position = () => ({x:100,y:100,z:7});
const channels: FakeAudio[] = [];
class FakeAudio {
  src = '';
  paused = true;
  onplaying: (() => void) | null = null;
  onerror: (() => void) | null = null;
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
afterEach(() => {vi.restoreAllMocks();vi.unstubAllGlobals();vi.useRealTimers();});

it('advances past an unreadable track without a mood change',async () => {
  const music = startMusic(position,()=>12,'Mock',vi.fn());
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
  const music = startMusic(position,()=>12,'Mock',vi.fn(),true);
  try {await vi.advanceTimersByTimeAsync(3200);expect(channels.some(ch=>ch.src.endsWith('.mp3'))).toBe(true);}
  finally {
    music.destroy();
    if (original) Object.defineProperty(navigator,'getGamepads',original);
    else Reflect.deleteProperty(navigator,'getGamepads');
  }
});

it('updates credits while the player keeps Settings open',async () => {
  const settings = bindSoundSettings(true,position,'Mock',()=>pane.refresh());
  const pane = createSettingsPane(settings.entries);
  try {
    pane.open();
    const volume = pane.el.querySelector<HTMLInputElement>('[aria-label="Music volume"]')!;
    volume.focus();
    await vi.dynamicImportSettled();
    await vi.advanceTimersByTimeAsync(3200);
    const current = channels.find(ch=>ch.src.endsWith('/missing.mp3'));
    expect(current).toBeDefined();
    current!.onplaying?.();
    expect(pane.el.querySelector('.settings-help')?.textContent).toBe('Now playing: Missing');
  } finally {settings.destroy();pane.destroy();}
});

it('primes both reusable media elements inside the enabling input handler',() => {
  const settings = bindSoundSettings(false,position,'Mock');
  try {
    expect(channels).toHaveLength(0);
    const enabled = settings.entries.find(entry => entry.kind === 'toggle' && entry.label === 'Music');
    if (enabled?.kind !== 'toggle') throw Error('Missing Music switch');
    expect(enabled.get()).toBe(false);
    enabled.set(true);
    expect(channels.filter(ch=>!ch.paused)).toHaveLength(2);
  } finally {settings.destroy();}
});

it('saves music and effects volume while muted without creating media or fetching',async () => {
  const settings = bindSoundSettings(false,position,'Mock');
  try {
    const slider = (label:string) => {
      const entry = settings.entries.find(item => item.label === label);
      if (entry?.kind !== 'slider') throw Error('Missing '+label);
      return entry;
    };
    slider('Music volume').set(30);
    slider('Effects volume').set(40);
    await vi.advanceTimersByTimeAsync(3200);
    expect(JSON.parse(localStorage.getItem('jamera.audio.v1')!)).toEqual({music:30,effects:40,mute:true});
    expect(channels).toHaveLength(0);
    expect(fetch).not.toHaveBeenCalled();
  } finally {settings.destroy();}
});
