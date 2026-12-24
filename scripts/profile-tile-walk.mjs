// Developer benchmark. Run against the Vite dev server, proxy and populated mock.
import { chromium } from 'playwright';
import { writeFileSync } from 'node:fs';
import { mockAssets, stressAssets } from './mock-assets.mjs';

const url = process.argv[2];
if (!url) throw Error('Pass the local mock client URL');
const browser = await chromium.launch({args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']});
try {
  const page = await browser.newPage({viewport:{width:1280,height:720}});
  for (const [name,body] of Object.entries(process.env.TV_STRESS === '1' ? stressAssets : mockAssets)) {
    await page.route('**/assets/760/'+name, route => route.fulfill({body}));
  }
  await page.goto(url);
  await page.getByLabel('Account number',{exact:true}).fill('1');
  await page.getByLabel('Password').fill('1');
  await page.getByRole('button',{name:'Log in'}).click();
  await page.getByRole('button',{name:/Trinity/}).click();
  await page.waitForFunction(() => window.jameraPixi?.stage.children.length);
  const session = await page.context().newCDPSession(page);
  await session.send('Emulation.setCPUThrottlingRate',{rate:4});
  await session.send('Performance.enable');
  const busy = async () => Object.fromEntries((await session.send('Performance.getMetrics')).metrics.map(m => [m.name, m.value]));
  await page.evaluate(async () => {
    window.longTasks = [];
    new PerformanceObserver(list => { for (const e of list.getEntries()) window.longTasks.push(e.duration); }).observe({entryTypes:['longtask']});
    const {setMetricsSink} = await import('/src/lib/jamera/metrics.ts');
    window.repaints = [];
    setMetricsSink({report(name,ms){if(name==='repaint') window.repaints.push(ms);}});
  });
  // PROFILE_OUT=<file> also records a CDP CPU profile of the walk.
  if (process.env.PROFILE_OUT) {
    await session.send('Profiler.enable');
    await session.send('Profiler.setSamplingInterval',{interval:200});
    await session.send('Profiler.start');
  }
  const busyBefore = await busy();
  await page.keyboard.down('ArrowRight');
  try {
    const sample = await page.evaluate(async () => {
      const frames = [];
      const stepFrames = [];
      const first = performance.now();
      let previous = first;
      const before = window.jameraWorld.selfSteps;
      let lastStep = before, afterStep = false;
      await new Promise((resolve,reject) => {
        function frame(now) {
          const steps = window.jameraWorld.selfSteps;
          const interval = now - previous;
          if (interval > 0) {
            frames.push(interval);
            if (steps !== lastStep || afterStep) stepFrames.push(interval);
          }
          afterStep = steps !== lastStep;
          lastStep = steps;
          previous=now;
          if (steps-before >= 32 && !afterStep) resolve();
          else if (now-first > 90000) reject(Error('Walk did not reach the sampling distance'));
          else requestAnimationFrame(frame);
        }
        requestAnimationFrame(frame);
      });
      const summarize = values => {
        const ordered = [...values].sort((a,b)=>a-b);
        if (!ordered.length) throw Error('Empty measurement');
        return {samples:ordered.length,overTwoFrames:ordered.filter(ms => ms > 1000/30).length,p50:ordered[Math.floor(ordered.length*0.5)],p90:ordered[Math.floor(ordered.length*0.9)],max:ordered.at(-1)};
      };
      return {steps:window.jameraWorld.selfSteps-before,repaint:summarize(window.repaints),frames:summarize(frames),stepFrames:summarize(stepFrames)};
    });
    if (process.env.PROFILE_OUT) {
      const {profile} = await session.send('Profiler.stop');
      writeFileSync(process.env.PROFILE_OUT,JSON.stringify(profile));
    }
    // Main-thread time (ms) per confirmed step. Unlike rAF intervals this
    // excludes the software GPU process, which dominates frame pacing here.
    const busyAfter = await busy();
    const perStep = name => +((busyAfter[name] - busyBefore[name]) * 1000 / sample.steps).toFixed(1);
    sample.mainThreadPerStep = {task: perStep('TaskDuration'), script: perStep('ScriptDuration')};
    const longTasks = await page.evaluate(() => [...window.longTasks].sort((a,b)=>a-b));
    sample.longTasks = {count: longTasks.length, max: longTasks.at(-1) ?? 0};
    console.log(JSON.stringify(sample));
  } finally {await page.keyboard.up('ArrowRight');}
} finally {await browser.close();}
