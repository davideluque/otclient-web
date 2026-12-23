import { reconnectDelay } from '../net/common/reconnect';
import { GameClient } from '../net/common/GameClient';
import type { GameClientState, GameClientEvents } from '../net/common/GameClient';
import type { CharacterInfo } from '../net/common/types';
import type { ProxyProbePort } from '../net/common/proxyProbe';
import { parseAccount, type ParsedAccount } from '../net/common/account';
import type { AccountKind } from '../net/common/types';
import { JAMERA_PROFILE_VERSION, resolveProtocolProfile } from '../net/createProtocol';
import { defaultProxyUrl, type ServerName } from './proxyUrl';
// Vite `?raw` import: ships the file contents as a string at build time.
// Keeps the markup + styles out of the TS source so the file stays readable.
import templateHtml from './loginScreen.html?raw';

/**
 * Phase 2 scaffold. Mounts a minimal login + character-selection form,
 * drives the GameClient login flow, and surfaces the resulting client +
 * protocol + dispatcher so follow-up PRs can attach the live-map renderer,
 * chat UI, and movement input.
 *
 * Intentionally bare: no styling beyond the OTClient palette, no character
 * portraits, no MOTD rendering. Just enough surface to validate that the
 * refactored 7.6 protocol code talks to a real server from a real browser.
 */
export interface MountOptions {
  /**
   * WebSocket proxy that bridges the browser to the OT server. When
   * omitted, `defaultProxyUrl()` picks the local bridge in dev and the
   * page's own origin (wss://) in production.
   */
  proxyUrl?: string;

  /** Show the server button: which server is selected, and how to change to the other one. */
  server?: { selected: ServerName; change: () => void };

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
   * over the re-shown login screen.
   */
  onLeaveGame?: (reconnect?: () => void, giveUp?: () => void) => void;
  /** Distinguish an interrupted game from a handshake or an intentional exit. */
  allowReconnect?: () => boolean;
  autoReconnectOnVisibility?: boolean;
  onReconnectStart?: () => void;

  /**
   * Awaited before entering the game world (character select). Use it to
   * gate game entry on prerequisites like the asset bundle: the first
   * map packet arrives instantly after game login and is unparseable
   * until the .dat-derived wire flags exist. Rejection is shown as an
   * error and the character list re-enables.
   */
  waitForReady?: () => Promise<void>;

  /**
   * Dev convenience: submit these credentials immediately on mount and
   * auto-pick the first character from the list — reload lands straight
   * in the game. One-shot: a logout or kick returns to the normal form
   * (otherwise logout would be untestable). Callers gate this on dev
   * builds; never wire it up in production.
   */
  autoLogin?: { account: number; password: string };
}

export interface MountedScreen {
  /** The live GameClient — exposed so tests and follow-up wire-up can use it. */
  client: GameClient;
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
    ui.server.textContent = server.selected === 'live' ? 'Server: Live' : 'Server: Local';
    ui.server.hidden = false;
    ui.server.addEventListener('click', server.change);
  }

  // Handlers close over `client`, but `client` takes `events` at
  // construction. Build events empty, hand it over, then populate — the
  // client stores the reference and reads `events.onX?.(…)` at call time.
  const events: GameClientEvents = {};
  const client = new GameClient(proxyUrl, events, protocol);
  if (opts.proxyProbe) client.setProxyProbe(opts.proxyProbe);

  // One-shot auto-pilot flag, disarmed when the pick fires AND on every
  // failure path (login error, drop to disconnected, malformed config) so a
  // stale auto-pick can never hijack a later manual login.
  let autoPickCharacter = opts.autoLogin !== undefined;
  let lastState: GameClientState = 'disconnected';
  const disarmAutoCharacterPick = (): void => {
    autoPickCharacter = false;
  };

  let selectedCharacter: CharacterInfo | null = null;
  let selectionGeneration = 0;
  let offered = false;
  let retrying = false;
  let failures = 0;
  let resumed = false;
  // A backgrounded mobile browser can dispatch the deferred socket close just
  // after visibilitychange. Later, unrelated foreground drops stay manual.
  const resumeGraceMs = 1500;
  let visibleUntil = 0;
  let wasHidden = document.hidden;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  function forgetSelection(): void {
    clearTimeout(retryTimer);
    selectionGeneration++;
    visibleUntil = 0;
    selectedCharacter = null;
    offered = retrying = resumed = false;
    failures = 0;
    ui.reconnect.hidden = ui.giveUp.hidden = true;
  }
  function giveUp(): void {
    const cancelConnection = retrying;
    forgetSelection();
    if (cancelConnection) client.disconnect();
  }
  function offerReconnect(): void {
    const delay = reconnectDelay(failures);
    retrying = false;
    if (delay === null) {
      forgetSelection();
      showError(ui, 'Reconnect attempts exhausted. Log in to try again.');
      return;
    }
    offered = true;
    ui.reconnect.hidden = ui.giveUp.hidden = false;
    ui.reconnect.disabled = delay > 0;
    if (delay) retryTimer = setTimeout(() => { ui.reconnect.disabled = false; }, delay);
  }
  function reconnect(): void {
    if (client.getState() !== 'disconnected' || !offered || retrying || !selectedCharacter || ui.reconnect.disabled) return;
    const parsed = parseLoginAccount(ui.accountInput.value, profile.accountKind);
    if (!parsed.ok || !client.isCurrentAccount(parsed.account) || !ui.passwordInput.value) {
      giveUp();
      return;
    }
    visibleUntil = 0;
    opts.onReconnectStart?.();
    retrying = true;
    offered = false;
    ui.reconnect.disabled = true;
    clearError(ui);
    void client.login(parsed.account, ui.passwordInput.value);
  }
  function resume(): void {
    if (document.hidden) {
      wasHidden = true;
      visibleUntil = 0;
      return;
    }
    if (!wasHidden) return;
    wasHidden = false;
    visibleUntil = performance.now() + resumeGraceMs;
    if (!resumed && offered && !ui.reconnect.disabled) {
      resumed = true;
      reconnect();
    }
  }
  if (opts.autoReconnectOnVisibility) document.addEventListener('visibilitychange', resume);
  ui.reconnect.addEventListener('click', reconnect);
  ui.giveUp.addEventListener('click', giveUp);
  ui.form.addEventListener('input', giveUp);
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
    ui.server.hidden = !server || state !== 'disconnected';
    if (state === 'logging_in') opts.onLoginStart?.();
    if (state === 'disconnected') {
      selectionGeneration++;
      disarmAutoCharacterPick();
    }
    if (state === 'in_game') {
      retrying = offered = resumed = false;
      failures = 0;
      ui.reconnect.hidden = ui.giveUp.hidden = true;
      opts.onEnterGame?.(client, selectedCharacter);
    }
    if (lastState === 'in_game' && state !== 'in_game') {
      if (opts.allowReconnect?.() && selectedCharacter && ui.passwordInput.value) offerReconnect();
      else forgetSelection();
      opts.onLeaveGame?.(offered ? reconnect : undefined, giveUp);
      if (offered && visibleUntil > performance.now() && !document.hidden) {
        resumed = true;
        visibleUntil = 0;
        queueMicrotask(reconnect);
      }
    } else if (state === 'disconnected' && retrying) {
      failures++;
      offerReconnect();
    }
    lastState = state;
  };
  events.onLoginError = (msg) => {
    disarmAutoCharacterPick();
    showError(ui, msg);
  };
  events.onCharacterList = (characters, premiumDays, motd) => {
    const generation = selectionGeneration;
    const select = async (char: CharacterInfo) => {
      try {
        if (opts.waitForReady) {
          ui.statusEl.textContent = 'Loading game assets...';
          await opts.waitForReady();
        }
        if (generation !== selectionGeneration) return;
        selectedCharacter = char;
        await client.selectCharacter(char);
      } catch (err) {
        // Re-enable selection after a failed attempt so the player can retry
        // without a full re-login; the next state transition re-applies the
        // state-driven disabling anyway.
        if (generation !== selectionGeneration) return;
        if (retrying) client.disconnect();
        showError(ui, (err as Error).message);
        setCharacterSelectionDisabled(ui, false);
      }
    };
    if (retrying) {
      const same = characters.find(c => c.name === selectedCharacter?.name && c.worldName === selectedCharacter.worldName);
      if (same) void select(same);
      else {
        giveUp();
        showError(ui, 'This character is no longer available. Log in to choose another.');
      }
      return;
    }
    renderCharacterList(ui, characters, premiumDays, motd, select);

    // Disarm on the FIRST list response either way — an empty list must not
    // leave the auto-pilot lurking for a later manual login. (clickFirst… is
    // a no-op when there's no button, i.e. an empty character list.)
    if (autoPickCharacter) {
      disarmAutoCharacterPick();
      clickFirstCharacterButton(ui);
    }
  };
  // No onDisconnect handler needed: GameClient calls setState('disconnected')
  // immediately before onDisconnect, so onStateChange already surfaces it.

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
    const parsedAccount = parseLoginAccount(ui.accountInput.value, profile.accountKind);
    if (!parsedAccount.ok) {
      disarmAutoCharacterPick();
      showError(ui, parsedAccount.message);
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

  if (opts.autoLogin) {
    ui.accountInput.value = String(opts.autoLogin.account);
    ui.passwordInput.value = opts.autoLogin.password;
    // Through the real submit path so validation, error display, and the
    // in-flight guard all behave exactly as a manual login would.
    ui.form.dispatchEvent(new Event('submit', { cancelable: true }));
  }

  return {
    client,
    unmount() {
      document.removeEventListener('visibilitychange', resume);
      forgetSelection();
      client.disconnect();
      ui.container.remove();
    },
  };
}

interface UiHandles {
  container: HTMLElement;
  server: HTMLButtonElement;
  reconnect: HTMLButtonElement;
  giveUp: HTMLButtonElement;
  form: HTMLFormElement;
  accountInput: HTMLInputElement;
  passwordInput: HTMLInputElement;
  cancelQueue: HTMLButtonElement;
  loginButton: HTMLButtonElement;
  statusEl: HTMLElement;
  errorEl: HTMLElement;
  characterListEl: HTMLElement;
}

function createLoginScreenUi(accountKind: AccountKind): UiHandles {
  const container = document.createElement('div');
  container.className = 'jamera-login';
  container.innerHTML = templateHtml;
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

  return {
    container,
    server: container.querySelector('[data-role=server]')!,
    reconnect: container.querySelector('[data-role=reconnect]')!,
    giveUp: container.querySelector('[data-role=give-up]')!,
    form: container.querySelector('form')!,
    accountInput,
    passwordInput: container.querySelector('input[name="password"]') as HTMLInputElement,
    cancelQueue: container.querySelector('[data-role="cancel-queue"]')!,
    loginButton: container.querySelector('button[type="submit"]') as HTMLButtonElement,
    statusEl: container.querySelector('[data-role="status"]') as HTMLElement,
    errorEl: container.querySelector('[data-role="error"]') as HTMLElement,
    characterListEl: container.querySelector('[data-role="characters"]') as HTMLElement,
  };
}

const STATE_LABELS: Record<GameClientState, string> = {
  disconnected: 'Disconnected.',
  queued: 'Waiting for an available place…',
  logging_in: 'Logging in…',
  character_list: 'Select a character.',
  entering_game: 'Entering game…',
  in_game: 'In game.',
};

function applyClientStateToLoginScreen(ui: UiHandles, state: GameClientState): void {
  ui.statusEl.textContent = STATE_LABELS[state];
  ui.statusEl.classList.toggle('error', state === 'disconnected');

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

  // Hide the stale list when dropping back to pre-character states — keeping
  // it visible would suggest selection is still possible.
  if (state === 'disconnected' || state === 'logging_in' || state === 'queued') {
    ui.characterListEl.hidden = true;
  }
}

function setLoginFormDisabled(ui: UiHandles, disabled: boolean): void {
  ui.accountInput.disabled = disabled;
  ui.passwordInput.disabled = disabled;
  ui.loginButton.disabled = disabled;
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
}

function clearError(ui: UiHandles): void {
  ui.errorEl.textContent = '';
}

function renderCharacterList(
  ui: UiHandles,
  characters: CharacterInfo[],
  premiumDays: number,
  motd: string | undefined,
  onSelect: (char: CharacterInfo) => void,
): void {
  ui.characterListEl.innerHTML = '';
  ui.characterListEl.hidden = false;

  if (motd) {
    const motdEl = document.createElement('div');
    motdEl.className = 'motd';
    motdEl.textContent = motd;
    ui.characterListEl.appendChild(motdEl);
  }

  for (const char of characters) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = `${char.name}  ·  ${char.worldName}  (${char.worldIp}:${char.worldPort})`;
    btn.addEventListener('click', () => onSelect(char));
    ui.characterListEl.appendChild(btn);
  }

  if (premiumDays > 0) {
    const premium = document.createElement('div');
    premium.className = 'motd';
    premium.textContent = `Premium days remaining: ${premiumDays}`;
    ui.characterListEl.appendChild(premium);
  }

  ui.characterListEl.setAttribute('data-character-count', String(characters.length));
}
