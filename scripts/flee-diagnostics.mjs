// The development walkthrough observes the same topmost surface as the
// controller and reports its fixed label.
export async function prepareFleePad() {
  const { topSurface } = await import('/src/lib/gamepad/focus.ts');
  const surfaces = [
    'game-menu-pane', 'settings-pane', 'jamera-login', 'full-chat', 'action-sheet-backdrop', 'pad-keyboard',
    'changelog-pane', 'vip-list', 'spell-customizer', 'death-dialog', 'text-window', 'shop-pane', 'trade-pane',
  ];
  window.holdFleeEast = () => {
    const started = performance.now();
    const elapsed = () => Math.round(performance.now() - started);
    function state() {
      const ui = topSurface();
      const pane = document.querySelector('[data-pad-focused]');
      const surface = ui ? surfaces.find(name => ui.classList.contains(name)) ?? 'dialog' : pane ? 'container' : 'none';
      const world = window.jameraWorld;
      return {
        atMs: elapsed(), polls: window.padPolls, axisX: window.testPad.axes[0], connected: Number(window.testPad.connected),
        domMode: ui || !document.querySelector('.controller-hud') ? 'ui' : pane ? 'pane' : 'game', surface,
        controllerModal: Number(document.documentElement.classList.contains('tv-modal-open')),
        visible: Number(!document.hidden), focused: Number(document.hasFocus()),
        x: world.playerX, y: world.playerY, z: world.playerZ, selfSteps: world.selfSteps,
      };
    }
    let eastSamples = 0;
    let firstEast = null;
    let lastEastMs = null;
    const previous = window.observeWalkthroughPad;
    window.observeWalkthroughPad = pad => {
      previous?.(pad);
      if (!pad.connected || pad.axes[0] !== 1) return;
      eastSamples++;
      if (eastSamples === 1) firstEast = state();
      lastEastMs = elapsed();
    };
    window.releaseFleeEast = () => {
      try { return {eastSamples, firstEast, lastEastMs, end: state()}; }
      finally {
        window.testPad.axes[0] = 0;
        window.observeWalkthroughPad = previous;
      }
    };
    window.testPad.axes[0] = 1;
    return state();
  };
}
