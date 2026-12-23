/**
 * Close the TV app and confirm it is gone. The TV may take a moment to stop it.
 * Closing an app that is not running can fail, which is fine: only the check counts.
 */
export async function closedBeforeLaunch(close, isRunning, { checks = 5, waitMs = 1000 } = {}) {
  await close().catch(() => {});
  for (let i = 0; i < checks; i++) {
    if (i) await new Promise((done) => setTimeout(done, waitMs));
    if (!await isRunning()) return true;
  }
  return false;
}
