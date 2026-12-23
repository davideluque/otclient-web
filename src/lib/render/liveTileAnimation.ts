import {setItemAnimationFrame, type AnimatedSprite} from '../tileRenderer';
import {inSpan} from '../frameSpans';

// The 7.6 assets do not store per-phase durations. Match the offline viewer.
const FRAME_MS = 500;

export function createLiveTileAnimation() {
  const sprites = new Set<AnimatedSprite>();
  let timer: ReturnType<typeof setInterval> | undefined;
  let displayedFrame = 0;
  const currentFrame = () => Math.floor(performance.now() / FRAME_MS);
  const frame = () => timer === undefined ? currentFrame() : displayedFrame;
  function stop() {
    clearInterval(timer);
    timer = undefined;
  }
  const tick = () => {
    // Floors evicted since the last rebuild leave nothing to animate.
    if (!sprites.size) return stop();
    displayedFrame = currentFrame();
    for (const sprite of sprites) setItemAnimationFrame(sprite, displayedFrame);
  };
  return {
    sprites,
    frame,
    /** Whether the frame timer is ticking (playtest readout). */
    get running() { return timer !== undefined; },
    sync() {
      if (!sprites.size) stop();
      else if (timer === undefined) {
        tick();
        timer = setInterval(() => inSpan('itemAnim', tick), FRAME_MS);
      }
    },
    destroy() {
      stop();
      sprites.clear();
    },
  };
}
