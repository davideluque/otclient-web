// npm run assets:login-scene -- <converted set> <server data dir>
//
// Draws the living town behind the login (#779) into the converted 8.60 set,
// from its files and the server's map. Local files only; the output is private.
import { join, resolve } from 'node:path';
import { checkOutput, isDirectory, OutputRefused, writePrivateFile } from './lib/assetOutput';
import { makeLoginScene, type ScenePlan } from './lib/loginScene';

/** The crossing with the fountain. The title lies over one plain roof wherever the camera is. */
const TOWN: ScenePlan = {
  x: 989, y: 975, width: 24, height: 14,
  view: { width: 640, height: 360, from: [16, 4], to: [100, 50] },
  walkers: [
    { look: { lookType: 136, head: 113, body: 120, legs: 114, feet: 115 }, way: [[989, 981], [999, 981], [999, 973]], stepMs: 560, restMs: 5000, startMs: 4200 },
    { look: { lookType: 128, head: 78, body: 64, legs: 96, feet: 115 }, way: [[1001, 973], [1001, 981], [1010, 981]], stepMs: 480, restMs: 9000, startMs: 2500 },
    { look: { lookType: 151, head: 114, body: 39, legs: 58, feet: 114 }, way: [[1001, 989], [1001, 984], [999, 984], [999, 982], [990, 982]], stepMs: 620, restMs: 7000, startMs: 1500 },
    { look: { lookType: 140, head: 97, body: 109, legs: 0, feet: 115 }, way: [[1003, 982]], face: 3, stepMs: 500, restMs: 0, startMs: 0 },
    { look: { lookType: 132, head: 115, body: 87, legs: 114, feet: 115 }, way: [[1002, 982]], face: 1, stepMs: 500, restMs: 0, startMs: 0 },
    { look: { lookType: 32, head: 0, body: 0, legs: 0, feet: 0 }, way: [[1000, 984], [1000, 985], [1002, 985]], stepMs: 420, restMs: 6000, startMs: 900 },
  ],
};

const [assetDir, serverDir, ...rest] = process.argv.slice(2);
if (!serverDir || rest.length > 0 || !await isDirectory(assetDir) || !await isDirectory(serverDir)) {
  console.error('Usage: npm run assets:login-scene -- <converted set> <server data dir>');
  process.exit(2);
}
try {
  await checkOutput(assetDir, [serverDir]);
  let bytes = 0;
  const scene = await makeLoginScene(assetDir, serverDir, TOWN, async (name, content) => {
    bytes += content.length;
    await writePrivateFile(join(assetDir, name), content);
  });
  console.log(`${resolve(assetDir)}: ${scene.width}x${scene.height}, ${scene.people.length} people, ${scene.props.length} things, ${Math.round(bytes / 1024)} KB`);
} catch (error) {
  if (!(error instanceof OutputRefused)) throw error;
  console.error(error.message);
  process.exitCode = 2;
}
