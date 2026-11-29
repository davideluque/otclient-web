const ERROR_NAMES = ['TypeError', 'ReferenceError', 'RangeError', 'SyntaxError', 'Error'];

/** Fixed error label; never the message, stack or location. */
export function errorLabel(name: unknown): string {
  return typeof name === 'string' && ERROR_NAMES.includes(name) ? name : 'Other';
}

/**
 * Forwards only fixed labels and counts, never error text. Startup exceptions are reported the same way by the
 * classic handler in jamera.html.
 */
export function startTVLogs(proxy: string): void {
  // Root path on the proxy's host, like /telemetry and /playtest and jamera.html's startup handler, so a
  // proxy behind a path (wss://host/ws) still posts to https://host/tv/log.
  const endpoint = new URL(proxy).origin.replace(/^ws/, 'http') + '/tv/log';
  const build = document.querySelector<HTMLMetaElement>('meta[name="tv-build"]')?.content;
  const post = (event: Record<string, string>) => {
    void fetch(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...event, build }) }).catch(() => {});
  };
  post({ kind: 'boot' });
  window.addEventListener('tv-world-ready', () => post({ kind:'renderer-ready' }));
  window.addEventListener('tv-render-error', (e) => {
    const { name } = (e as CustomEvent<{ name?: string }>).detail;
    post({ kind: 'renderer-error', errorName: errorLabel(name) });
  });
  document.addEventListener('visibilitychange', () => post({ kind: document.visibilityState === 'hidden' ? 'hidden' : 'visible' }));
}
