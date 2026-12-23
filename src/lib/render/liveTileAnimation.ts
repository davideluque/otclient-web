import {ITEM_FRAME_MS, setItemAnimationFrame, type AnimatedSprite} from '../tileRenderer';
import {inSpan} from '../frameSpans';

/** Tick while something with its own, usually shorter, phase durations is in view. */
const TIMED_TICK_MS = 100;

export function createLiveTileAnimation() {
  const sprites = new Set<AnimatedSprite>();
  let timer: ReturnType<typeof setInterval> | undefined;
  let tickMs = 0;
  let displayedFrame = 0;
  const currentFrame = () => Math.floor(performance.now() / ITEM_FRAME_MS);
  const frame = () => timer === undefined ? currentFrame() : displayedFrame;
  function stop() {
    clearInterval(timer);
    timer = undefined;
  }
  const tick = () => {
    // Floors evicted since the last rebuild leave nothing to animate.
    if (!sprites.size) return stop();
    displayedFrame = currentFrame();
    const now = performance.now();
    for (const sprite of sprites) setItemAnimationFrame(sprite, displayedFrame, now);
  };
  const neededTickMs = () => {
    for (const sprite of sprites) if (sprite.timing) return TIMED_TICK_MS;
    return ITEM_FRAME_MS;
  };
  return {
    sprites,
    frame,
    /** Whether the frame timer is ticking (playtest readout). */
    get running() { return timer !== undefined; },
    sync() {
      if (!sprites.size) return stop();
      const needed = neededTickMs();
      if (timer !== undefined && needed === tickMs) return;
      stop();
      tick();
      tickMs = needed;
      timer = setInterval(() => inSpan('itemAnim', tick), tickMs);
    },
    destroy() {
      stop();
      sprites.clear();
    },
  };
}
