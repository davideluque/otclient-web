// One command to play on the TV (`npm run tv:play`) or in this computer's
// browser (`npm run play`, --browser): update, build, start the game server if
// needed, check the host ports, then serve. Safe to rerun at any point.
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, lstatSync, statSync } from 'node:fs';
import { connect } from 'node:net';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { secondServer } from './second-server.mjs';
import { answers, createTunnel, heldHere, sshHost, tunnelPorts } from './tv-tunnel.mjs';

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

/** Whether lsof's names (-Fn) say that nothing outside this computer can connect. */
export function onlyHere(output) {
  const names = output.split('\n').filter((line) => line.startsWith('n'));
  return names.length > 0 && names.every((line) => /^n(127\.|\[::1\]|localhost:)/.test(line));
}

/** A listener started by `npm run tv:serve`, `tv:deploy` (same preview server) or this script. */
export function isTVHost(commandLine) {
  return /scripts\/tv\.mjs\s+(serve|deploy)|proxy\/server\.ts/.test(commandLine);
}

/** The process role a listener plays: the preview server (serve or deploy) or the WebSocket proxy. */
function roleOf(commandLine) {
  if (/scripts\/tv\.mjs\s+(serve|deploy)/.test(commandLine)) return 'preview';
  if (/proxy\/server\.ts/.test(commandLine)) return 'proxy';
  return null;
}

/**
 * What holds the host ports. `owners` has one list of listeners per port, in
 * the order HTTP, WS. The host counts as running only when the HTTP port is
 * held by the preview server (serve or deploy) and the WS port by the proxy,
 * all from this checkout (`root`); a lone proxy or preview, swapped roles, or
 * a host serving another checkout is a leftover to close. Messages name a
 * process by its lsof name and PID only, never its arguments.
 */
export function hostState(ports, owners, root) {
  const expected = ['preview', 'proxy'];
  const label = (o) => `"${o.name || 'unknown process'}" (process ${o.pid})`;
  for (const [i, list] of owners.entries()) {
    const other = list.find((o) => roleOf(o.commandLine) !== expected[i]);
    if (other) return { state: 'conflict', message: `Port ${ports[i]} is in use by ${label(other)}. Close it, then run this again.` };
    const elsewhere = list.find((o) => o.cwd !== root);
    if (elsewhere) return { state: 'conflict', message: `A TV host from another checkout (${elsewhere.cwd || 'unknown folder'}) holds port ${ports[i]}: ${label(elsewhere)}. Stop it, then run this again.` };
  }
  const held = owners.map((list) => list.length > 0);
  if (held.every(Boolean)) return { state: 'running' };
  if (!held.some(Boolean)) return { state: 'free' };
  const i = held.indexOf(true);
  return { state: 'conflict', message: `Only part of the TV host is running: ${label(owners[i][0])} holds port ${ports[i]}, but nothing serves port ${ports[held.indexOf(false)]}. Stop it, then run this again.` };
}

/**
 * macOS firewall outputs (`--getglobalstate`, `--getblockall`, `--getappblocked`) to a warning, or null.
 * With `toggling`, tv:play allows Node itself while serving, so only block-all mode is worth a warning.
 */
export function firewallWarning(globalState, blockAll, app, toggling = false) {
  if (!globalState.includes('enabled')) return null;
  if (blockAll.includes('enabled')) return 'The macOS firewall blocks all incoming connections, so the TV cannot connect. Turn off "Block all incoming connections" (System Settings → Network → Firewall → Options) while you play at home.';
  if (!toggling && !app.includes('permitted')) return 'The macOS firewall may block the TV. See "macOS firewall" in docs/tv/QUICK_START.md.';
  return null;
}

const say = (mark, text) => console.log(`${mark} ${text}`);
const quiet = (cmd, args, cwd) => execFileSync(cmd, args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
const loud = (cmd, args, cwd) => execFileSync(cmd, args, { cwd, stdio: 'inherit' });
const fail = (text) => { say('✗', text); process.exit(1); };

/** Launch options passed through to `tv.mjs launch`. */
export const LAUNCH_FLAGS = ['--playtest', '--metrics', '--reset-pad', '--diagnostics', '--logs'];

/** The flags to open the TV app with, or null when `--no-launch` asks not to. */
export function launchPlan(argv) {
  if (argv.includes('--no-launch') || argv.includes('--browser')) return null;
  // tv:play serves the game from this computer, so it opens that even when a live server is set.
  return ['--local', ...argv.filter((arg) => LAUNCH_FLAGS.includes(arg))];
}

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
      let cwd = '';
      try { commandLine = quiet('ps', ['-o', 'command=', '-p', String(entry.pid)]); } catch { /* exited */ }
      try { cwd = quiet('lsof', ['-a', '-p', String(entry.pid), '-d', 'cwd', '-Fn']).split('\n').find((l) => l.startsWith('n'))?.slice(1) ?? ''; } catch { /* exited */ }
      return { ...entry, commandLine, cwd };
    });
  } catch { return []; } // lsof exits 1 when nothing listens.
}

/** Only whether a port is held; `listeners` also asks who holds it. */
function portHeld(port) {
  try { return heldHere(quiet('lsof', ['-nP', `-iTCP:${port}`, '-sTCP:LISTEN', '-Fn'])); } catch { return false; }
}

function servedHere(port) {
  try { return onlyHere(quiet('lsof', ['-nP', `-iTCP:${port}`, '-sTCP:LISTEN', '-Fn'])); } catch { return false; }
}

async function main() {
  process.chdir(path.resolve(import.meta.dirname, '..'));
  if (!existsSync('.env.tv.local')) fail('Missing .env.tv.local. Copy .env.tv.example and fill it in (docs/tv/TOMORROW.md).');
  process.loadEnvFile('.env.tv.local');
  const env = process.env;
  // In the browser nothing outside this computer is needed, so nothing listens for others.
  const browser = process.argv.includes('--browser');
  if (browser) Object.assign(env, { HOST_IP: '127.0.0.1', WS_HOST: '127.0.0.1' });
  for (const key of ['HOST_IP', 'OT_HOST']) if (!env[key]) fail(`Set ${key} in .env.tv.local.`);
  const ports = [env.TV_PORT || '8180', env.WS_PORT || '8090'];
  const otPorts = [...new Set([env.OT_LOGIN_PORT || '7171', env.OT_GAME_PORT || '7172'])];
  const update = !process.argv.includes('--no-update');

  // 1. Host ports first: fail fast if another program, or half a host, holds them.
  const root = process.cwd();
  const checkHost = () => {
    const host = hostState(ports, ports.map(listeners), root);
    if (host.state === 'conflict') fail(host.message);
    // The other way round is fine: a host for the TV serves this computer's browser as well.
    if (host.state === 'running' && !browser && servedHere(ports[0])) fail('`npm run play` is running, and only this computer can open that. Stop it with Ctrl-C in its terminal, then run this again.');
    return host.state === 'running';
  };
  let other = null, ssh = null;
  try { other = secondServer(env); ssh = sshHost(env); } catch (error) { fail(error.message); }
  // A host that started before OT2_HOST was set has no proxy for it.
  if (checkHost() && other && !listeners(other.proxyPort).length) {
    fail(`The TV host is running without ${other.name}. Stop it with Ctrl-C in its terminal, then run this again.`);
  }

  // 2. Latest code.
  if (update) {
    const skip = updatePlan(quiet('git', ['rev-parse', '--abbrev-ref', 'HEAD']), quiet('git', ['status', '--porcelain']));
    if (skip) say('•', `Not updating (${skip}); building the current checkout.`);
    else {
      const before = quiet('git', ['rev-parse', 'HEAD']);
      try { loud('git', ['pull', '--ff-only', 'origin', 'main']); say('✓', 'Up to date with main.'); }
      catch { say('!', 'Could not pull main (network or diverged history); building the current checkout.'); }
      // A pull that changed this runner restarts it, so the new version does the rest.
      const self = path.relative(process.cwd(), import.meta.filename);
      if (quiet('git', ['diff', '--name-only', before, 'HEAD', '--', self, 'scripts/second-server.mjs', 'scripts/tv-tunnel.mjs'])) {
        say('↻', 'tv:play itself was updated; restarting it.');
        const next = spawn(process.execPath, [self, '--no-update', ...process.argv.slice(2).filter((a) => a !== '--no-update')], { stdio: 'inherit' });
        for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => next.kill(signal));
        next.on('exit', (code) => process.exit(code ?? 0));
        return;
      }
    }
  }

  // One idempotent cleanup for every way out: Ctrl-C or another signal (even
  // during the firewall setup), a failed spawn, or the host exiting. It never
  // re-blocks Node while another TV host from this checkout is serving.
  let reblock = () => {};
  let server = null;
  let cleaned = false;
  let tunnel = null;
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    tunnel?.close();
    if (hostState(ports, ports.map(listeners), root).state === 'running') {
      if (toggle) say('•', 'Another TV host is still serving; leaving the firewall allowance in place.');
      return;
    }
    reblock();
  };
  const toggle = !browser && process.platform === 'darwin' && env.TV_FIREWALL_TOGGLE === '1';
  const stop = (code) => { cleanup(); process.exit(code); };
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => (server ? server.kill(signal) : stop(130)));
  process.on('exit', () => tunnel?.close()); // Also after fail().

  // 3. The SSH tunnel, before the build: a key may ask for Touch ID, and you are still here.
  let opened = false;
  if (ssh) {
    tunnel = createTunnel({ host: ssh, ports: tunnelPorts(env, { host: env.OT_HOST, ports: otPorts }, other), listening: portHeld, say });
    const missing = tunnel.missing();
    if (!missing.length) say('✓', 'The ports of the game servers are open already; no new SSH tunnel is needed.');
    else {
      say('▶', `Opening the SSH tunnel for port ${missing.join(', ')}. Your key may ask for Touch ID.`);
      opened = await tunnel.open(missing);
      if (opened) say('✓', 'The SSH tunnel is open.');
      else say('!', 'The SSH tunnel did not open. The lines above say why; TV_SSH_HOST in .env.tv.local names the machine.');
    }
  }

  // 4. Dependencies and build.
  const installed = existsSync('node_modules/.package-lock.json') ? statSync('node_modules/.package-lock.json').mtimeMs : undefined;
  // npm ci would empty the folder a link points to, which belongs to another checkout.
  const linked = lstatSync('node_modules', { throwIfNoEntry: false })?.isSymbolicLink();
  if (linked) say('•', 'node_modules is a link to another folder; using it as it is.');
  else if (needsInstall(statSync('package-lock.json').mtimeMs, installed)) loud('npm', ['ci']);
  else say('✓', 'Dependencies are current.');
  loud('npm', ['run', 'tv:build']);

  // The build takes a while: the tunnel may be gone again, or its first try failed.
  if (tunnel?.missing().length) {
    say('▶', 'Opening the SSH tunnel once more. Your key may ask for Touch ID.');
    if (await tunnel.open()) { opened = true; say('✓', 'The SSH tunnel is open.'); }
  }

  // 5. The game servers. One of them may be off: the other can still be played.
  let otherUp = false;
  if (other) {
    otherUp = (await Promise.all([other.loginPort, other.gamePort].map((p) => answers(other.host, p)))).every(Boolean);
    if (otherUp) say('✓', `${other.name} is answering on ${other.host}:${other.loginPort}/${other.gamePort}.`);
    else say('!', `${other.name} is not answering on ${other.host}:${other.loginPort}/${other.gamePort}. ${ssh ? 'It may be off.' : 'Is its SSH tunnel open?'} The first server works without it.`);
  }
  const missingFirst = (text) => {
    if (!otherUp) fail(text);
    say(browser ? '•' : '!', browser ? `${text} The game opens on ${other.name}.` : `${text} You can play on ${other.name}: choose it under "Server" on the login screen.`);
  };
  const otUp = async () => (await Promise.all(otPorts.map((p) => answers(env.OT_HOST, p)))).every(Boolean);
  const startOt = async () => {
    try { quiet('docker', ['info']); } catch { return 'Docker is not running. Start Docker Desktop, then run this again.'; }
    try { loud('docker', ['compose', 'up', '-d'], env.OT_COMPOSE_DIR); } catch { return 'Docker could not start the game server.'; }
    let up = false;
    for (let i = 0; i < 60 && !(up = await otUp()); i++) await new Promise((r) => setTimeout(r, 1000));
    return up ? null : 'The game server did not start listening within a minute. Check `docker compose logs` in OT_COMPOSE_DIR.';
  };
  if (await otUp()) say('✓', `Game server is answering on ${env.OT_HOST}:${otPorts.join('/')}.`);
  else if (!env.OT_COMPOSE_DIR || browser && otherUp) missingFirst(`Game server is not answering on ${env.OT_HOST}:${otPorts.join('/')}.${ssh ? ' It may be off.' : ' Start it, or set OT_COMPOSE_DIR in .env.tv.local.'}`);
  else {
    const why = await startOt();
    if (why) missingFirst(why); else say('✓', 'Game server started.');
  }

  // 6. macOS firewall. With TV_FIREWALL_TOGGLE=1, Node is allowed only while this host runs.
  const fw = '/usr/libexec/ApplicationFirewall/socketfilterfw';
  let firewallOn = false;
  if (process.platform === 'darwin' && !browser) {
    try {
      const globalState = quiet(fw, ['--getglobalstate']);
      firewallOn = globalState.includes('enabled');
      const warning = firewallWarning(globalState, quiet(fw, ['--getblockall']), quiet(fw, ['--getappblocked', process.execPath]), toggle);
      if (warning) say('!', warning);
    } catch { /* firewall tool unavailable */ }
  }

  // Open the game on the TV once the host answers. Closing first makes the TV
  // load the fresh build and launch options. A TV that is off only warns.
  const flags = launchPlan(process.argv.slice(2));
  const openApp = async () => {
    if (!flags && !browser) return;
    let up = false;
    for (let i = 0; i < 30 && !(up = await reachable(env.HOST_IP, ports[0])); i++) await new Promise((r) => setTimeout(r, 1000));
    if (browser) {
      const address = `http://localhost:${ports[0]}`;
      if (!up) { say('!', 'The page did not start. The lines above say why.'); return; }
      say('🎮', `The game is at ${address}`);
      if (!process.argv.includes('--no-launch')) spawn(process.platform === 'darwin' ? 'open' : 'xdg-open', [address], { stdio: 'ignore' }).on('error', () => {});
      return;
    }
    if (!up) { say('!', 'The TV host did not answer, so the game was not opened on the TV.'); return; }
    const run = (cmd, args) => new Promise((done) => {
      let out = '';
      const child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'ignore'], env });
      child.stdout.on('data', (chunk) => { out += chunk; });
      child.on('error', () => done({ ok: false, out }));
      child.on('exit', (code) => done({ ok: code === 0, out }));
    });
    // A launch that reaches a still-open app only relaunches the old page, so
    // confirm it closed. Closing an app that is not running is fine.
    await run(process.execPath, ['scripts/tv.mjs', 'close']);
    const running = await run('ares-launch', ['-d', env.TV_DEVICE || 'sofa', '--running']);
    if (running.ok && running.out.includes('org.otclient.tv')) {
      say('!', 'Could not close the game on the TV, so it would keep its old build and options. Close it with the remote, then run this again.');
      return;
    }
    if ((await run(process.execPath, ['scripts/tv.mjs', 'launch', ...flags])).ok) say('📺', `Opened the game on the TV${flags.length > 1 ? ' with ' + flags.slice(1).join(' ') : ''}.`);
    else say('!', 'Could not open the game on the TV. Check that it is on and Developer Mode is active, then run this again.');
  };

  // 7. Serve until Ctrl-C. Check again: the host may have started or stopped meanwhile.
  if (checkHost()) {
    say('✓', 'The TV host is already running and now serves this build.');
    await openApp();
    if (!opened) { tunnel?.close(); return; }
    say('▶', 'Keeping the SSH tunnel open for it. Press Ctrl-C to close the tunnel.');
    setInterval(() => {}, 60_000); // The tunnel's own timers do not keep this process alive.
    await tunnel.keep();
    return;
  }

  if (toggle && firewallOn) {
    say('🔓', 'Allowing Node through the macOS firewall while the host runs. sudo may ask for your Mac password.');
    reblock = () => {
      say('🔒', 'Blocking Node in the macOS firewall again. sudo may ask for your Mac password.');
      try { loud('sudo', [fw, '--blockapp', process.execPath]); }
      catch { say('!', `Node is still allowed. Block it with: sudo ${fw} --blockapp ${process.execPath}`); }
    };
    // --add already allows Node, so a failure after it must roll back before stopping.
    try {
      loud('sudo', [fw, '--add', process.execPath]);
      loud('sudo', [fw, '--unblockapp', process.execPath]);
    } catch {
      say('✗', 'Could not change the macOS firewall. Nothing was started.');
      stop(1);
    }
  }
  say('▶', 'Starting the TV host. Press Ctrl-C to stop.');
  server = spawn(process.execPath, ['scripts/tv.mjs', 'serve'], { stdio: 'inherit', env });
  server.on('error', (error) => { say('✗', `Could not start the TV host: ${error.message}`); stop(1); });
  server.on('exit', (code) => stop(code ?? 0));
  void tunnel?.keep();
  void openApp();
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await main();
