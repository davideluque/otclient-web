// The SSH tunnel of `npm run tv:play` (TV_SSH_HOST in .env.tv.local): one ssh
// process that brings the ports of the game servers to this computer.
import { spawn } from 'node:child_process';
import { connect } from 'node:net';

const local = (host) => host === '127.0.0.1' || host === 'localhost';

/** Written by ssh itself (LocalCommand) once it is logged in and every port is open. */
const OPEN = 'tv-tunnel-open';
/** Pauses before another try. A key with Touch ID asks each time, so not too often. */
const PAUSES = [2, 5, 15, 30, 60];
const LOOK_MS = 5000;

/**
 * The ports to bring here: those of each server that .env.tv.local places on
 * this computer. A server that docker starts here (OT_COMPOSE_DIR) is no
 * matter of the tunnel.
 */
export function tunnelPorts(env, first, second) {
  const ports = [];
  if (local(first.host) && !env.OT_COMPOSE_DIR) ports.push(...first.ports);
  if (second && local(second.host)) ports.push(second.loginPort, second.gamePort);
  return [...new Set(ports.map(String))];
}

/** A name of ~/.ssh/config or user@machine. Never something that ssh would read as an option. */
export function sshHost(env) {
  const host = env.TV_SSH_HOST;
  if (!host) return null;
  if (host.startsWith('-') || /\s/.test(host)) throw Error('TV_SSH_HOST in .env.tv.local must be one name: a host of ~/.ssh/config, or user@machine.');
  return host;
}

/**
 * -N: no commands on the other machine. The ports open on this computer only
 * (127.0.0.1), so nobody else in the network can use them. All or nothing: a
 * tunnel with one port missing would look fine and not work.
 */
export function sshArgs(host, ports) {
  const option = (text) => ['-o', text];
  return ['-N', '-T', '-a', ...option('ExitOnForwardFailure=yes'), ...option('ControlMaster=no'), ...option('ControlPath=none'),
    ...option('ConnectTimeout=15'), ...option('ServerAliveInterval=15'), ...option('ServerAliveCountMax=4'),
    ...option('PermitLocalCommand=yes'), ...option('LocalCommand=echo ' + OPEN),
    ...ports.flatMap((port) => ['-L', `127.0.0.1:${port}:127.0.0.1:${port}`]), host];
}

/**
 * Whether a game server is really there. Through a tunnel every port accepts,
 * and ssh hangs up a moment later when nothing listens at the other end.
 */
export function answers(host, port, quietMs = 1200) {
  return new Promise((done) => {
    const socket = connect({ host, port: Number(port) });
    let quiet;
    const finish = (ok) => { clearTimeout(quiet); socket.destroy(); done(ok); };
    quiet = setTimeout(() => finish(false), 3000);
    socket.once('connect', () => { clearTimeout(quiet); quiet = setTimeout(() => finish(true), quietMs); });
    socket.once('data', () => finish(true));
    for (const end of ['end', 'close', 'error']) socket.once(end, () => finish(false));
  });
}

/** From `lsof -Fn` of one port: whether 127.0.0.1 is taken. A program that listens on another address only leaves it free. */
export const heldHere = (output) => output.split('\n').some((line) => /^n(127\.0\.0\.1|\*):/.test(line));

/**
 * `listening(port)` tells whether a program on this computer holds a port. It
 * looks at the system, not at the port, so the game servers are left alone.
 */
export function createTunnel({ host, ports, listening, say, start = spawn, wait = (ms) => new Promise((r) => { setTimeout(r, ms).unref?.(); }) }) {
  const running = new Set(); // More than one when a tunnel somebody else opened broke later.
  let closed = false;
  const missing = () => ports.filter((port) => !listening(port));

  /** Opens what is missing. False when ssh ended before it was open; its own words are on the screen then. */
  function open(wanted = missing()) {
    if (!wanted.length || closed) return Promise.resolve(true);
    return new Promise((done) => {
      const ssh = start('ssh', sshArgs(host, wanted), { stdio: ['ignore', 'pipe', 'inherit'] });
      running.add(ssh);
      let out = '';
      ssh.stdout.on('data', (chunk) => { out += chunk; if (out.includes(OPEN)) done(true); });
      const gone = () => { running.delete(ssh); done(false); };
      ssh.once('error', gone);
      ssh.once('exit', gone);
    });
  }

  return {
    missing, open,
    /** Until close(): a tunnel that breaks is opened again, also one that somebody else had opened. */
    async keep() {
      let tries = 0;
      while (!closed) {
        await wait(LOOK_MS);
        if (closed) return;
        const wanted = missing();
        if (!wanted.length) { tries = 0; continue; }
        say('↻', 'The SSH tunnel is gone; opening it again. Your key may ask for Touch ID on this computer.');
        if (await open(wanted)) { tries = 0; say('✓', 'The SSH tunnel is open again.'); continue; }
        if (closed) return;
        const pause = PAUSES[Math.min(tries++, PAUSES.length - 1)];
        say('!', `The SSH tunnel did not open. Trying again in ${pause} seconds.`);
        await wait(pause * 1000);
      }
    },
    /** Ends only the ssh this run started. */
    close() { closed = true; for (const ssh of running) ssh.kill(); running.clear(); },
  };
}
