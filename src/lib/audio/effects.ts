/**
 * Short, quiet sounds for what happens to the player (#822). They are all made
 * here from noise and sine waves, so there is no file to load and no licence
 * to keep: never add a sound from Tibia.
 */
export type Effect = 'hit' | 'hurt' | 'heal' | 'spell' | 'loot' | 'levelUp';

/** One part of a sound: a tone that slides, or filtered noise, that fades out. */
interface Voice {
  at?: number;
  seconds: number;
  level: number;
  /** Pitch at the start and the end; without it the voice is noise. */
  tone?: readonly [number, number];
  /** 0 to 1: how dull the noise is. */
  dull?: number;
  /** Seconds until full volume; a click without it. */
  attack?: number;
}

const SOUNDS: Record<Effect, readonly Voice[]> = {
  // A light smack: a little noise over a low knock.
  hit: [{ seconds: .07, level: .5, dull: .75 }, { seconds: .09, level: .5, tone: [190, 90] }],
  // The same from the inside: lower and duller.
  hurt: [{ seconds: .1, level: .45, dull: .92 }, { seconds: .16, level: .7, tone: [120, 55] }],
  heal: [{ seconds: .35, level: .3, tone: [523, 530], attack: .03 }, { at: .09, seconds: .4, level: .28, tone: [784, 790], attack: .03 }],
  spell: [{ seconds: .28, level: .4, dull: .85, attack: .08 }, { seconds: .26, level: .22, tone: [330, 620], attack: .05 }],
  loot: [{ seconds: .05, level: .28, tone: [1250, 1230] }, { at: .06, seconds: .12, level: .24, tone: [1680, 1660] }],
  levelUp: [
    { seconds: .3, level: .3, tone: [392, 392], attack: .01 }, { at: .14, seconds: .3, level: .3, tone: [523, 523], attack: .01 },
    { at: .28, seconds: .3, level: .3, tone: [659, 659], attack: .01 }, { at: .42, seconds: .8, level: .34, tone: [784, 784], attack: .01 },
  ],
};

/** The same kind of sound again no sooner than this. */
const REST_MS: Record<Effect, number> = { hit: 260, hurt: 320, heal: 500, spell: 350, loot: 250, levelUp: 3000 };
const AT_ONCE = 2;
/** At full volume the effects are still about as loud as the music. */
const FULL = .5;

/** The sound as samples between -1 and 1, always the same for the same name. */
export function renderEffect(name: Effect, rate: number): Float32Array<ArrayBuffer> {
  const voices = SOUNDS[name];
  const out = new Float32Array(Math.ceil(rate * Math.max(...voices.map(v => (v.at ?? 0) + v.seconds))));
  let seed = 1;
  for (const { at = 0, seconds, level, tone, dull = 0, attack = .002 } of voices) {
    const from = Math.floor(at * rate), count = Math.min(out.length - from, Math.floor(seconds * rate));
    let phase = 0, noise = 0;
    for (let i = 0; i < count; i++) {
      const t = i / rate, left = 1 - i / count;
      let value: number;
      if (tone) {
        phase += 2 * Math.PI * (tone[0] + (tone[1] - tone[0]) * (1 - left)) / rate;
        value = Math.sin(phase);
      } else {
        seed = seed * 16807 % 2147483647;
        noise = noise * dull + (seed / 1073741823.5 - 1) * (1 - dull);
        value = noise / Math.sqrt((1 - dull) / (1 + dull)) * .58; // As loud however dull.
      }
      out[from + i] += value * level * left * left * Math.min(1, t / attack);
    }
  }
  for (let i = 0; i < out.length; i++) out[i] = Math.max(-1, Math.min(1, out[i]));
  return out;
}

export interface EffectPlayer { play(name: Effect): void; destroy(): void }

export function createEffects(volume: () => number): EffectPlayer {
  let context: AudioContext | null = null;
  const buffers = new Map<Effect, AudioBuffer>();
  const last = new Map<Effect, number>();
  let playing = 0;
  // Browsers let sound start on a press only. On a TV the pad's presses do not count as one, but its app may play right away.
  const wake = (): void => { if (volume() && open()?.state === 'suspended') void context?.resume().catch(() => {}); };
  const events = ['pointerdown', 'keydown', 'touchend'] as const;
  for (const event of events) document.addEventListener(event, wake, true);

  function open(): AudioContext | null {
    if (context) return context;
    const Context = window.AudioContext as typeof AudioContext | undefined;
    if (!Context) return null;
    try { context = new Context(); } catch { return null; }
    return context;
  }
  return {
    play(name) {
      const share = volume() / 100;
      if (!share || document.hidden) return;
      const now = performance.now();
      if (now - (last.get(name) ?? -Infinity) < REST_MS[name]) return;
      if (playing >= AT_ONCE && name !== 'levelUp') return;
      const audio = open();
      if (!audio) return;
      wake();
      if (audio.state !== 'running') return; // Not saved up for later.
      last.set(name, now);
      let buffer = buffers.get(name);
      if (!buffer) {
        const samples = renderEffect(name, audio.sampleRate);
        buffer = audio.createBuffer(1, samples.length, audio.sampleRate);
        buffer.copyToChannel(samples, 0);
        buffers.set(name, buffer);
      }
      const source = audio.createBufferSource(), gain = audio.createGain();
      source.buffer = buffer;
      gain.gain.value = share * share * FULL;
      source.connect(gain);
      gain.connect(audio.destination);
      playing++;
      source.onended = () => { playing--; gain.disconnect(); };
      source.start();
    },
    destroy() {
      for (const event of events) document.removeEventListener(event, wake, true);
      void context?.close().catch(() => {});
      context = null;
    },
  };
}
