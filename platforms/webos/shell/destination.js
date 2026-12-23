// Builds the game URL from launch params, the packaged defaults (config.js)
// and the last stored launch. Plain ES5: the TV runs Chromium 79.
// http origin (host computer): proxy ws://<host>:<proxyPort, 8090>.
// https origin (hosted server): proxy wss://<host>/ws behind the reverse
// proxy, unless that launch source names a proxyPort or proxyPath.
// A packaged enterKey opens the password-protected live site through
// /enter/<key>, which sets a cookie and redirects to /jamera.html with the
// same query. It is used for the packaged https origin only and never stored.
function tvDestination(params, defaults, stored) {
  params = params || {}; defaults = defaults || {}; stored = stored || {};
  var source = params.origin ? params : defaults.origin ? defaults : stored;
  var url = new URL(source.origin);
  var secure = url.protocol === 'https:';
  if (!secure && url.protocol !== 'http:' || url.username || url.password) throw Error('origin');
  var enter = secure && defaults.enterKey && url.origin === new URL(defaults.origin).origin;
  var destination = new URL(String(params.diagnostics) === 'true' ? '/diagnostics.html'
    : enter ? '/enter/' + encodeURIComponent(defaults.enterKey) : '/jamera.html', url.origin);
  destination.searchParams.set('tv', '1');
  var port = '', path = '', proxy;
  if (secure) {
    port = source.proxyPort ? String(source.proxyPort) : '';
    path = port ? '' : String(source.proxyPath || '/ws');
    if (!port && !/^(\/[\w\-.]+)+\/?$/.test(path)) throw Error('proxyPath');
    proxy = 'wss://' + (port ? url.hostname + ':' + port : url.host + path.replace(/\/$/, ''));
  } else {
    // The stored port belongs to the stored server, not to another one the player chose.
    port = String(source.proxyPort || stored.origin === url.origin && stored.proxyPort || '8090');
    proxy = 'ws://' + url.hostname + ':' + port;
  }
  destination.searchParams.set('proxy', proxy);
  if (String(params.resetPad) === 'true') destination.searchParams.set('reset-pad', '1');
  if (String(params.logs) === 'true') destination.searchParams.set('tvlogs', '1');
  if (String(params.metrics) === 'true') destination.searchParams.set('metrics', '1');
  if (String(params.playtest) === 'true') destination.searchParams.set('playtest', '1');
  return { url: destination, protectedSite: !!enter, store: { origin: url.origin, proxyPort: port, proxyPath: secure && !port ? path : '' } };
}

// The server to preselect when the package names two, or null when there is
// nothing to choose: one server, or a launch that already names its origin.
function tvPreselect(params, defaults, remembered) {
  if (params && params.origin || !defaults || !defaults.origin || !defaults.local) return null;
  return remembered === 'local' ? 'local' : 'live';
}

// Launch params for a chosen server. Live is the packaged default origin.
function tvChoose(server, params, defaults) {
  var chosen = {};
  Object.keys(params || {}).forEach(function (key) { chosen[key] = params[key]; });
  if (server === 'local') {
    chosen.origin = defaults.local.origin;
    chosen.proxyPort = defaults.local.proxyPort;
  }
  return chosen;
}

// What a controller does in the two-server menu: 'live', 'local', 'open' or ''.
// Compares two samples of one pad ({ buttons: [boolean], axes: [number] }), so
// a held button or a stick at rest does nothing. Buttons 12-15 are the D-pad
// on a standard pad; Chromium 79 reports it as hat axis 9 on other pads.
function tvMenuInput(before, now) {
  function pressed(i) { return !!now.buttons[i] && !before.buttons[i]; }
  function pushed(axis, sign) { return now.axes[axis] * sign > 0.5 && !(before.axes[axis] * sign > 0.5); }
  // Eight hat positions from -1 (up) clockwise to 1; neutral is outside, and 0 until the first report.
  function hat(pad) {
    var value = pad.axes[9];
    return value === undefined || value === 0 || value < -1.05 || value > 1.05 ? -1 : Math.round((value + 1) * 3.5);
  }
  var turn = hat(now) !== hat(before) ? hat(now) : -1;
  if (pressed(12) || pressed(14) || pushed(0, -1) || pushed(1, -1) || turn === 0 || turn === 6) return 'live';
  if (pressed(13) || pressed(15) || pushed(0, 1) || pushed(1, 1) || turn === 2 || turn === 4) return 'local';
  for (var i = 0; i < now.buttons.length; i++) if ((i < 12 || i > 15) && pressed(i)) return 'open';
  return '';
}
