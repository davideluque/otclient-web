(function () {
  var COUNTDOWN_SECONDS = 2;
  var destination, protectedSite = false, sequence = 0;
  var launchParams, menu = false, opened = false, countdown;
  var started = Date.now();
  var status = document.getElementById('message');
  var retry = document.getElementById('retry');
  var servers = document.getElementById('servers');
  function serverButton(name) { return servers.querySelector('[data-server=' + name + ']'); }
  function read(params) {
    try {
      var stored = {};
      try { ['origin', 'proxyPort', 'proxyPath'].forEach(function (key) { stored[key] = localStorage.getItem('otclient.tv.' + key) || ''; }); } catch (_) {}
      var result = tvDestination(params, window.tvDefaults, stored);
      destination = result.url;
      protectedSite = result.protectedSite;
      try {
        Object.keys(result.store).forEach(function (key) {
          if (result.store[key]) localStorage.setItem('otclient.tv.' + key, result.store[key]); else localStorage.removeItem('otclient.tv.' + key);
        });
      } catch (_) {}
    } catch (_) {
      // Never fall back to the server that was open before.
      destination = undefined;
      opened = false;
      status.textContent = params && params.origin || window.tvDefaults && window.tvDefaults.origin
        ? 'The settings for this server are not valid. Correct them and run npm run tv:package again.'
        : 'Launch once from your host with npm run tv:launch.';
    }
  }
  function connect() {
    if (!destination) return;
    var current = ++sequence;
    status.textContent = 'Connecting to ' + destination.host + '…';
    function failed() {
      if (current !== sequence) return;
      sequence++;
      opened = false;
      status.textContent = "Can't reach " + destination.host + (destination.protocol === 'https:'
        ? '. Is the server running and its certificate trusted by the TV?' : '. Is the server running?');
      if (!menu) retry.focus();
    }
    var timer = setTimeout(failed, 5000);
    function reached() { clearTimeout(timer); if (current === sequence) location.replace(destination.href); }
    function unreachable() { clearTimeout(timer); failed(); }
    var icon = destination.origin + '/icon-180.png?t=' + Date.now();
    if (protectedSite) {
      // Without the cookie the icon answers 401, which fails an image. Any answer means the server is up.
      fetch(icon, { mode: 'no-cors', credentials: 'omit' }).then(reached, unreachable);
      return;
    }
    var probe = new Image();
    probe.onload = reached;
    probe.onerror = unreachable;
    probe.src = icon;
  }
  function stopCountdown() { clearInterval(countdown); countdown = 0; }
  /** Open a server from the menu. Only the player's own choice is remembered. */
  function open(name, remember) {
    stopCountdown();
    if (remember) { try { localStorage.setItem('otclient.tv.server', name); } catch (_) {} }
    opened = true;
    read(tvChoose(name, launchParams, window.tvDefaults));
    connect();
  }
  function showMenu(name) {
    var left = COUNTDOWN_SECONDS;
    function tick() {
      if (left <= 0) { open(name, false); return; }
      status.textContent = 'Opening ' + serverButton(name).textContent + ' in ' + left + '…';
      left--;
    }
    sequence++;
    opened = false;
    stopCountdown();
    serverButton(name).focus();
    countdown = setInterval(tick, 1000);
    tick();
  }
  /** The player is choosing: stop the countdown or a connection attempt and wait. */
  function pause() {
    if (!countdown && !opened) return;
    stopCountdown();
    sequence++;
    opened = false;
    status.textContent = 'Choose a server.';
  }
  function launch(params) {
    var remembered = '';
    try { remembered = localStorage.getItem('otclient.tv.server') || ''; } catch (_) {}
    var preselected = tvPreselect(params, window.tvDefaults, remembered);
    launchParams = params;
    menu = preselected !== null;
    servers.hidden = !menu;
    retry.hidden = menu;
    if (menu) { showMenu(preselected); return; }
    stopCountdown();
    read(params);
    connect();
  }
  document.addEventListener('visibilitychange', function () {
    if (document.hidden) { sequence++; stopCountdown(); }
    else if (menu && !opened) launch(launchParams);
    else connect();
  });
  document.addEventListener('webOSLaunch', function (e) { launch(e.detail); });
  document.addEventListener('webOSRelaunch', function (e) { launch(e.detail); });
  retry.onclick = connect;
  ['live', 'local'].forEach(function (name) {
    serverButton(name).onclick = function () { open(name, true); };
  });
  document.addEventListener('keydown', function (e) {
    if (e.keyCode === 461) {
      e.preventDefault();
      if (menu) pause(); else retry.focus();
    } else if (menu && e.keyCode >= 37 && e.keyCode <= 40) {
      e.preventDefault();
      pause();
      serverButton(e.keyCode < 39 ? 'live' : 'local').focus();
    }
  });
  var samples = {}, previous = false;
  function pollMenu(pads) {
    var next = {};
    Array.prototype.forEach.call(pads, function (pad) {
      if (!pad) return;
      var now = { buttons: pad.buttons.map(function (b) { return b.pressed; }), axes: Array.prototype.slice.call(pad.axes) };
      next[pad.index] = now;
      var before = samples[pad.index];
      // A pad appears with its first press. Right after the start, that is the press that opened the app.
      if (!before) before = Date.now() - started < 500 ? now : { buttons: [], axes: [] };
      var input = tvMenuInput(before, now);
      if (input === 'open') {
        var focused = document.activeElement.getAttribute('data-server');
        if (!opened) open(focused || 'live', true);
      } else if (input) {
        pause();
        serverButton(input).focus();
      }
    });
    samples = next;
  }
  function poll() {
    try {
      var pads = navigator.getGamepads ? navigator.getGamepads() : [];
      var down = Array.prototype.some.call(pads, function (p) {
        return p && p.buttons.some(function (b) { return b.pressed; });
      });
      if (menu) pollMenu(pads);
      else if (down && !previous) connect();
      previous = down;
    } catch (_) {}
    requestAnimationFrame(poll);
  }
  poll();
  var system = window.webOSSystem || window.PalmSystem;
  var params;
  try { params = JSON.parse(system.launchParams); } catch (_) {}
  launch(params);
})();
