// Playwright's fake requestAnimationFrame runs on a timer, so it does not wait for
// the renderer as the real one does. Software WebGL then queues frames faster than
// it draws them, and the whole browser stalls on that queue: the next test can
// spend a minute creating its context. Install the clock through here instead.
export async function installClock(page, options) {
  await page.clock.install(options);
  // Added after the clock, so this wraps the fake requestAnimationFrame.
  await page.addInitScript(() => {
    const drawn = new Set();
    const proto = window.WebGL2RenderingContext.prototype;
    for (const name of ['clear', 'drawArrays', 'drawElements', 'drawArraysInstanced', 'drawElementsInstanced']) {
      const draw = proto[name];
      proto[name] = function (...args) { drawn.add(this); return draw.apply(this, args); };
    }
    const pixel = new Uint8Array(4);
    const frame = window.requestAnimationFrame;
    window.requestAnimationFrame = callback => frame(time => {
      callback(time);
      // Reading a pixel returns once the queued drawing is done.
      for (const gl of drawn) gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
      drawn.clear();
    });
  });
}
