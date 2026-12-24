// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createEffectEvents } from '../lib/audio/effectEvents';
import { createEffects, renderEffect, type Effect } from '../lib/audio/effects';
import { bindSoundSettings } from '../lib/jamera/soundSettings';

const started: { gain: number; end: () => void }[] = [];
class FakeContext {
  state = 'running'; sampleRate = 8000; destination = {};
  createBuffer() { return { copyToChannel() {} }; }
  createGain() { return { gain: { value: 0 }, connect() {}, disconnect() {} }; }
  createBufferSource() {
    let out: { gain: { value: number } };
    return {
      onended: null as (() => void) | null, connect(to: typeof out) { out = to; },
      start() { started.push({ gain: out.gain.value, end: () => this.onended?.() }); },
    };
  }
  resume() { return Promise.resolve(); }
  close() { return Promise.resolve(); }
}
beforeEach(() => { localStorage.clear(); started.length = 0; vi.stubGlobal('AudioContext', FakeContext); vi.useFakeTimers({ toFake: ['performance'] }); });
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

it('every sound is short, quiet at its ends and never too loud', () => {
  for (const name of ['hit', 'hurt', 'heal', 'spell', 'loot', 'levelUp'] as Effect[]) {
    const samples = renderEffect(name, 22050), peak = samples.reduce((most, v) => Math.max(most, Math.abs(v)), 0);
    expect(samples.length / 22050, name).toBeLessThan(name === 'levelUp' ? 1.3 : .55);
    expect(peak, name).toBeGreaterThan(.15);
    expect(peak, name).toBeLessThan(1);
    expect(Math.abs(samples[0]), name).toBeLessThan(.02);
    expect(Math.abs(samples[samples.length - 1]), name).toBeLessThan(.02);
    expect(renderEffect(name, 22050)).toEqual(samples);
  }
});

it('plays the same sound with a rest between, and never many at once', () => {
  const effects = createEffects(() => 40);
  effects.play('hit'); effects.play('hit');
  expect(started).toHaveLength(1);
  effects.play('hurt'); effects.play('spell');
  expect(started).toHaveLength(2);
  effects.play('levelUp'); // Always heard.
  expect(started).toHaveLength(3);
  for (const sound of started) sound.end();
  vi.advanceTimersByTime(1000);
  effects.play('hit');
  expect(started).toHaveLength(4);
  expect(started[0].gain).toBeLessThan(.1);
});

it('a press readies the sound before the first one is due', () => {
  const resume = vi.fn(() => Promise.resolve());
  vi.stubGlobal('AudioContext', class extends FakeContext { override state = 'suspended'; override resume = resume; });
  const loud = createEffects(() => 40), silent = createEffects(() => 0);
  document.dispatchEvent(new Event('pointerdown'));
  expect(resume).toHaveBeenCalledOnce();
  loud.destroy(); silent.destroy();
  document.dispatchEvent(new Event('pointerdown'));
  expect(resume).toHaveBeenCalledOnce();
});

it('is silent at 0%', () => {
  createEffects(() => 0).play('hit');
  expect(started).toHaveLength(0);
});

it('tells a hit, healing, loot and a new level apart', () => {
  const play = vi.fn(), events = createEffectEvents(play);
  const heard = () => play.mock.calls.splice(0).map(([name]) => name);
  const stats = { health: 100, maxHealth: 200, level: 8, capacity: 300 };
  events.stats(stats);
  events.stats({ ...stats, health: 104 }); // Life that comes back by itself.
  expect(heard()).toEqual([]);
  events.stats({ ...stats, health: 90 });
  events.stats({ ...stats, health: 150 });
  events.stats({ ...stats, health: 150, capacity: 280 });
  events.stats({ ...stats, health: 160, maxHealth: 205, level: 9, capacity: 290 });
  expect(heard()).toEqual(['hurt', 'heal', 'loot', 'levelUp']);
  events.struck(5, 5); events.struck(6, 5);
  events.said('Exura'); events.said('hello');
  expect(heard()).toEqual(['hit', 'spell']);
});

it('has its own volume: on for a TV, off for a phone, and the unused 0 of before does not count', () => {
  const volume = (tv: boolean) => {
    const settings = bindSoundSettings(tv, () => ({ x: 0, y: 0, z: 7 }), 'Mock');
    const entry = settings.entries.find(e => e.label === 'Effects volume');
    settings.destroy();
    return entry?.kind === 'slider' ? entry.get() : null;
  };
  localStorage.setItem('jamera.audio.v1', JSON.stringify({ music: 0, effects: 0, mute: true }));
  expect(volume(true)).toBe(40);
  localStorage.setItem('jamera.audio.v1', JSON.stringify({ music: 0, effects: 0, mute: true, sounds: 1 }));
  expect(volume(true)).toBe(0);
  localStorage.clear();
  expect(volume(false)).toBe(0);
});
