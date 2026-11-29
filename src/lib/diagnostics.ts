// Only fixed descriptions and one validated opcode byte may enter this buffer.
type Failure = 'Missing XTEA key' | 'Packet send failed' | 'Malformed packet dropped'
  | 'Game renderer failed to start' | 'Map expansion failed' | 'Asset loading failed'
  | 'Sprite atlas build failed' | 'Game login refused';
type Entry = { level: 'warn' | 'error'; message: string; time: string };
const entries: Entry[] = [];
let onFirstFailure: (() => void) | undefined;

function append(level: Entry['level'], message: string): void {
  if (entries.length === 64) entries.shift();
  entries.push({ level, message, time: new Date().toISOString() });
  if (entries.length === 1) onFirstFailure?.();
}

export function recordFailure(message: Failure): void {
  append('error', message);
}

export function recordUnhandledOpcode(opcode: number): void {
  if (Number.isInteger(opcode) && opcode >= 0 && opcode <= 255) {
    append('warn', 'Unhandled opcode 0x' + opcode.toString(16).padStart(2, '0'));
  }
}

export function diagnosticsText(): string {
  return JSON.stringify(entries, null, 2);
}

// Available even when startup failed before the game menu could be mounted.
export function enableDiagnosticsDownload(): void {
  const show = () => {
    const link = document.createElement('a');
    link.textContent = 'Save diagnostics';
    link.download = 'otclient-diagnostics.json';
    link.href = 'data:application/json,[]';
    link.style.cssText = 'position:fixed;bottom:1rem;left:1rem;z-index:150;background:#222;color:white;padding:.4em .7em';
    link.addEventListener('click', () => {
      link.href = 'data:application/json;charset=utf-8,' + encodeURIComponent(diagnosticsText());
    });
    document.body.appendChild(link);
  };
  onFirstFailure = show;
  if (entries.length) show();
}

