// Run from the repository root. The mock assets and stress mode are test-only.
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { basename, join } from 'node:path';
import { TraceMap, originalPositionFor } from '@jridgewell/trace-mapping';

execFileSync('npm',['run','tv:build'],{stdio:'inherit'});
execFileSync('npm',['run','test:e2e','--','-g','stress scene at CPU rate'],{
  stdio:'inherit',env:{...process.env,TV_SMOKE:'1',TV_STRESS:'1'},
});
const rows = [];
const maps = new Map();
for (const name of readdirSync('test-results').filter(n => n.includes('stress-scene'))) {
  const {rate,sample,profile} = JSON.parse(readFileSync(join('test-results',name,'stress.json')));
  const counts = new Map();
  for (const node of profile.nodes) {
    if (!node.hitCount) continue;
    const f = node.callFrame;
    let source = f.functionName || '(browser)';
    if (f.url.includes('/assets/')) {
      const file = join('dist-tv/assets',basename(f.url)+'.map');
      if (!maps.has(file)) maps.set(file,new TraceMap(JSON.parse(readFileSync(file))));
      source = originalPositionFor(maps.get(file),{line:f.lineNumber+1,column:f.columnNumber}).source || source;
    }
    counts.set(source,(counts.get(source) || 0)+node.hitCount);
  }
  const ranked = [...counts].sort((a,b) => b[1]-a[1]);
  const hottest = ranked.find(([file]) => file.includes('/src/') || file.includes('node_modules/'));
  const controller = ranked.filter(([file]) => file.includes('/lib/gamepad/') || file.includes('/lib/tv/'));
  rows.push({rate, fps:sample.fps.toFixed(1), repaint:sample.metrics.match(/repaint (.*)/)[1],
    heap:(sample.heap/1048576).toFixed(1), scans:sample.scans,
    hottest:hottest?.[0].split('/').slice(-3).join('/') || 'No source samples',
    controller:controller.map(([file,n]) => basename(file)+' ('+n+')').join(', ') || 'No samples'});
}
if (rows.length !== 2) throw Error('Expected two CPU rates');
rows.sort((a,b) => a.rate-b.rate);
writeFileSync('docs/tv/PERF.md',[
  '# TV mock stress scene','',
  'Reproduce with `node scripts/tv-perf.mjs` under Node 24 with the Playwright browser installed. The 720p production client renders 30 moving creatures, animated ground, speech and magic effects. Each sample measures six seconds after two seconds of warm-up. Raw CDP profiles are in test-results.','',
  '| CPU slowdown | rAF FPS | Latest repaint and average | JS heap MiB | Modal scans in 6 s | Top sampled script | Controller / TV samples |',
  '|---|---:|---|---:|---:|---|---|',
  ...rows.map(r => '| '+[r.rate+'×',r.fps,r.repaint,r.heap,r.scans,r.hottest,r.controller].join(' | ')+' |'),'',
  'Before tuning, the same fixture measured 2.2 and 0.8 FPS at 4× and 6×. GameWorld.ts dominated both profiles. At 6×, the modal observer accounted for 16 samples and device polling/normalisation for 15. The observer now skips replacement text rows in known presentation containers, and each poll reuses its snapshot’s raw button and axis arrays. The GameWorld traversal overlaps the shared rendering optimisation branches.', '',
  'CDP throttling approximates slower JavaScript on this host. SwiftShader, a tiny generated atlas and a local mock server differ from the TV GPU, real assets and network. Sample counts depend on the profiler and workload. Repeat on the same host to compare changes.','',
].join('\n'));

