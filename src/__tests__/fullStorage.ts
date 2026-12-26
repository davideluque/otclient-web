import { vi } from 'vitest';

/** Runs `during` while saving fails for these keys. A spy on Storage does not do it: happy-dom keeps the real method after its first use. */
export function whileFull(full: (key: string) => boolean, during: () => void): void {
  const real = localStorage;
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => real.getItem(key), removeItem: (key: string) => real.removeItem(key),
    setItem(key: string, value: string) { if (full(key)) throw new DOMException('full', 'QuotaExceededError'); real.setItem(key, value); },
  });
  try { during(); } finally { vi.stubGlobal('localStorage', real); }
}
