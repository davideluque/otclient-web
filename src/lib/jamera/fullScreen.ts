/**
 * Game menu → Full screen on a computer (#707). Browsers may refuse it when
 * the request comes from a controller button rather than a click or key, so
 * a refusal names the keyboard shortcut instead of failing silently.
 */
export const FULL_SCREEN_REFUSED = 'The browser did not allow full screen from here. Press F11 (Ctrl+Cmd+F on a Mac).';

export function toggleFullScreen(tell: (text: string) => void, doc: Document = document): void {
  if (doc.fullscreenElement) {
    void doc.exitFullscreen?.().catch(() => { /* Already left. */ });
    return;
  }
  let request: Promise<void> | undefined;
  try {
    request = doc.documentElement.requestFullscreen?.();
  } catch {
    request = undefined;
  }
  if (!request) { tell(FULL_SCREEN_REFUSED); return; }
  request.catch(() => tell(FULL_SCREEN_REFUSED));
}
