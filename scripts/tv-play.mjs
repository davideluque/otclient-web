// One command to play on the TV: update, build, start the game server if
// needed, check the host ports, then serve. Safe to rerun at any point.
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';
import { connect } from 'node:net';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

/** Pull only on a clean main; anything else keeps the player's local work untouched. */
export function updatePlan(branch, porcelain) {
  if (branch !== 'main') return `on ${branch}, not main`;
  if (porcelain.split('\n').some((line) => line && !line.startsWith('??'))) return 'local changes';
  return null;
}

/** npm ci only when the lockfile is newer than the last install. */
export function needsInstall(lockMtime, installedMtime) {
  return installedMtime === undefined || lockMtime > installedMtime;
}

/** `lsof -Fpc` output to one entry per listening process. */
export function parseListeners(output) {
  const found = [];
  for (const line of output.split('\n')) {
    if (line.startsWith('p')) found.push({ pid: Number(line.slice(1)), name: '' });
    else if (line.startsWith('c') && found.length) found[found.length - 1].name = line.slice(1);
  }
  return found;
}

/** A listener started by `npm run tv:serve` or this script. */
export function isTVHost(commandLine) {
  return /scripts\/tv\.mjs\s+serve|proxy\/server\.ts/.test(commandLine);
}

const say = (mark, text) => console.log(`${mark} ${text}`);
const quiet = (cmd, args, cwd) => execFileSync(cmd, args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
const loud = (cmd, args, cwd) => execFileSync(cmd, args, { cwd, stdio: 'inherit' });
const fail = (text) => { say('✗', text); process.exit(1); };

function reachable(host, port, ms = 1500) {
  return new Promise((done) => {
    const socket = connect({ host, port: Number(port) });
    const finish = (ok) => { socket.destroy(); done(ok); };
    socket.setTimeout(ms, () => finish(false));
    socket.once('connect', () => finish(true));
    socket.once('error', () => finish(false));
  });
}

function listeners(port) {
  try {
    return parseListeners(quiet('lsof', ['-nP', `-iTCP:${port}`, '-sTCP:LISTEN', '-Fpc'])).map((entry) => {
      let commandLine = entry.name;
      try { commandLine = quiet('ps', ['-o', 'command=', '-p', String(entry.pid)]); } catch { /* exited */ }
      return { ...entry, commandLine };
    });
  } catch { return []; } // lsof exits 1 when nothing listens.
}

async function main() {
  process.chdir(path.resolve(import.meta.dirname, '..'));
  if (!existsSync('.env.tv.local')) fail('Missing .env.tv.local. Copy .env.tv.example and fill it in (docs/tv/TOMORROW.md).');
  process.loadEnvFile('.env.tv.local');
  const env = process.env;
  for (const key of ['HOST_IP', 'OT_HOST']) if (!env[key]) fail(`Set ${key} in .env.tv.local.`);
  const ports = [env.TV_PORT || '8180', env.WS_PORT || '8090'];
  const otPorts = [...new Set([env.OT_LOGIN_PORT || '7171', env.OT_GAME_PORT || '7172'])];
  const update = !process.argv.includes('--no-update');

  // 1. Host ports first: fail fast if another program holds them.
  let hostRunning = false;
  for (const port of ports) {
    for (const owner of listeners(port)) {
      if (!isTVHost(owner.commandLine)) fail(`Port ${port} is in use by "${owner.commandLine.replace(/\s+/g, ' ').slice(0, 80)}" (process ${owner.pid}). Close it, then run this again.`);
      hostRunning = true;
    }
  }

  // 2. Latest code.
  if (update) {
    const skip = updatePlan(quiet('git', ['rev-parse', '--abbrev-ref', 'HEAD']), quiet('git', ['status', '--porcelain']));
    if (skip) say('•', `Not updating (${skip}); building the current checkout.`);
    else {
      try { loud('git', ['pull', '--ff-only', 'origin', 'main']); say('✓', 'Up to date with main.'); }
      catch { say('!', 'Could not pull main (network or diverged history); building the current checkout.'); }
    }
  }

  // 3. Dependencies and build.
  const installed = existsSync('node_modules/.package-lock.json') ? statSync('node_modules/.package-lock.json').mtimeMs : undefined;
  if (needsInstall(statSync('package-lock.json').mtimeMs, installed)) loud('npm', ['ci']);
  else say('✓', 'Dependencies are current.');
  loud('npm', ['run', 'tv:build']);

  // 4. Game server.
  const otUp = async () => (await Promise.all(otPorts.map((p) => reachable(env.OT_HOST, p)))).every(Boolean);
  if (await otUp()) say('✓', `Game server is answering on ${env.OT_HOST}:${otPorts.join('/')}.`);
  else if (!env.OT_COMPOSE_DIR) fail(`Game server is not answering on ${env.OT_HOST}:${otPorts.join('/')}. Start it, or set OT_COMPOSE_DIR in .env.tv.local.`);
  else {
    try { quiet('docker', ['info']); } catch { fail('Docker is not running. Start Docker Desktop, then run this again.'); }
    loud('docker', ['compose', 'up', '-d'], env.OT_COMPOSE_DIR);
    let up = false;
    for (let i = 0; i < 60 && !(up = await otUp()); i++) await new Promise((r) => setTimeout(r, 1000));
    if (!up) fail('The game server did not start listening within a minute. Check `docker compose logs` in OT_COMPOSE_DIR.');
    say('✓', 'Game server started.');
  }

  // 5. macOS firewall: read-only check.
  if (process.platform === 'darwin') {
    const fw = '/usr/libexec/ApplicationFirewall/socketfilterfw';
    try {
      if (quiet(fw, ['--getglobalstate']).includes('enabled') && !quiet(fw, ['--getappblocked', process.execPath]).includes('permitted')) {
        say('!', 'The macOS firewall may block the TV. See "macOS firewall" in docs/tv/QUICK_START.md.');
      }
    } catch { /* firewall tool unavailable */ }
  }

  // 6. Serve until Ctrl-C. A running host already serves the fresh build.
  if (hostRunning) {
    say('✓', 'The TV host is already running and now serves this build. Reopen OTClient on the TV.');
    return;
  }
  say('▶', 'Starting the TV host. Open OTClient on the TV. Press Ctrl-C to stop.');
  const host = spawn(process.execPath, ['scripts/tv.mjs', 'serve'], { stdio: 'inherit', env });
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => host.kill(signal));
  host.on('exit', (code) => process.exit(code ?? 0));
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await main();
