// Only fixed descriptions, validated opcode bytes and picture numbers may enter this buffer.
type Failure = 'Packet send failed' | 'Malformed packet dropped' | 'Corrupt frame dropped'
  | 'Game renderer failed to start' | 'Map expansion failed' | 'Asset loading failed'
  | 'Sprite atlas build failed' | 'Sprite sheet failed to load'
  | 'Game login refused' | 'Account login refused' | 'Connection unavailable';
/** No report is offered for these: the login page says itself what went wrong, and the rest can be recovered in play. */
const QUIET: ReadonlySet<Failure> = new Set([
  'Connection unavailable', 'Account login refused', 'Game login refused', 'Packet send failed',
  'Malformed packet dropped', 'Map expansion failed', 'Sprite sheet failed to load',
]);
type Entry = { level: 'warn' | 'error'; message: string; time: string };
const entries: Entry[] = [];
let enabled = false;
let pendingFailure = false;
let notice: HTMLElement | null = null;
let changed: (() => void) | undefined;

function append(level: Entry['level'], message: string): void {
  if (entries.length === 64) entries.shift();
  entries.push({ level, message, time: new Date().toISOString() });
  changed?.();
}

export function recordFailure(message: Failure): void {
  append('error', message);
  if (QUIET.has(message)) return;
  pendingFailure = true;
  if (enabled) showFailure();
}

const isByte = (value: number | null): value is number => Number.isInteger(value) && value! >= 0 && value! <= 255;
const hex = (byte: number): string => '0x' + byte.toString(16).padStart(2, '0');
/** The packet before is often the one that was read wrongly. */
const after = (previous: number | null): string => isByte(previous) ? ' after ' + hex(previous) : '';

export function recordUnhandledOpcode(opcode: number, previous: number | null = null): void {
  if (isByte(opcode)) append('warn', 'Unhandled opcode ' + hex(opcode) + after(previous));
}

/** A packet that ended before everything in it was read. */
export function recordBrokenPacket(opcode: number, previous: number | null): void {
  if (isByte(opcode)) append('warn', 'Broken packet ' + hex(opcode) + after(previous));
}

export function recordMissingPicture(kind: 'item' | 'creature' | 'effect' | 'missile', id: number): void {
  if (Number.isInteger(id) && id > 0 && id <= 0xffff) append('warn', 'No picture for ' + kind + ' ' + id);
}

export function diagnosticsText(): string {
  return JSON.stringify(entries, null, 2);
}

function reportLink(): HTMLAnchorElement {
  const link = document.createElement('a');
  link.textContent = 'Save diagnostics';
  link.download = 'otclient-diagnostics.json';
  link.href = 'data:application/json,[]';
  link.addEventListener('click', () => {
    link.href = 'data:application/json;charset=utf-8,' + encodeURIComponent(diagnosticsText());
  });
  return link;
}

export function saveDiagnostics(): void {
  const link = reportLink();
  link.hidden = true;
  document.body.appendChild(link);
  link.click();
  link.remove();
}

export function diagnosticsCount(): number { return entries.length; }

export function dismissDiagnostics(): void {
  pendingFailure = false;
  notice?.parentElement?.classList.remove('has-report');
  notice?.remove();
  notice = null;
}

function showFailure(): void {
  const login = document.querySelector<HTMLElement>('.jamera-login:not([hidden])');
  if (notice && (!login || notice.parentElement === login)) return;
  notice?.remove();
  const panel = document.createElement('div');
  panel.dataset.diagnosticReport = '';
  panel.setAttribute('aria-label','Diagnostic report');
  const loader = document.getElementById('loader');
  const host = login ?? (loader?.getClientRects().length ? loader : null);
  panel.setAttribute('role', login ? 'group' : 'dialog');
  panel.className = 'gp-panel';
  panel.style.cssText = 'flex-direction:row;align-items:center;white-space:nowrap';
  // During login the actions participate in the form layout. An in-game
  // renderer failure stays below Chat, the minimap and controller controls.
  panel.style.cssText += host ? ';position:static' : ';top:50%;left:50%;transform:translate(-50%,-50%);z-index:1';
  const link = reportLink();
  link.tabIndex = 0;
  link.style.color = 'inherit';
  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'gp-button';
  close.dataset.padBack = '';
  close.textContent = 'Dismiss';
  close.setAttribute('aria-label','Dismiss diagnostics');
  close.style.marginLeft = '.75em';
  close.addEventListener('click',dismissDiagnostics);
  panel.append(link,close);
  notice = panel;
  (host ?? document.body).appendChild(panel);
  if (login) {
    login.classList.add('has-report');
    panel.scrollIntoView?.({block:'nearest'});
  }
}

export function enableDiagnosticsDownload(onChange?: () => void): void {
  enabled = true;
  changed = onChange;
  if (pendingFailure) showFailure();
}
