/** A badge can be out of sight even when part of its tab is visible. */
export function tabArrows(left: number, width: number, total: number, unread: { left: number; right: number }[]) {
  const right = left + width;
  return {
    back: left > 1, ahead: right < total - 1,
    before: unread.some(tab => tab.left < left - 1),
    after: unread.some(tab => tab.right > right + 1),
  };
}

export function stripTabs(tabs: HTMLElement) {
  function arrow(label: string, direction: number): HTMLButtonElement {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'strip-arrow';
    button.textContent = direction < 0 ? '‹' : '›';
    button.setAttribute('aria-label', label);
    button.addEventListener('click', () => { tabs.scrollLeft += direction * tabs.clientWidth * .9; });
    return button;
  }
  const back = arrow('Earlier tabs', -1), ahead = arrow('More tabs', 1);
  tabs.before(back);
  tabs.after(ahead);
  function draw(): void {
    if (!tabs.closest('.strip') || !tabs.clientWidth) return;
    const unread = [...tabs.querySelectorAll<HTMLElement>('[data-unread]')].map(tab => {
      const left = tab.offsetLeft - tabs.offsetLeft;
      return { left, right: left + tab.offsetWidth };
    });
    const state = tabArrows(tabs.scrollLeft, tabs.clientWidth, tabs.scrollWidth, unread);
    // Where all tabs fit, the arrows take no room.
    back.hidden = ahead.hidden = !state.back && !state.ahead;
    back.style.visibility = state.back ? 'visible' : 'hidden';
    ahead.style.visibility = state.ahead ? 'visible' : 'hidden';
    back.classList.toggle('dot', state.before);
    ahead.classList.toggle('dot', state.after);
  }
  tabs.addEventListener('scroll', draw);
  tabs.addEventListener('wheel', event => {
    if (!tabs.closest('.strip') || !event.deltaY || event.deltaX) return;
    event.preventDefault();
    tabs.scrollLeft += event.deltaY * (event.deltaMode ? 30 : 1);
  }, { passive: false });
  return draw;
}
