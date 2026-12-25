const primer = 'data:audio/wav;base64,UklGRjQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YRAAAACAgICAgICAgICAgICAgICA';

/**
 * Whether the page can set the volume of a media element. iPhones and iPads
 * take the value and forget it a moment later, so it is read twice. Asked at
 * the start: the element for the music is made inside a press and cannot wait.
 */
let volumeWorks = false;
/** Settles once that is certain. Music that starts by itself waits for it. */
export const volumeKnown = new Promise<void>(known => {
  try {
    const probe = new Audio();
    const look = () => { volumeWorks = probe.volume === .5; };
    probe.volume = .5;
    look();
    setTimeout(() => { look(); known(); });
  } catch { known(); /* No sound here at all. */ }
});

// Create and prime the element synchronously when the user enables audio.
// Some browsers grant playback permission to individual elements, so it is reused for every track.
export function createSoundOutput(prime: boolean) {
  const Context = window.AudioContext || (window as Window & {webkitAudioContext?:typeof AudioContext}).webkitAudioContext;
  let context:AudioContext | undefined;
  // Only where nothing else works: a TV plays the element past WebAudio, so a gain there changes nothing (#892).
  try { if (!volumeWorks && Context) context = new Context(); } catch { /* HTML volume remains available. */ }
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
  const channels = [channel()]; // One: a TV cannot play two media elements at once.
  if (prime) {
    if (context?.state === 'suspended') void context.resume().catch(() => {});
    for (const {el} of channels) void el.play().catch(() => {});
  }
  return {channels,context,primer,destroy() {
    for (const {el,gain} of channels) {
      el.onplaying = null; el.onended = null; el.onerror = null;
      el.pause(); el.removeAttribute('src'); el.load(); gain?.disconnect();
    }
    void context?.close().catch(() => {});
  }};
}
