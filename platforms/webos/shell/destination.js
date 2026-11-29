// Builds the game URL from launch params, the packaged defaults (config.js)
// and the last stored launch. Plain ES5: the TV runs Chromium 79.
// http origin (host computer): proxy ws://<host>:<proxyPort, 8090>.
// https origin (hosted server): proxy wss://<host>/ws behind the reverse
// proxy, unless that launch source names a proxyPort or proxyPath.
function tvDestination(params, defaults, stored) {
  params = params || {}; defaults = defaults || {}; stored = stored || {};
  var source = params.origin ? params : defaults.origin ? defaults : stored;
  var url = new URL(source.origin);
  var secure = url.protocol === 'https:';
  if (!secure && url.protocol !== 'http:' || url.username || url.password) throw Error('origin');
  var destination = new URL(String(params.diagnostics) === 'true' ? '/diagnostics.html' : '/jamera.html', url.origin);
  destination.searchParams.set('tv', '1');
  var port = '', path = '', proxy;
  if (secure) {
    port = source.proxyPort ? String(source.proxyPort) : '';
    path = port ? '' : String(source.proxyPath || '/ws');
    if (!port && !/^(\/[\w\-.]+)+\/?$/.test(path)) throw Error('proxyPath');
    proxy = 'wss://' + (port ? url.hostname + ':' + port : url.host + path.replace(/\/$/, ''));
  } else {
    port = String(source.proxyPort || stored.proxyPort || '8090');
    proxy = 'ws://' + url.hostname + ':' + port;
  }
  destination.searchParams.set('proxy', proxy);
  if (String(params.resetPad) === 'true') destination.searchParams.set('reset-pad', '1');
  if (String(params.logs) === 'true') destination.searchParams.set('tvlogs', '1');
  if (String(params.metrics) === 'true') destination.searchParams.set('metrics', '1');
  if (String(params.playtest) === 'true') destination.searchParams.set('playtest', '1');
  return { url: destination, store: { origin: url.origin, proxyPort: port, proxyPath: secure && !port ? path : '' } };
}
