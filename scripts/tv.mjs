import { spawn } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { isIP } from 'node:net';
import path from 'node:path';
import { closedBeforeLaunch } from './tv-app.mjs';
import { secondProxyEnv, secondServer } from './second-server.mjs';
import { launchServer, localServer, packagedServers, pageOrigins } from './tv-servers.mjs';

process.chdir(path.resolve(import.meta.dirname, '..'));
if (existsSync('.env.tv.local')) process.loadEnvFile('.env.tv.local');
const env = process.env;
const command = process.argv[2];
const device = env.TV_DEVICE || 'sofa';
const id = 'org.otclient.tv';
const output = '.webos-build';
const ipk = output + '/' + id + '_1.0.0_all.ipk';
const port = env.TV_PORT || '8180';
const active = new Set();
function stop() { for (const child of active) child.kill(); }
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
async function run(binary, args) {
  const child = spawn(binary, args, { stdio: 'inherit', env });
  active.add(child);
  try {
    const [code, signal] = await once(child, 'exit');
    if (code !== 0) throw Error(binary + ' exited with ' + (signal || code));
  } finally { active.delete(child); }
}
async function pack() {
  const resolution = env.TV_RESOLUTION || '1280x720';
  if (!['1280x720','1920x1080'].includes(resolution)) throw Error('Unsupported TV_RESOLUTION');
  await mkdir(output, { recursive: true });
  const shell = await mkdtemp(path.join(output, 'shell-'));
  try {
    for (const file of ['index.html','config.js','destination.js','launch.js','icon.png','large-icon.png']) {
      await copyFile(path.join('platforms/webos/shell', file), path.join(shell, file));
    }
    const settings = packagedServers(env);
    if (settings) await writeFile(path.join(shell, 'config.js'), 'var tvDefaults = ' + JSON.stringify(settings) + ';\n');
    const info = JSON.parse(await readFile('platforms/webos/shell/appinfo.json', 'utf8'));
    await writeFile(path.join(shell, 'appinfo.json'), JSON.stringify({ ...info, resolution }));
    await run('ares-package', [shell, '-o', output]);
  } finally {
    await rm(shell, { recursive: true, force: true });
  }
}
async function isRunning() {
  const child = spawn('ares-launch', ['-d', device, '--running'], { stdio: ['ignore', 'pipe', 'inherit'], env });
  active.add(child);
  try {
    let out = '';
    child.stdout.on('data', (chunk) => { out += chunk; });
    const [code] = await once(child, 'close');
    if (code !== 0) throw Error('Could not check whether the game is still open on the TV. Check that it is on and Developer Mode is active.');
    return out.includes(id);
  } finally { active.delete(child); }
}
const close = () => run('ares-launch', ['-d', device, '--close', id]);
async function launch(options = process.argv) {
  const server = launchServer(env, options);
  // An open app only relaunches its current page, which keeps the server it has.
  if ((options.includes('--live') || options.includes('--local')) && !await closedBeforeLaunch(close, isRunning)) {
    throw Error('Could not close the game on the TV, so it would stay on its current server. Close it with the remote, then run this again.');
  }
  await run('ares-launch', ['-d', device, id, '-p', JSON.stringify({
    ...server,
    resetPad: process.argv.includes('--reset-pad'), diagnostics: process.argv.includes('--diagnostics'), logs: process.argv.includes('--logs'), metrics: process.argv.includes('--metrics'), playtest: process.argv.includes('--playtest'),
  })]);
}
/** The proxy of the second game server. Without it the first one still plays, so a failure only warns. */
function serveSecond() {
  const server = secondServer(env);
  if (!server) return null;
  const proxy = spawn(process.execPath, ['--import', 'tsx', 'proxy/server.ts'], {
    stdio: ['ignore', 'inherit', 'inherit'], env: secondProxyEnv(env, server),
  });
  active.add(proxy);
  proxy.once('exit', (code, signal) => {
    active.delete(proxy);
    if (code !== 0 && signal !== 'SIGTERM' && signal !== 'SIGINT') console.warn(`! ${server.name} cannot be played: its proxy stopped (${signal || code}). Is port ${server.proxyPort} in use?`);
  });
  return proxy;
}
async function serve(onReady) {
  if (!env.OT_HOST) throw Error('Set OT_HOST in .env.tv.local.');
  env.WS_ALLOWED_ORIGINS = pageOrigins(env).join(',');
  env.TV_DIAGNOSTICS = '1';
  const { preview } = await import('vite');
  const server = await preview({ configFile: 'vite.tv.config.ts',
    // `npm run play` sets WS_HOST: page and proxy then listen on this computer only.
    preview: { host: env.WS_HOST || (isIP(env.HOST_IP) === 6 ? '::' : '0.0.0.0'), port:Number(port), strictPort:true } });
  const proxy = spawn(process.execPath, ['--import', 'tsx', 'proxy/server.ts'], {
    stdio: ['ignore','inherit','inherit','ipc'], env,
  });
  active.add(proxy);
  const second = serveSecond();
  const exited = once(proxy, 'exit').then(([code, signal]) => {
    if (code !== 0 && signal !== 'SIGTERM' && signal !== 'SIGINT') throw Error('Proxy exited with ' + (signal || code));
    return false;
  });
  try {
    const ready = once(proxy, 'message').then(([event]) => event === 'tv-proxy-listening');
    if (!await Promise.race([ready, exited])) return;
    if (onReady) await onReady();
    await exited;
  } finally {
    proxy.kill();
    second?.kill();
    active.delete(proxy);
    await server.close();
  }
}
const install = () => run('ares-install', ['-d', device, ipk]);
switch (command) {
  case 'package': await pack(); break;
  case 'install': await install(); break;
  case 'inspect': await run('ares-inspect', ['-d', device, '--app', id, '--open']); break;
  case 'launch': await launch(); break;
  case 'close': await close(); break;
  case 'serve': await serve(); break;
  case 'deploy':
    localServer(env);
    if (!env.OT_HOST) throw Error('Set OT_HOST in .env.tv.local.');
    await run('npm', ['run','tv:build']);
    await pack();
    await install();
    // This command serves the game itself, so it opens that, also when a live server is set.
    await serve(() => launch(['--local']));
    break;
  default: throw Error('Unknown TV command');
}
