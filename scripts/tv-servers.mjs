// The two servers the TV app can open, from .env.tv.local. Pure, so vitest can check them.
import { isIP } from 'node:net';

/** The computer serving the game on the LAN (HOST_IP, TV_PORT, WS_PORT). */
export function localServer(env) {
  if (!isIP(env.HOST_IP || '')) throw Error('Set HOST_IP in .env.tv.local to the address reachable from the TV.');
  const host = isIP(env.HOST_IP) === 6 ? '[' + env.HOST_IP + ']' : env.HOST_IP;
  return { origin: new URL('http://' + host + ':' + (env.TV_PORT || '8180')).origin, proxyPort: env.WS_PORT || '8090' };
}

/** The addresses the game may be opened at: from the TV, and in this computer's own browser. */
export function pageOrigins(env) {
  const port = env.TV_PORT || '8180';
  // As a browser names them: without :80.
  return [localServer(env).origin, ...['localhost', '127.0.0.1'].map(host => new URL(`http://${host}:${port}`).origin)].filter((origin, i, all) => all.indexOf(origin) === i);
}

/** The hosted server (TV_ORIGIN=https://game.example), or null when none is set. */
export function liveServer(env) {
  if (!env.TV_ORIGIN) return null;
  const url = new URL(env.TV_ORIGIN);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw Error('TV_ORIGIN must be an http(s) origin.');
  const settings = { origin: url.origin };
  if (env.TV_PROXY_PORT) settings.proxyPort = env.TV_PROXY_PORT;
  if (env.TV_PROXY_PATH) settings.proxyPath = env.TV_PROXY_PATH;
  return settings;
}

/**
 * What the installed app remembers, or null for an address-free package that
 * learns its host from the first tv:launch. The enter key is a secret, so
 * errors never repeat its value.
 */
export function packagedServers(env) {
  const live = liveServer(env);
  if (!live) {
    if (env.TV_ENTER_KEY) throw Error('TV_ENTER_KEY needs TV_ORIGIN.');
    return null;
  }
  const settings = { ...live };
  if (env.TV_ENTER_KEY) {
    if (!live.origin.startsWith('https:')) throw Error('TV_ENTER_KEY needs an https TV_ORIGIN.');
    if (!/^[A-Za-z0-9_-]{16,128}$/.test(env.TV_ENTER_KEY)) throw Error('TV_ENTER_KEY must be 16 to 128 letters, digits, "-" or "_".');
    settings.enterKey = env.TV_ENTER_KEY;
  }
  if (env.HOST_IP) settings.local = localServer(env);
  return settings;
}

/** The server `tv:launch` opens: --live, --local, or the live one when set. Never carries the enter key. */
export function launchServer(env, argv = []) {
  const wantsLocal = argv.includes('--local');
  const wantsLive = argv.includes('--live');
  if (wantsLocal && wantsLive) throw Error('Choose --live or --local, not both.');
  if (wantsLocal) return localServer(env);
  const live = liveServer(env);
  if (wantsLive && !live) throw Error('Set TV_ORIGIN in .env.tv.local to launch the live server.');
  return live || localServer(env);
}
