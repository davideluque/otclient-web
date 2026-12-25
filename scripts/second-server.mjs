// The second game server of .env.tv.local (OT2_*), or null. Pure, so vitest can check it.
const port = (value, name) => {
  const number = Number(value);
  if (!Number.isInteger(number) || number < 1 || number > 65535) throw Error(`${name} in .env.tv.local must be a port number.`);
  return String(number);
};

/** Only OT2_HOST is needed for Canary; everything else has its value. */
export function secondServer(env) {
  if (!env.OT2_HOST) return null;
  const name = env.OT2_NAME || 'Canary', profile = env.OT2_PROFILE || '860-canary';
  if (name.includes('|')) throw Error('OT2_NAME in .env.tv.local cannot contain "|".');
  const settings = {
    name, profile, host: env.OT2_HOST,
    loginPort: port(env.OT2_LOGIN_PORT || '7571', 'OT2_LOGIN_PORT'),
    gamePort: port(env.OT2_GAME_PORT || '7575', 'OT2_GAME_PORT'),
    proxyPort: port(env.WS2_PORT || '8095', 'WS2_PORT'),
    first: env.OT2_FIRST !== '0',
  };
  if (settings.proxyPort === (env.WS_PORT || '8090')) throw Error('WS2_PORT in .env.tv.local must differ from WS_PORT.');
  return settings;
}

/** What the page learns about it: src/lib/secondServer.ts reads this. Never the game server's address. */
export const secondServerForPage = (env) => {
  const server = secondServer(env);
  return server ? [server.name, server.profile, server.proxyPort, ...server.first ? ['first'] : []].join('|') : '';
};

/** The environment of its proxy. */
export function secondProxyEnv(env, server) {
  return { ...env, OT_HOST: server.host, OT_LOGIN_PORT: server.loginPort, OT_GAME_PORT: server.gamePort, WS_PORT: server.proxyPort };
}
