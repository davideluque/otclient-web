import { writeFile } from 'node:fs/promises';
import { test } from '@playwright/test';

// Observe the test pad and rendered frames without issuing another gamepad read
// or waiting for the browser during teardown. The trace times each driver call.
function observeWalkthrough(prefix) {
  const report = event => console.debug(prefix + JSON.stringify({
    documentMs: Math.round(performance.now()), polls: window.padPolls, ...event,
  }));
  let lastInput;
  window.observeWalkthroughPad = pad => {
    const buttons = [];
    pad.buttons.forEach((button, index) => { if (button.pressed) buttons.push(index); });
    const input = JSON.stringify([buttons, pad.axes]);
    if (input === lastInput) return;
    lastInput = input;
    report({event: 'sample', buttons, axes: pad.axes});
  };

  const sheets = document.getElementsByClassName('action-sheet');
  const guides = document.getElementsByClassName('controller-world-action');
  let lastFocus, lastSheet, lastGuide, lastFrame, lastReport = -Infinity;
  function frame(at) {
    const gapMs = lastFrame === undefined ? 0 : Math.round(at - lastFrame);
    lastFrame = at;
    const focus = document.activeElement;
    const sheet = sheets[0];
    const guide = guides[0]?.textContent;
    if (focus !== lastFocus || sheet !== lastSheet || guide !== lastGuide || gapMs >= 250 || at - lastReport >= 1000) {
      lastFocus = focus;
      lastSheet = sheet;
      lastGuide = guide;
      lastReport = at;
      const world = window.jameraWorld;
      report({event: 'frame', gapMs, sheet: !!sheet,
        focus: focus && (focus.getAttribute('aria-label') ||
          (focus === document.body ? 'body' : focus.textContent.trim().slice(0, 80))),
        guide,
        position: world && [world.playerX, world.playerY, world.playerZ],
        facing: world?.getCreature(world.playerCreatureId)?.direction,
      });
    }
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
}

export const walkthrough = test.extend({
  trace: {mode: 'retain-on-failure', screenshots: false, snapshots: false, sources: true},
  checkpoint: async ({page}, use, info) => {
    const started = performance.now();
    const elapsed = () => Math.round(performance.now() - started);
    const phases = [];
    const browser = [];
    const prefix = 'Controller walkthrough: ';
    const collect = message => {
      const line = message.text();
      if (line.startsWith(prefix)) browser.push({receivedAtMs: elapsed(), ...JSON.parse(line.slice(prefix.length))});
    };
    page.on('console', collect);
    await page.addInitScript(observeWalkthrough, prefix);
    const mark = name => {
      const atMs = elapsed();
      const previous = phases.at(-1);
      if (previous) previous.durationMs = atMs - previous.atMs;
      phases.push({name, atMs});
    };
    await use(mark);
    page.off('console', collect);
    if (info.status !== info.expectedStatus) {
      // Teardown includes failure screenshot time. Leave the interrupted phase
      // open and use the failing driver's trace entry for its end.
      const path = info.outputPath('controller-walkthrough.json');
      await writeFile(path, JSON.stringify({test: info.title, phases, browser}, null, 2));
      await info.attach('controller-walkthrough', {path, contentType: 'application/json'});
      const frames = browser.filter(e => e.event === 'frame');
      const lastFrame = frames.at(-1);
      const lastInput = browser.findLast(e => e.event === 'sample');
      const slowestFrames = frames.sort((a,b) => b.gapMs - a.gapMs).slice(0, 3);
      console.log('Controller walkthrough', JSON.stringify({phases, slowestFrames, lastFrame, lastInput}));
    }
  },
});
