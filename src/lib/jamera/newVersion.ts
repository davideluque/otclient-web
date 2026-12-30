/** A slow answer may arrive after the player has already started logging in. */
export async function checkNewVersion(stamp: string, atLogin: () => boolean): Promise<void> {
  if (!stamp || !atLogin()) return;
  const stop = new AbortController(), timer = setTimeout(() => stop.abort(), 5000);
  try {
    const response = await fetch('/version.txt', { cache: 'no-store', signal: stop.signal });
    if (!response.ok) return;
    const next = (await response.text()).trim();
    if (stop.signal.aborted || next === stamp || !/^\d{8}(-[a-f0-9]{12,})?$/.test(next) || !atLogin()) return;

    // Even if the server still gives us the old page, try each version only once in this tab.
    const key = 'otclient.reload.' + next;
    if (sessionStorage.getItem(key)) return;
    sessionStorage.setItem(key, '1');
    if (sessionStorage.getItem(key) === '1') location.reload();
  } catch {
    // Offline, timed out or unable to remember the reload. Keep this page.
  } finally {
    clearTimeout(timer);
  }
}
