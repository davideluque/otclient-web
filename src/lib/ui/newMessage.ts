/**
 * "New message" at the lower edge of a list of messages, for a player who reads further up (#774, #1004).
 * A click goes to the newest one, and it goes away once that is in view. Its place needs `position: relative`.
 * `near`: this many pixels above the end still count as the end.
 */
export function newMessageNote(log: HTMLElement, near = 2) {
  const el = document.createElement('div');
  el.className = 'gp-new';
  el.textContent = 'New message';
  el.hidden = true;
  let following = true;
  const toNewest = (): void => { log.scrollTop = log.scrollHeight; };
  log.addEventListener('scroll', () => {
    if (log.closest('[hidden]')) return; // Hidden with its panel, it has no height to compare.
    following = log.scrollTop + log.clientHeight >= log.scrollHeight - near;
    if (following) el.hidden = true;
  }, { passive: true });
  el.addEventListener('mousedown', event => event.preventDefault()); // What was selected keeps the focus.
  el.addEventListener('click', toNewest);
  return {
    el,
    toNewest,
    /** The newest line is in view, so the next one may move the list. */
    get following(): boolean { return following; },
  };
}
