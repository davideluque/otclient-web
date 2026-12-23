import type { SpriteStream } from '../webAssets/streamingAtlas';

/** A quick load shows no message at all. */
const SHOW_AFTER_MS = 400;
const REFRESH_MS = 100;
/** By then a world whose pictures are all still loaded from the last session has been drawn. */
const GIVE_UP_MS = 10_000;

/** Says how much of the first picture has loaded, until it is complete. Returns the remover. */
export function mountPictureProgress(stream: SpriteStream, parent: HTMLElement = document.body): () => void {
  const el = document.createElement('div');
  el.setAttribute('role', 'status');
  el.className = 'picture-progress';
  el.style.cssText = 'position:fixed;left:50%;bottom:calc(25% + var(--game-inset-bottom, 0px));transform:translateX(-50%);'
    + 'background:rgba(0,0,0,.7);color:#eee;font:1rem system-ui;padding:.4em .9em;border-radius:8px;z-index:5;pointer-events:none';
  const startedAt = performance.now();
  let seen = false;
  const timer = setInterval(() => {
    const progress = stream.firstPicture();
    seen ||= progress !== null;
    if (!progress) {
      // Null before the first map packet too.
      if (seen || performance.now() - startedAt > GIVE_UP_MS) stop();
      return;
    }
    if (performance.now() - startedAt < SHOW_AFTER_MS) return;
    el.textContent = `Loading pictures… ${progress.ready} of ${progress.needed}`;
    if (!el.isConnected) parent.appendChild(el);
  }, REFRESH_MS);
  function stop(): void {
    clearInterval(timer);
    el.remove();
  }
  return stop;
}
