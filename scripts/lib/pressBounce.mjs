/** The pop keeps its last frame until release, then starts a separate return animation.
 * Wait for both to disappear, ignoring unrelated animations such as spell cooldowns. */
export function waitForBounces(page) {
  return page.waitForFunction(() => !document.getAnimations().some(a => a.id === 'press-bounce'));
}
