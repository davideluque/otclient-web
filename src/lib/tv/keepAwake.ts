import { debugConsole } from '../debugConsole';
import { KEEP_AWAKE_MP4, KEEP_AWAKE_WEBM } from './keepAwakeMedia';

/**
 * Issue #457: webOS counts remote and pointer input as activity, but not
 * Gamepad API input, so controller-only play looks idle and the TV starts its
 * screensaver. LG documents a single condition that holds the screensaver
 * off: a video playing in full screen
 * (https://webostv.developer.lge.com/develop/guides/screensaver). There is no
 * public API a hosted web app can call instead, and the Screen Wake Lock API
 * is missing from webOS 6's Chromium 79. So while a controller is in recent
 * use in game, a muted looping clip fills the viewport behind the game.
 */

/** Controller input older than this lets the TV idle as usual. */
export const CONTROLLER_AWAKE_MS = 5 * 60 * 1000;
/** Sampling the pads this often catches held sticks and almost every tap. */
export const PAD_POLL_MS = 250;
const AXIS_DEADZONE = 0.3;

interface PadLike {
  readonly connected: boolean;
  readonly buttons: ReadonlyArray<{ readonly pressed: boolean }>;
  readonly axes: ReadonlyArray<number>;
}

export interface KeepAwakeInputs {
  inGame: boolean;
  visible: boolean;
  padConnected: boolean;
  lastPadInputAt: number;
  now: number;
}

export function shouldKeepAwake({ inGame, visible, padConnected, lastPadInputAt, now }: KeepAwakeInputs): boolean {
  return inGame && visible && padConnected && now - lastPadInputAt < CONTROLLER_AWAKE_MS;
}

/** Buttons held and sticks pushed past the deadzone, or null with no pad.
 * Stick noise at rest stays inside the deadzone, so a pad lying on the sofa
 * does not count as play. */
export function padSnapshot(pads: ArrayLike<PadLike | null>): { state: string; held: boolean } | null {
  let state = '';
  let held = false;
  let connected = false;
  for (let i = 0; i < pads.length; i++) {
    const pad = pads[i];
    if (!pad?.connected) continue;
    connected = true;
    state += i + ':';
    for (const button of pad.buttons) {
      state += button.pressed ? '1' : '0';
      if (button.pressed) held = true;
    }
    for (const axis of pad.axes) {
      const pushed = axis > AXIS_DEADZONE ? '+' : axis < -AXIS_DEADZONE ? '-' : '0';
      state += pushed;
      if (pushed !== '0') held = true;
    }
    state += ';';
  }
  return connected ? { state, held } : null;
}

/** Input that is held (a stick pushed for a long walk) counts, and so does
 * any change between samples, such as a release. Merely connecting does not. */
export function createPadActivity() {
  let previous: string | null = null;
  let lastInputAt = -Infinity;
  return {
    sample(pads: ArrayLike<PadLike | null>, now: number) {
      const snapshot = padSnapshot(pads);
      if (snapshot && (snapshot.held || (previous !== null && snapshot.state !== previous))) lastInputAt = now;
      previous = snapshot?.state ?? null;
      return { connected: snapshot !== null, lastInputAt };
    },
  };
}

export interface KeepAwakeEnv {
  doc?: Document;
  win?: Window;
  getGamepads?: () => ArrayLike<PadLike | null>;
  now?: () => number;
}

/** Starts the TV keep-awake loop. Call only in TV mode. Returns a stop function. */
export function startTVKeepAwake({
  doc = document,
  win = window,
  getGamepads = () => (typeof navigator.getGamepads === 'function' ? navigator.getGamepads() : []),
  now = () => performance.now(),
}: KeepAwakeEnv = {}): () => void {
  const activity = createPadActivity();
  let inGame = false;
  let video: HTMLVideoElement | null = null;
  let warned = false;

  function show() {
    if (video) return;
    video = doc.createElement('video');
    video.className = 'tv-keep-awake';
    video.setAttribute('aria-hidden', 'true');
    video.muted = true;
    video.loop = true;
    video.autoplay = true;
    video.playsInline = true;
    video.setAttribute('muted', '');
    video.setAttribute('playsinline', '');
    for (const [src, type] of [[KEEP_AWAKE_MP4, 'video/mp4'], [KEEP_AWAKE_WEBM, 'video/webm']]) {
      const source = doc.createElement('source');
      source.src = src;
      source.type = type;
      video.appendChild(source);
    }
    doc.body.prepend(video);
    const playing = video.play() as Promise<void> | undefined;
    playing?.catch((error: unknown) => {
      if (warned) return;
      warned = true;
      debugConsole?.info('[tv] keep-awake video did not play:', error instanceof Error ? error.message : error);
    });
  }
  function hide() {
    if (!video) return;
    video.pause();
    video.remove();
    video = null;
  }
  function tick() {
    const { connected, lastInputAt } = activity.sample(getGamepads(), now());
    const keep = shouldKeepAwake({
      inGame, visible: !doc.hidden, padConnected: connected, lastPadInputAt: lastInputAt, now: now(),
    });
    if (keep) show(); else hide();
  }
  const ready = () => { inGame = true; tick(); };
  const left = () => { inGame = false; hide(); };
  win.addEventListener('tv-world-ready', ready);
  win.addEventListener('tv-world-left', left);
  doc.addEventListener('visibilitychange', tick);
  const timer = win.setInterval(tick, PAD_POLL_MS);
  return () => {
    win.clearInterval(timer);
    win.removeEventListener('tv-world-ready', ready);
    win.removeEventListener('tv-world-left', left);
    doc.removeEventListener('visibilitychange', tick);
    hide();
  };
}
