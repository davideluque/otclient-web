/**
 * Full screen on a computer (#707): the button on the login page and Game
 * menu → Full screen. It stays on until the player switches it off there.
 * Browsers want a click or key for it. In Chrome a controller button counts
 * as well, in Safari it does not: then the player hears what to do instead.
 */
export const FULL_SCREEN_REFUSED = 'The browser allows full screen only with mouse or keyboard. Click Full screen with the mouse, or press F11 (Ctrl+Cmd+F on a Mac).';
export const FULL_SCREEN_ENDED = 'Full screen ended. You can switch it on again in the menu.';

/** Chrome and Edge: a page in full screen may keep Escape, so only holding it leaves. Newer Safari and Firefox take it as an option. */
interface KeyboardLock { lock?(keys: string[]): Promise<void> }

/**
 * Escape belongs to the game now: some programs also send it for a controller's circle or Options. The others close or
 * change a tab with Ctrl or Cmd, also in full screen, unless they are asked for by name (docs/browser-keys.md).
 */
const KEPT = ['Escape', 'KeyW', 'KeyT', 'KeyN', 'Tab', 'PageUp', 'PageDown'];

interface FullScreenHost {
  /** The browser said no. */
  refused(text: string): void;
  /** It ended without the player asking the game for it. */
  ended(text: string): void;
  changed(): void;
}

export interface FullScreen {
  readonly supported: boolean;
  readonly on: boolean;
  toggle(): void;
}

export function bindFullScreen(host: FullScreenHost, doc: Document = document,
  keyboard = (navigator as Navigator & { keyboard?: KeyboardLock }).keyboard): FullScreen {
  const page = doc.documentElement;
  let leaving = false, wasOn = !!doc.fullscreenElement;
  const refused = () => host.refused(FULL_SCREEN_REFUSED);
  doc.addEventListener('fullscreenchange', () => {
    const on = !!doc.fullscreenElement;
    if (on) keyboard?.lock?.(KEPT)?.catch(() => { /* Then Escape leaves, as in other browsers. */ });
    else if (wasOn && !leaving) host.ended(FULL_SCREEN_ENDED);
    wasOn = on;
    leaving = false;
    host.changed();
  });
  return {
    supported: typeof page.requestFullscreen === 'function',
    get on() { return !!doc.fullscreenElement; },
    toggle() {
      if (doc.fullscreenElement) {
        leaving = true;
        void doc.exitFullscreen().catch(() => { leaving = false; });
        return;
      }
      // It says beforehand that it would refuse. Older ones do not: they are asked.
      if (navigator.userActivation?.isActive === false) { refused(); return; }
      const plain: FullscreenOptions = { navigationUI: 'hide' }, locked = { ...plain, keyboardLock: 'browser' };
      try { page.requestFullscreen(locked).catch(() => page.requestFullscreen(plain)).catch(refused); } catch { refused(); }
    },
  };
}
