import { createReconnector, type ReconnectStatus } from '../net/common/reconnect';
import { backSoon } from '../ui/backSoon';
import { GameClient } from '../net/common/GameClient';
import type { GameClientState, GameClientEvents } from '../net/common/GameClient';
import type { CharacterInfo } from '../net/common/types';
import type { ProxyProbePort } from '../net/common/proxyProbe';
import { parseAccount, type ParsedAccount } from '../net/common/account';
import type { AccountKind } from '../net/common/types';
import { JAMERA_PROFILE_VERSION, resolveProtocolProfile } from '../net/createProtocol';
import { onPageBack, redrawOnReturn, redrawPicture } from '../pageBack';
import { GAME_NAME } from '../gameName';
import { isBigScreen } from '../screenLayout';
import { takesKeys } from '../typing';
import { checkNewVersion } from './newVersion';
import { defaultProxyUrl } from './proxyUrl';
// Vite `?raw` import: ships the file contents as a string at build time.
// Keeps the markup + styles out of the TS source so the file stays readable.
import templateHtml from './loginScreen.html?raw';
import { keepInView, onPadChange, padInput, showHints, watchFade, type Hint, type PadInputDetail, type PanelButtonName } from '../ui/gamePanel';
import type { PlayerOutfit } from '../net/common/types';
import { createLoginSettings } from './loginSettings';
import { loadSignup } from './signup';
import { createSignupForm } from './signupForm';
import { startLoginScene, type LoginScene } from './loginScene';
import { forgetLogin, forgetPlayed, loadLogin, loadPlayed, rememberPlayed, saveLogin, type PlayedCharacter } from './loginMemory';
import './loginScreen.css';

/**
 * The page before the game: log in and choose a character. A known login goes straight to the
 * characters. It drives the GameClient login flow and hands over the live client once the player
 * is in the world.
 */
export interface MountOptions {
  /** Only the web build checks for a newer page. */
  buildStamp?: string;
  /** The living town behind the login, where its private files are (loginSceneFile.ts). */
  sceneUrl?: string;
  /** Draws an outfit once the private game files are there. */
  paintOutfit?: (canvas: HTMLCanvasElement, look: PlayerOutfit, painted?: () => void) => void;
  /**
   * WebSocket proxy that bridges the browser to the OT server. When
   * omitted, `defaultProxyUrl()` picks the local bridge in dev and the
   * page's own origin (wss://) in production.
   */
  proxyUrl?: string;

  /** Show the server button: which server is selected, and how to change to the next one. */
  server?: { label: string; change: () => void };
  /** On a computer: how the game is shown. The text follows `refresh()`. */
  corner?: ReadonlyArray<{ label(): string; run(): void }>;
  /** The game's settings that the cog in the corner offers. */
  settings?: Parameters<typeof createLoginSettings>[0];
  /** Keeps the saved login of this server apart from the page's own server. */
  savedLoginFor?: string;

  /**
   * Tibia client version sent in the login packet. Canonical 7.6 servers
   * accept 760; jamera specifically demands 761.
   */
  clientVersion?: number;

  /**
   * Protocol profile key (see net/createProtocol.ts). Defaults to the Jamera
   * profile; main.ts takes it from clientVersion.ts (VITE_CLIENT_VERSION, or
   * `?version=` on dev servers).
   */
  profileVersion?: string;

  /** RSA public modulus for profiles that encrypt the login (8.x); defaults to the OTServ key. */
  rsaModulus?: bigint;

  /** Metrics mode: time the proxy hops on every game socket (net/common/proxyProbe.ts). */
  proxyProbe?: ProxyProbePort;

  /**
   * Invoked once the player has been admitted into the game world (state
   * transitions to `in_game`). Receives the live GameClient so follow-up
   * code can register packet handlers, send chat, etc.
   */
  onEnterGame?: (client: GameClient, character: CharacterInfo | null) => void;

  /**
   * Invoked when a login request starts (state `logging_in`). The player
   * has finished typing, and the handshake and character pick still
   * follow, so this is the moment to warm up anything game entry needs.
   */
  onLoginStart?: () => void;

  /**
   * Invoked when the session leaves the game world (in_game → anything
   * else, e.g. a kick or disconnect). Pair with onEnterGame to tear down
   * per-session UI — input, chat, HUD — instead of leaving it mounted
   * over the re-shown login screen. `reconnecting`: the login screen is
   * bringing the player back and says so itself.
   */
  onLeaveGame?: (reconnecting: boolean, explained: boolean) => void;
  /** The last game is over for good: left, given up or refused. It is not called while a lost connection is tried again. */
  onSessionOver?: () => void;
  /** Whether the session that just ended was interrupted, not left on purpose (logout, death). */
  allowReconnect?: () => boolean;

  /**
   * Awaited before entering the game world (character select). Use it to
   * gate game entry on prerequisites like the asset bundle: the first
   * map packet arrives instantly after game login and is unparseable
   * until the .dat-derived wire flags exist. `report` replaces the status
   * line while waiting. Rejection is shown as an
   * error and the character list re-enables.
   *
   * Everything the first picture needs belongs here too (#847): once the game
   * connection opens the character stands in the world, seen or not.
   * `abandoned` turns true when the player no longer waits for this entry.
   */
  waitForReady?: (report: (progress: string) => void, character: CharacterInfo, abandoned: () => boolean) => Promise<void>;

  /**
   * Dev convenience: submit these credentials immediately on mount and
   * auto-pick the first character from the list — reload lands straight
   * in the game. One-shot: a logout or kick returns to the normal form
   * (otherwise logout would be untestable). Callers gate this on dev
   * builds; never wire it up in production.
   */
  autoLogin?: { account: number; password: string };

  /** Where the service for new accounts answers, if there is one (signup.ts). */
  signupUrl?: string;

  /** Offer to remember the login. Only builds for a private page may save the password. */
  remember?: { password: boolean; device?: string };

  /** The connected controller's button names; null without one. */
  buttonName?: () => PanelButtonName | null;
}

export interface MountedScreen {
  /** The game has its first picture: the login's background gives way to it. */
  gameShown(): void;
  /** The player is here again, after the device slept. */
  wake(): void;
  /** The live GameClient — exposed so tests and follow-up wire-up can use it. */
  client: GameClient;
  /** Controller or remote Back: out of the reconnect screen or the character list. */
  back(): void;
  /** After a death: into the game again with this character, wherever the way back to the characters is by now. */
  playAgain(character: Pick<CharacterInfo, 'name'>): void;
  /** The level and outfit of the character in the game, for its row here next time. */
  characterSeen(seen: { level?: number; look?: PlayerOutfit }): void;
  /** The controller's button names, or what the corner's buttons say, changed. */
  refresh(): void;
  /** Tears down the screen DOM and disconnects the client. */
  unmount(): void;
}

export type LoginAccount = ParsedAccount;

/** Validate the account field for a numeric-account protocol (7.6 / Jamera). */
export function parseLoginAccount(raw: string, kind: AccountKind = 'number'): LoginAccount {
  return parseAccount(kind, raw);
}

export function mountLoginScreen(root: HTMLElement, opts: MountOptions = {}): MountedScreen {
  const proxyUrl = opts.proxyUrl ?? defaultProxyUrl();
  const profile = resolveProtocolProfile(opts.profileVersion ?? JAMERA_PROFILE_VERSION);
  const protocol = profile.createGameProtocol({
    ...(opts.clientVersion !== undefined && { clientVersion: opts.clientVersion }),
    ...(opts.rsaModulus !== undefined && { rsaModulus: opts.rsaModulus }),
  });

  const ui = createLoginScreenUi(profile.accountKind);
  root.appendChild(ui.container);
  const server = opts.server;
  if (server) {
    ui.server.textContent = 'Server: ' + server.label;
    ui.server.hidden = false;
    ui.server.addEventListener('click', server.change);
  }
  const corner = (opts.corner ?? []).map(({ label, run }) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'gp-button';
    button.addEventListener('click', run);
    ui.corner.append(button);
    return { button, label };
  });
  const drawCorner = (): void => { for (const { button, label } of corner) button.textContent = label(); };
  drawCorner();
  const settings = opts.settings ? createLoginSettings(opts.settings, ui.corner) : null;
  /** The quiet corner: the server and how the game is shown. Not while the page is busy with something. */
  const placeCorner = (): void => {
    ui.corner.hidden = !server && !corner.length && !settings || shown !== 'form' && shown !== 'signup' && shown !== 'characters' || !ui.reconnectPanel.hidden;
  };

  // Handlers close over `client`, but `client` takes `events` at
  // construction. Build events empty, hand it over, then populate — the
  // client stores the reference and reads `events.onX?.(…)` at call time.
  const events: GameClientEvents = {};
  const client = new GameClient(proxyUrl, events, protocol);
  if (opts.proxyProbe) client.setProxyProbe(opts.proxyProbe);

  // Names and worlds can be the same on two servers. The address alone, without what may follow it.
  const { host, pathname } = new URL(proxyUrl, location.href);
  const serverName = host + pathname;
  const backdrop = ui.container.querySelector<HTMLElement>('.login-backdrop')!;
  let scene: LoginScene | null = null;
  /** Counts the times the page was opened, so that a scene that loads too late is dropped. */
  let sceneFor = 0;
  let lateGame: ReturnType<typeof setTimeout> | undefined;
  function openScene(): void {
    clearTimeout(lateGame);
    if (scene) return;
    backdrop.querySelector('canvas')?.remove();
    backdrop.classList.remove('gone');
    ui.container.prepend(backdrop);
    const mine = ++sceneFor;
    if (opts.sceneUrl) void startLoginScene(backdrop, opts.sceneUrl, () => mine === sceneFor).then((started) => {
      if (mine !== sceneFor) { started?.stop(); return; }
      scene = started;
      scene?.stand(standing);
    });
  }
  /** Nothing of it runs during the game; its last picture hides the empty page until the game has one. */
  function leaveScene(): void {
    sceneFor++;
    scene?.stop();
    scene = null;
    document.body.appendChild(backdrop);
    lateGame = setTimeout(gameShown, GAME_LATE_MS);
  }
  function gameShown(): void {
    if (backdrop.parentElement !== document.body || backdrop.classList.contains('gone')) return;
    clearTimeout(lateGame);
    backdrop.classList.add('gone');
    lateGame = setTimeout(() => { backdrop.querySelector('canvas')?.remove(); backdrop.remove(); }, FADE_MS);
  }
  /** The selected character in the picture, and whose it is while it is still being drawn. */
  let standing: HTMLCanvasElement | null = null, standsFor: PlayerOutfit | null = null;
  const figure = document.createElement('canvas');
  function paintStanding(): void {
    const look = standsFor;
    if (look && !ui.container.hidden) opts.paintOutfit?.(figure, look, () => {
      if (standsFor !== look) return;
      standing = figure;
      scene?.stand(figure);
    });
  }
  /** Lets the character stand in the town; nobody when it was never seen on this device. */
  function stand(look: PlayerOutfit | null): void {
    if (look === standsFor) return;
    standsFor = look;
    standing = null;
    scene?.stand(null);
    paintStanding();
  }
  // The town also uses a portrait that never enters the document.
  const stopPortrait = onPageBack(paintStanding);
  openScene();
  /** The account whose player agreed to have it saved: for another one the choice is made anew. */
  let savedFor: string | null = null;
  const explainRemember = () => { ui.rememberNote.hidden = !opts.remember?.password || !ui.remember.checked; };
  if (opts.remember) {
    const { password } = opts.remember;
    const device = opts.remember.device ?? 'TV';
    ui.rememberLabel.textContent = (password ? 'Remember me on this ' : 'Remember account on this ') + device;
    ui.rememberNote.textContent = `Saved on this ${device} without encryption. Anyone who uses it can play.`;
    ui.rememberRow.hidden = false;
    const saved = loadLogin(opts.savedLoginFor);
    if (saved) {
      ui.accountInput.value = saved.account;
      if (password) ui.passwordInput.value = saved.password ?? '';
      // Who saved only the account name before did not agree to a saved password.
      ui.remember.checked = !password || saved.password !== null;
      savedFor = saved.account;
    }
    explainRemember();
    ui.remember.addEventListener('change', () => {
      explainRemember();
      if (!ui.remember.checked) forgetLogin(opts.savedLoginFor);
    });
  }
  let lastState: GameClientState = 'disconnected';
  /** The server refused this login: the password is the first thing to correct. */
  let retypePassword = false;
  /** The login that "Back to login" cleared, for Back. */
  let setAside: { account: string; password: string; remember: boolean } | null = null;
  /** The player stopped the running login, so its end is no failure. */
  let cancelled = false;
  let signup: ReturnType<typeof createSignupForm> | null = null, signingUp = false;
  const view = (): LoginView => {
    const state = lastState;
    if (state === 'character_list') return 'characters';
    if (state !== 'disconnected') return state === 'queued' ? 'queue' : 'busy';
    return signingUp ? 'signup' : 'form';
  };
  let shown: LoginView | null = null;
  let edited = false;
  ui.container.addEventListener('input', () => { edited = true; });
  const atLogin = () => shown === 'form' && reconnector.phase === 'idle' && !edited
    && ui.container.isConnected && !document.hidden && !takesKeys(document.activeElement);
  function checkVersion(): void {
    if (opts.buildStamp) void checkNewVersion(opts.buildStamp, atLogin);
  }
  const stopVersion = onPageBack(checkVersion);
  function drawHints(): void {
    const back: Hint = [['circle'], shown === 'busy' ? 'Cancel' : 'Back'];
    const canGoBack = !ui.reconnectPanel.hidden || shown === 'characters' || shown === 'busy' || shown === 'signup' || shown === 'form' && setAside !== null;
    ui.back.hidden = shown !== 'form' && shown !== 'signup' || !canGoBack || !ui.reconnectPanel.hidden;
    const onCharacter = shown === 'characters' && ui.reconnectPanel.hidden && ui.characterListEl.contains(document.activeElement);
    showHints(ui.hints, padInput() ? opts.buttonName?.() ?? null : null,
      [[['cross'], onCharacter ? 'Play' : 'Select'], ...canGoBack ? [back] : []]);
  }
  /** The character as last seen; its shape alone when nothing is known. */
  function portrait(look: PlayerOutfit | undefined): HTMLElement {
    const box = document.createElement('span');
    box.className = 'login-portrait';
    box.setAttribute('aria-hidden', 'true');
    if (look && opts.paintOutfit) {
      const canvas = box.appendChild(document.createElement('canvas'));
      const draw = () => {
        if (!ui.container.hidden && !ui.characterListEl.hidden && ui.reconnectPanel.hidden) opts.paintOutfit?.(canvas, look);
      };
      redrawOnReturn(canvas, draw);
      draw();
    }
    return box;
  }
  const lastPlayed = () => loadPlayed().find(c => c.server === serverName)?.name;
  /** Shows the part of the panel for the client's state and selects what most players want there. */
  function draw(): void {
    const next = view();
    const changed = next !== shown;
    shown = next;
    ui.form.hidden = next !== 'form';
    ui.toSignup.hidden = next !== 'form' || !signup;
    const last = lastPlayed();
    ui.toSignup.className = last ? 'login-row' : 'gp-button';
    ui.backTo.hidden = !last;
    ui.backTo.textContent = last ? 'Back to ' + last : '';
    if (signup) signup.el.hidden = next !== 'signup';
    ui.server.hidden = !server || next === 'signup'; // The answer to a new account would be lost.
    ui.characterListEl.hidden = ui.leave.hidden = next !== 'characters';
    ui.forget.hidden = savedFor === null;
    if (next === 'form' || next === 'signup') stand(null);
    ui.cancel.hidden = next !== 'busy';
    placeCorner();
    ui.container.classList.toggle('busy', next === 'busy');
    ui.container.classList.toggle('at-form', next === 'form');
    ui.container.classList.toggle('making-account', next === 'signup');
    drawHints();
    if (changed && ui.reconnectPanel.hidden && !quiet) select();
    if (changed && next === 'form') checkVersion();
  }
  function select(): void {
    for (const el of ui.container.querySelectorAll('[data-pad-start]')) el.removeAttribute('data-pad-start');
    const start = shown === 'busy' ? ui.cancel
      : shown === 'queue' ? ui.cancelQueue
        : shown === 'characters' ? ui.characterListEl.querySelector<HTMLElement>('.last-played') ?? ui.characterListEl.querySelector('button') ?? ui.toLogin
          : shown === 'signup' ? signup!.first : !ui.accountInput.value ? ui.accountInput : retypePassword || !ui.passwordInput.value ? ui.passwordInput : ui.loginButton;
    if (!start) return;
    // A focused text field opens the keyboard of a phone or TV. The controller finds it by its mark.
    start.dataset.padStart = '';
    // A notice about the end of the game stays over this page and keeps the keys until it is closed.
    if (!(start instanceof HTMLInputElement) && !document.activeElement?.closest('.death-dialog,[data-pad-dialog],dialog,[role=dialog]')) start.focus({ preventScroll: true });
    const list = start.closest<HTMLElement>('.gp-list');
    if (list) keepInView(list, start);
  }
  /** To the characters with the login that is in the form. What the page says about the game stays. */
  function logInAgain(): void {
    if (!ui.accountInput.value || !ui.passwordInput.value || client.getState() !== 'disconnected') return;
    const notice = ui.errorEl.textContent ?? '', told = ui.errorEl.classList.contains('told');
    ui.form.dispatchEvent(new Event('submit', { cancelable: true }));
    if (ui.errorEl.textContent) return;
    ui.errorEl.textContent = notice;
    ui.errorEl.classList.toggle('told', told);
  }
  /** From the characters to an empty form. */
  function leaveCharacters(): void {
    ui.remember.checked = false; // Whoever comes next decides for themselves.
    explainRemember();
    ui.accountInput.value = '';
    ui.passwordInput.value = '';
    clearError(ui);
    forgetSelection();
    client.disconnect();
  }
  function backToLogin(): void {
    setAside = { account: ui.accountInput.value, password: ui.passwordInput.value, remember: ui.remember.checked };
    leaveCharacters();
  }
  ui.toLogin.addEventListener('click', backToLogin);
  function remember(): void {
    if (!opts.remember || !ui.remember.checked) return;
    savedFor = ui.accountInput.value;
    saveLogin({
      account: ui.accountInput.value, password: opts.remember.password ? ui.passwordInput.value : null,
    }, opts.savedLoginFor);
  }
  function cancelLogin(): void {
    cancelled = true;
    forgetSelection();
    client.disconnect();
  }
  ui.cancel.addEventListener('click', cancelLogin);
  ui.back.addEventListener('click', goBack);
  ui.forget.addEventListener('click', () => {
    forgetLogin(opts.savedLoginFor);
    forgetPlayed(serverName);
    savedFor = setAside = null;
    leaveCharacters();
  });
  ui.container.addEventListener('focusin', () => { if (shown === 'characters') drawHints(); });
  ui.hints.addEventListener('pad-input', event => {
    if ((event as CustomEvent<PadInputDetail>).detail.input !== 'back') return;
    event.preventDefault();
    goBack();
  });
  const stopPad = onPadChange(() => { drawHints(); });
  function showSignup(open: boolean): void {
    signingUp = open;
    if (!open) signup?.forgetPasswords(); // Someone else may sit down next.
    clearError(ui);
    draw();
  }
  ui.toSignup.addEventListener('click', () => {
    giveUp();
    showSignup(true);
  });
  const { signupUrl } = opts;
  if (signupUrl && profile.accountKind === 'name') void loadSignup(signupUrl).then(rules => {
    if (!rules || !ui.container.isConnected) return;
    signup = createSignupForm(signupUrl, rules, ({ account, character }, password) => {
      signup!.clear();
      setAside = null;
      ui.remember.checked = false;
      explainRemember();
      ui.accountInput.value = account;
      ui.passwordInput.value = password;
      showSignup(false);
      straightTo = character;
      logInAgain();
    });
    ui.form.after(signup.el);
    draw();
  });
  function goBack(): void {
    if (quiet) return; // Pressed for the game, which is about to go on.
    if (!ui.reconnectPanel.hidden) ui.giveUp.click();
    else if (shown === 'busy') cancelLogin();
    else if (shown === 'characters') backToLogin();
    else if (shown === 'signup') { if (!signup!.busy) showSignup(false); }
    else if (shown === 'form' && setAside) {
      ui.accountInput.value = setAside.account;
      ui.passwordInput.value = setAside.password;
      ui.remember.checked = setAside.remember;
      explainRemember();
      setAside = null;
      clearError(ui);
      logInAgain();
    }
  }

  // One-shot auto-pilot flag, disarmed when the pick fires AND on every
  // failure path (login error, drop to disconnected, malformed config) so a
  // stale auto-pick can never hijack a later manual login.
  let autoPickCharacter = opts.autoLogin !== undefined;
  /** Straight into the game with this character, and with no other: just made with its account, or the one played last. */
  let straightTo: string | null = null;
  /** Enters with a character of the list that is on the page. */
  let enterFromList: (name: string) => void = () => {};
  const disarmAutoCharacterPick = (): void => { autoPickCharacter = false; };

  // A phone can throw the page away while another app is in front. With the login filled in by the browser this is the whole way back.
  ui.backTo.addEventListener('click', () => {
    if (!ui.form.reportValidity()) return;
    straightTo = lastPlayed() ?? null;
    ui.form.dispatchEvent(new Event('submit', { cancelable: true }));
  });
  // Also for Enter in a field, which presses it: this login is for choosing.
  ui.loginButton.addEventListener('click', () => { straightTo = null; });

  let selectedCharacter: CharacterInfo | null = null;
  let selectionGeneration = 0;
  /** The player's last sign of life outside the game: logging in, a retry, or returning to the page. */
  let presentAt = Date.now();
  let lossReason = '';
  /** What is tried again: a game that was running, or a login that never got that far. */
  let hadGame = false;
  let panelShownAt = 0;
  /** A game that is being taken up again stays in view, under this page without its background. */
  let overGame = false;
  /** At first only a small line says so. When it takes long, the panel tells more. */
  let quiet = false, quietOver = false;
  let quietTimer: ReturnType<typeof setTimeout> | undefined;
  function setOverGame(on: boolean): void {
    if (on === overGame) return;
    overGame = on;
    ui.container.classList.toggle('over-game', on);
    clearTimeout(quietTimer);
    if (on) beQuiet();
  }
  function beQuiet(): void {
    clearTimeout(quietTimer);
    quietOver = false;
    quietTimer = setTimeout(() => { quietOver = true; reconnector.refresh(); }, QUIET_MS);
  }
  const reconnector = createReconnector({
    attempt: reconnect,
    changed: (status) => { showReconnect(status); },
    idleMs: () => Date.now() - Math.max(presentAt, client.lastActionAt),
  });
  function showReconnect(status: ReconnectStatus): void {
    const already = !ui.reconnectPanel.hidden;
    // The waiting list has its own countdown and Cancel button in the form.
    const hidden = status.phase === 'idle' || client.getState() === 'queued';
    quiet = overGame && !hidden && !quietOver && status.phase !== 'stopped';
    backSoon('reconnect', quiet);
    ui.container.classList.toggle('quiet', quiet);
    ui.reconnectPanel.hidden = hidden || quiet;
    ui.container.classList.toggle('reconnecting', !hidden);
    drawHints();
    placeCorner();
    if (hidden || quiet) {
      if (already) {
        if (shown === 'form') checkVersion();
        // A new login rebuilds the list. Only this panel can uncover the old one.
        if (shown === 'characters') for (const canvas of ui.characterListEl.querySelectorAll('canvas')) redrawPicture(canvas);
        select();
      }
      return;
    }
    const text = reconnectText(status, lossReason, selectedCharacter?.name ?? '', navigator.onLine === false);
    ui.reconnectTitle.textContent = text.title;
    ui.reconnectPanel.setAttribute('aria-label', text.title);
    ui.reconnectReason.textContent = text.reason;
    ui.reconnectProgress.textContent = text.progress;
    ui.reconnectHint.textContent = text.hint;
    ui.tryNow.textContent = text.button;
    if (already) return;
    panelShownAt = Date.now();
    ui.tryNow.focus();
  }
  function forgetSelection(): void {
    selectionGeneration++;
    selectedCharacter = null;
    reconnector.cancel();
    if (overGame) {
      setOverGame(false);
      openScene();
    }
    opts.onSessionOver?.();
  }
  function giveUp(): void {
    const connecting = reconnector.phase === 'trying';
    forgetSelection();
    if (!connecting) return;
    cancelled = true;
    client.disconnect();
  }
  function reconnect(): void {
    const parsed = parseLoginAccount(ui.accountInput.value, profile.accountKind);
    if (!parsed.ok || !client.isCurrentAccount(parsed.account) || !ui.passwordInput.value) {
      giveUp();
      return;
    }
    clearError(ui);
    void client.login(parsed.account, ui.passwordInput.value);
  }
  function wake(): void {
    if (document.hidden) return;
    presentAt = Date.now();
    if (overGame) beQuiet();
    reconnector.wake();
    reconnector.refresh();
  }
  const offline = (): void => { reconnector.refresh(); };
  const online = (): void => { offline(); reconnector.wake(); }; // The words first: a stopped one stays stopped.
  document.addEventListener('visibilitychange', wake);
  window.addEventListener('pageshow', wake);
  window.addEventListener('online', online);
  window.addEventListener('offline', offline);
  ui.tryNow.addEventListener('click', () => {
    presentAt = Date.now();
    reconnector.tryNow();
  });
  ui.giveUp.addEventListener('click', (event) => {
    // A walk or spell pressed as the connection drops must not leave the session.
    // Pad and keyboard presses arrive without a pointer (detail 0).
    if (event.detail === 0 && Date.now() - panelShownAt < STRAY_PRESS_MS) {
      ui.tryNow.focus();
      return;
    }
    giveUp();
    clearError(ui);
  });
  ui.form.addEventListener('input', giveUp);
  ui.accountInput.addEventListener('input', () => {
    if (savedFor === null || ui.accountInput.value === savedFor) return;
    savedFor = null;
    ui.remember.checked = false;
    explainRemember();
  });
  let queueTimer: ReturnType<typeof setInterval> | undefined;
  function stopCountdown(): void {
    clearInterval(queueTimer);
    ui.cancelQueue.hidden = true;
  }
  ui.cancelQueue.addEventListener('click', () => {
    forgetSelection();
    client.disconnect();
  });
  events.onQueue = ({message, seconds}) => {
    const until = Date.now() + seconds * 1000;
    const tick = () => {
      const remaining = Math.max(0, Math.ceil((until - Date.now()) / 1000));
      ui.statusEl.textContent = message + ' Retrying in ' + remaining + 's.';
      if (remaining > 0) return;
      stopCountdown();
      if (selectedCharacter && ui.passwordInput.value) client.retryQueue(selectedCharacter, ui.passwordInput.value);
      else client.disconnect();
    };
    ui.cancelQueue.hidden = false;
    ui.cancelQueue.focus();
    queueTimer = setInterval(tick, 250);
    tick();
  };

  events.onStateChange = (state) => {
    stopCountdown();
    applyClientStateToLoginScreen(ui, state);
    if (state === 'logging_in') opts.onLoginStart?.();
    if (state === 'entering_game' && selectedCharacter) ui.statusEl.textContent = `Entering the game as ${selectedCharacter.name}…`;
    if (state === 'disconnected') {
      selectionGeneration++;
      disarmAutoCharacterPick();
    }
    if (state === 'queued') reconnector.refresh();
    if (state === 'entering_game') reconnector.refresh();
    if (state === 'in_game') {
      reconnector.entered();
      if (overGame) setOverGame(false);
      else leaveScene();
      if (selectedCharacter) rememberPlayed({ name: selectedCharacter.name, world: selectedCharacter.worldName, server: serverName });
      opts.onEnterGame?.(client, selectedCharacter);
    }
    if (lastState === 'in_game' && state !== 'in_game') {
      // The server ended this game on purpose, for example for a training statue: its words, and no way back by itself.
      const ended = client.failure?.refusal === 'final' ? client.failure.text : null;
      const reconnecting = Boolean(ended === null && opts.allowReconnect?.() && selectedCharacter && ui.passwordInput.value);
      setOverGame(reconnecting);
      if (!reconnecting) openScene();
      opts.onLeaveGame?.(reconnecting, ended !== null);
      if (reconnecting) {
        lossReason = client.failure?.text ?? 'The connection to the server was lost.';
        hadGame = true;
        reconnector.lost(client.failure?.refusal);
      } else {
        forgetSelection();
        if (ended !== null) {
          showError(ui, ended);
          ui.errorEl.classList.add('told');
        }
        // Back to the characters, once the client is done with this session.
        void Promise.resolve().then(() => { if (!cancelled) logInAgain(); });
      }
    } else if (state === 'disconnected' && reconnector.phase === 'trying') {
      const failure = client.failure;
      // Only the player can fix a final refusal: back to the form, which shows the server's text.
      if (failure?.refusal === 'final') {
        forgetSelection();
        retypePassword = true;
      }
      // So it is when a first login is refused; only a server that does not answer is tried again.
      else if (!hadGame && failure?.refusal && failure.refusal !== 'later') forgetSelection();
      else {
        lossReason = failure?.text ?? 'The server does not answer.';
        reconnector.failed(failure?.refusal);
      }
    } else if (state === 'disconnected' && (lastState === 'logging_in' || lastState === 'entering_game' && selectedCharacter) && !cancelled) {
      // The server is off or restarting: it is tried again until it answers. A refusal needs the player.
      const failure = client.failure;
      if (failure?.refusal === undefined || failure.refusal === 'later') {
        lossReason = failure?.text ?? 'The server does not answer.';
        clearError(ui);
        hadGame = false;
        reconnector.lost();
      } else if (lastState === 'logging_in' && failure.refusal !== 'turnedAway') retypePassword = true;
    }
    // A server that is off, or a phone without its network yet: the next try still goes straight to the character.
    if (state === 'disconnected' && reconnector.phase === 'idle') straightTo = null;
    lastState = state;
    draw();
    // A refusal arrives while the form is hidden. Putting it back pushes the reason down.
    if (state === 'disconnected' && ui.errorEl.textContent && !isBigScreen()) {
      ui.errorEl.scrollIntoView?.({ block: 'nearest' });
    }
  };
  events.onLoginError = (msg) => {
    disarmAutoCharacterPick();
    showError(ui, msg);
  };
  events.onCharacterList = (characters, _premiumDays, motd) => {
    setAside = null;
    remember();
    ui.forget.hidden = savedFor === null;
    const generation = selectionGeneration;
    const enter = async (char: CharacterInfo) => {
      try {
        selectedCharacter = char;
        if (opts.waitForReady) {
          setCharacterSelectionDisabled(ui, true);
          ui.statusEl.textContent = 'Loading game assets...';
          await opts.waitForReady((progress) => {
            if (generation === selectionGeneration) ui.statusEl.textContent = progress;
          }, char, () => generation !== selectionGeneration);
        }
        if (generation !== selectionGeneration) return;
        await client.selectCharacter(char);
      } catch (err) {
        // Re-enable selection after a failed attempt so the player can retry
        // without a full re-login; the next state transition re-applies the
        // state-driven disabling anyway.
        if (generation !== selectionGeneration) return;
        if (reconnector.phase === 'trying') client.disconnect();
        ui.statusEl.textContent = '';
        showError(ui, (err as Error).message);
        setCharacterSelectionDisabled(ui, false);
      }
    };
    enterFromList = name => {
      const same = characters.filter(c => c.name === name);
      if (same.length === 1) void enter(same[0]);
    };
    renderCharacterList(ui, characters, loadPlayed().filter(c => c.server === serverName), portrait, motd, enter, seen => { stand(seen?.look ?? null); });
    select();
    if (reconnector.phase === 'trying' && !selectedCharacter) {
      reconnector.cancel(); // The server is back, and the player had not chosen yet.
    } else if (reconnector.phase === 'trying') {
      const same = characters.find(c => c.name === selectedCharacter?.name && c.worldName === selectedCharacter.worldName);
      if (same) void enter(same);
      else {
        giveUp();
        showError(ui, 'This character is no longer available. Log in to choose another.');
      }
      return;
    }
    // Disarm on the FIRST list response either way — an empty list must not
    // leave the auto-pilot lurking for a later manual login. (clickFirst… is
    // a no-op when there's no button, i.e. an empty character list.)
    const made = straightTo;
    const first = autoPickCharacter;
    disarmAutoCharacterPick();
    straightTo = null;
    if (made !== null) enterFromList(made);
    else if (first) clickFirstCharacterButton(ui);
  };
  // No onDisconnect handler needed: GameClient calls setState('disconnected')
  // immediately before onDisconnect, so onStateChange already surfaces it.

  // Triangle on the controller's keyboard goes through the form.
  ui.accountInput.addEventListener('pad-next', () => { ui.passwordInput.dispatchEvent(new CustomEvent('pad-write', { bubbles: true })); });
  ui.passwordInput.addEventListener('pad-next', () => {
    if (ui.form.reportValidity()) ui.loginButton.click();
  });

  ui.form.addEventListener('submit', async (e) => {
    e.preventDefault();
    clearError(ui);

    // Defense-in-depth against re-submission once a login is in flight. The
    // form is also disabled for any non-disconnected state, but a programmatic
    // form.dispatchEvent('submit') bypasses the disabled button. A second
    // login would open a fresh WebSocket on top of the existing loginConn
    // without closing the old one, and the old socket's onclose would later
    // null shared state out from under the new session.
    if (client.getState() !== 'disconnected') return;

    giveUp();
    cancelled = false;
    retypePassword = false;
    presentAt = Date.now();
    const parsedAccount = parseLoginAccount(ui.accountInput.value, profile.accountKind);
    if (!parsedAccount.ok) {
      disarmAutoCharacterPick();
      showError(ui, parsedAccount.message);
      draw();
      return;
    }

    const password = ui.passwordInput.value;
    try {
      await client.login(parsedAccount.account, password);
    } catch (err) {
      disarmAutoCharacterPick();
      showError(ui, (err as Error).message);
    }
  });

  draw();
  if (opts.autoLogin) {
    ui.accountInput.value = String(opts.autoLogin.account);
    ui.passwordInput.value = opts.autoLogin.password;
    // Through the real submit path so validation, error display, and the
    // in-flight guard all behave exactly as a manual login would.
    ui.form.dispatchEvent(new Event('submit', { cancelable: true }));
  } else if (opts.remember?.password && savedFor !== null) logInAgain();

  return {
    client,
    back: goBack,
    wake,
    gameShown,
    playAgain({ name }) {
      // The server can still hold the game open. Leaving it starts the way back to the characters.
      if (client.getState() === 'in_game') client.disconnect();
      if (client.getState() === 'character_list') {
        if (selectedCharacter === null) enterFromList(name);
        return;
      }
      straightTo = name;
      logInAgain();
    },
    characterSeen(seen) {
      if (selectedCharacter) rememberPlayed({ name: selectedCharacter.name, world: selectedCharacter.worldName, server: serverName, ...seen });
    },
    refresh() { drawHints(); drawCorner(); settings?.draw(); },
    unmount() {
      document.removeEventListener('visibilitychange', wake);
      window.removeEventListener('pageshow', wake);
      window.removeEventListener('online', online);
      window.removeEventListener('offline', offline);
      stopPad();
      stopPortrait();
      stopVersion();
      signup?.destroy();
      settings?.destroy();
      ui.stopFade();
      cancelLogin();
      clearTimeout(quietTimer);
      sceneFor++;
      scene?.stop();
      clearTimeout(lateGame);
      backdrop.remove();
      ui.container.remove();
    },
  };
}

type LoginView = 'form' | 'signup' | 'busy' | 'queue' | 'characters';

interface UiHandles {
  container: HTMLElement;
  /** Below the characters: the ways out. */
  leave: HTMLElement;
  toLogin: HTMLButtonElement;
  toSignup: HTMLButtonElement;
  back: HTMLButtonElement;
  forget: HTMLButtonElement;
  rememberRow: HTMLElement;
  rememberLabel: HTMLElement;
  remember: HTMLInputElement;
  rememberNote: HTMLElement;
  cancel: HTMLButtonElement;
  hints: HTMLElement;
  stopFade: () => void;
  reconnectTitle: HTMLElement;
  server: HTMLButtonElement;
  corner: HTMLElement;
  reconnectPanel: HTMLElement;
  reconnectReason: HTMLElement;
  reconnectProgress: HTMLElement;
  reconnectHint: HTMLElement;
  tryNow: HTMLButtonElement;
  giveUp: HTMLButtonElement;
  form: HTMLFormElement;
  accountInput: HTMLInputElement;
  passwordInput: HTMLInputElement;
  cancelQueue: HTMLButtonElement;
  loginButton: HTMLButtonElement;
  backTo: HTMLButtonElement;
  statusEl: HTMLElement;
  errorEl: HTMLElement;
  characterListEl: HTMLElement;
}

function createLoginScreenUi(accountKind: AccountKind): UiHandles {
  const container = document.createElement('div');
  container.className = 'jamera-login';
  container.innerHTML = templateHtml;
  container.querySelector('h1')!.textContent = GAME_NAME;
  const accountInput = container.querySelector('input[name="account"]') as HTMLInputElement;
  if (accountKind === 'name') {
    // Account names need a text keyboard on phones, without auto-capitalisation
    // or autocorrect rewriting what the server compares byte for byte.
    accountInput.type = 'text';
    accountInput.inputMode = 'text';
    accountInput.autocapitalize = 'none';
    accountInput.spellcheck = false;
    accountInput.setAttribute('autocorrect', 'off');
    accountInput.placeholder = 'Account name';
    accountInput.setAttribute('aria-label', 'Account name');
  }

  container.querySelector('label[for="login-account"]')!.textContent = accountInput.getAttribute('aria-label');

  return {
    container,
    leave: container.querySelector('[data-role=leave]')!,
    toLogin: container.querySelector('[data-role=to-login]')!,
    toSignup: container.querySelector('[data-role=to-signup]')!,
    back: container.querySelector('[data-role=back]')!,
    forget: container.querySelector('[data-role=forget]')!,
    rememberRow: container.querySelector('.login-remember')!,
    rememberLabel: container.querySelector('.login-remember span')!,
    remember: container.querySelector('input[name=remember]')!,
    rememberNote: container.querySelector('[data-role=remember-note]')!,
    cancel: container.querySelector('[data-role=cancel]')!,
    hints: container.querySelector('[data-role=hints]')!,
    stopFade: () => {},
    reconnectTitle: container.querySelector('.reconnect-panel h2')!,
    server: container.querySelector('[data-role=server]')!,
    corner: container.querySelector('[data-role=corner]')!,
    reconnectPanel: container.querySelector('[data-role=reconnect-panel]')!,
    reconnectReason: container.querySelector('[data-role=reconnect-reason]')!,
    reconnectProgress: container.querySelector('[data-role=reconnect-progress]')!,
    reconnectHint: container.querySelector('[data-role=reconnect-hint]')!,
    tryNow: container.querySelector('[data-role=try-now]')!,
    giveUp: container.querySelector('[data-role=give-up]')!,
    form: container.querySelector('form')!,
    accountInput,
    passwordInput: container.querySelector('input[name="password"]') as HTMLInputElement,
    cancelQueue: container.querySelector('[data-role="cancel-queue"]')!,
    loginButton: container.querySelector('button[type="submit"]') as HTMLButtonElement,
    backTo: container.querySelector('[data-role="back-to"]') as HTMLButtonElement,
    statusEl: container.querySelector('[data-role="status"]') as HTMLElement,
    errorEl: container.querySelector('[data-role="error"]') as HTMLElement,
    characterListEl: container.querySelector('[data-role="characters"]') as HTMLElement,
  };
}

/** How long after the reconnect screen appears a button press may still be meant for the game. */
const STRAY_PRESS_MS = 1500;

/** How long "Back in a moment…" may take before the panel says more and offers a way out. A phone that wakes up needs a few seconds for its network. */
const QUIET_MS = 8000;

/** The words on the reconnect screen. */
function reconnectText(status: ReconnectStatus, reason: string, character: string, offline: boolean) {
  // Without a character the player had not reached the game yet.
  const title = character ? 'Connection lost' : 'Cannot reach the server';
  if (!character) {
    const progress = status.phase === 'stopped' ? 'It still does not answer.'
      : status.phase === 'waiting' && status.seconds > 0 ? `Trying again by itself in ${status.seconds} s.` : 'Trying again…';
    return { title, reason: offline ? OFFLINE : reason, progress, hint: '', button: 'Try again now' };
  }
  const back = `Choose Reconnect to go back to ${character}, or Return to login.`;
  if (status.phase === 'stopped') {
    const progress = status.stopped === 'away' ? 'You were away for a while, so the game did not reconnect by itself.'
      : status.stopped === 'blocked' ? 'The game does not try again by itself.' : 'Could not reconnect.';
    return { title, reason: offline ? OFFLINE : reason, progress, hint: back, button: 'Reconnect' };
  }
  const progress = status.phase === 'waiting' && status.seconds > 0
    ? `Reconnecting in ${status.seconds} s (attempt ${status.attempt})` : `Reconnecting… (attempt ${status.attempt})`;
  return {
    title, reason: offline ? OFFLINE : reason, progress, button: 'Try now',
    hint: `The game takes ${character} back by itself. Choose Try now to skip the wait.`,
  };
}
const OFFLINE = 'This device has no network connection.';

/** The game shows itself after this long at the latest, for example with a picture still loading. */
const GAME_LATE_MS = 5000;
/** The fade of loginScreen.css. */
const FADE_MS = 750;

const STATE_LABELS: Record<GameClientState, string> = {
  disconnected: '',
  queued: 'Waiting for an available place…',
  logging_in: 'Connecting to the server…',
  character_list: '',
  entering_game: 'Entering the game…',
  in_game: 'In game.',
};

function applyClientStateToLoginScreen(ui: UiHandles, state: GameClientState): void {
  ui.statusEl.textContent = STATE_LABELS[state];

  // Hide the overlay only once in_game so the PIXI canvas below shows; its
  // solid background would otherwise cover the canvas mid-paint. Any other
  // state (a kick → disconnected, retry → character_list) re-shows it.
  ui.container.hidden = state === 'in_game';

  // Disable the login form past `disconnected`: a second submit on
  // character_list would open a fresh loginConn over the existing one (see
  // the submit guard), and there's nothing to re-submit once listed.
  setLoginFormDisabled(ui, state !== 'disconnected');
  // Disable character buttons once a selection is in flight so a double-click
  // can't kick off overlapping selectCharacter calls that race transitions.
  setCharacterSelectionDisabled(ui, state === 'entering_game' || state === 'in_game');
}

function setLoginFormDisabled(ui: UiHandles, disabled: boolean): void {
  ui.accountInput.disabled = disabled;
  ui.passwordInput.disabled = disabled;
  ui.loginButton.disabled = ui.backTo.disabled = disabled;
}

function setCharacterSelectionDisabled(ui: UiHandles, disabled: boolean): void {
  for (const btn of ui.characterListEl.querySelectorAll('button')) {
    (btn as HTMLButtonElement).disabled = disabled;
  }
}

function clickFirstCharacterButton(ui: UiHandles): void {
  ui.characterListEl.querySelector('button')?.click();
}

function showError(ui: UiHandles, message: string): void {
  ui.errorEl.textContent = message;
  // Below a long list of characters it can lie outside a small window.
  if (message) ui.errorEl.scrollIntoView?.({ block: 'nearest' });
}

function clearError(ui: UiHandles): void {
  ui.errorEl.textContent = '';
  ui.errorEl.classList.remove('told');
}

/** A name with a quieter line below it. */
function characterLabel(name: string, detail: string): HTMLElement {
  const label = document.createElement('span');
  label.className = 'gp-label';
  label.textContent = name;
  if (detail) {
    const small = document.createElement('small');
    small.textContent = detail;
    label.appendChild(small);
  }
  return label;
}

function renderCharacterList(
  ui: UiHandles,
  characters: CharacterInfo[],
  played: readonly PlayedCharacter[],
  portrait: (look: PlayerOutfit | undefined) => HTMLElement,
  motd: string | undefined,
  onSelect: (char: CharacterInfo) => void,
  onLook: (seen: PlayedCharacter | undefined) => void,
): void {
  ui.stopFade();
  ui.characterListEl.replaceChildren();
  const title = document.createElement('h2');
  title.className = 'gp-title';
  title.textContent = characters.length ? 'Choose a character' : 'This account has no characters yet';
  ui.characterListEl.appendChild(title);
  const message = motd?.replace(/^\d+\n/, '').trim(); // Servers number their message of the day.
  if (message) {
    const motdEl = document.createElement('p');
    motdEl.className = 'motd';
    motdEl.textContent = message;
    ui.characterListEl.appendChild(motdEl);
  }

  const known = (char: CharacterInfo) => played.find(p => p.name === char.name && p.world === char.worldName);
  const last = played.find(p => characters.some(c => c.name === p.name && c.worldName === p.world));
  const worlds = new Set(characters.map(c => c.worldName)).size;
  const list = document.createElement('div');
  list.className = 'gp-list';
  for (const char of characters) {
    const seen = known(char);
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'login-row';
    const detail = [worlds > 1 ? char.worldName : '', seen?.level ? 'Level ' + seen.level : seen || worlds > 1 ? '' : 'Not played here yet'].filter(Boolean).join(', ');
    btn.append(portrait(seen?.look), characterLabel(char.name, detail));
    if (last && seen === last) {
      btn.classList.add('last-played');
      const mark = document.createElement('span');
      mark.className = 'last';
      mark.textContent = 'Last played';
      btn.appendChild(mark);
    }
    btn.addEventListener('click', () => onSelect(char));
    btn.addEventListener('focus', () => onLook(seen));
    list.appendChild(btn);
  }
  ui.characterListEl.appendChild(list);
  ui.stopFade = watchFade(list);
  onLook(last ?? known(characters[0] ?? { name: '', worldName: '' })); // Selected first, also while a notice keeps the keys.
  ui.characterListEl.setAttribute('data-character-count', String(characters.length));
}
