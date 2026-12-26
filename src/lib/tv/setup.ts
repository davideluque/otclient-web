/** What only a TV needs: the 5% overscan margins. */
export function configureTV(): void {
  const resize = () => {
    const style = document.documentElement.style;
    for (const side of ['top','bottom']) style.setProperty('--game-inset-' + side, Math.round(innerHeight * .05) + 'px');
    for (const side of ['left','right']) style.setProperty('--game-inset-' + side, Math.round(innerWidth * .05) + 'px');
  };
  resize();
  window.addEventListener('resize', resize);
}
