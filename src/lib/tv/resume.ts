import type { GameClient } from '../net/common/GameClient';

/** The Jamera server sends an idle ping every five seconds. Any inbound frame
 * proves that this particular session survived standby, including a ping. */
export function watchTVResume(getClient: () => GameClient) {
  let checking: (() => void) | null = null;
  let hidden = document.hidden;
  function check() {
    checking?.();
    const client = getClient();
    if (document.hidden || client.getState() !== 'in_game') return;
    const message = document.createElement('p');
    message.setAttribute('role','status');
    message.className = 'tv-resume-status';
    message.textContent = 'Checking game connection…';
    document.body.appendChild(message);
    let host = false, received = false, active = true;
    const probe = new AbortController();
    const cancelFrame = client.getDispatcher().nextFrame(() => { received = true; finish(); });
    const timer = window.setTimeout(failed,12000);
    function cancel() {
      active = false;
      clearTimeout(timer);
      probe.abort();
      cancelFrame();
      message.remove();
      checking = null;
    }
    function failed() {
      if (!active) return;
      cancel();
      if (client.getState() === 'in_game') client.disconnect();
    }
    function finish() { if (active && received && host) cancel(); }
    checking = cancel;
    void fetch('/icon-180.png',{cache:'no-store',signal:probe.signal}).then(response => {
      if (!response.ok) { failed(); return; }
      host = true;
      finish();
    },failed);
  }
  function visibility() {
    if (document.hidden) { hidden = true; checking?.(); }
    else if (hidden) { hidden = false; check(); }
  }
  function pageShow(e: PageTransitionEvent) { if (e.persisted) check(); }
  const leave = () => checking?.();
  document.addEventListener('visibilitychange',visibility);
  document.addEventListener('webOSRelaunch',check);
  window.addEventListener('pageshow',pageShow);
  window.addEventListener('tv-world-left',leave);
  return () => {
    leave();
    document.removeEventListener('visibilitychange',visibility);
    document.removeEventListener('webOSRelaunch',check);
    window.removeEventListener('pageshow',pageShow);
    window.removeEventListener('tv-world-left',leave);
  };
}

