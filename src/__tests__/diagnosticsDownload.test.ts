// @vitest-environment happy-dom
import {beforeEach, expect, it, vi} from 'vitest';

beforeEach(() => {document.body.replaceChildren(); vi.resetModules();});

it('records warnings without displaying a persistent download link',async () => {
  const diagnostics = await import('../lib/diagnostics');
  diagnostics.enableDiagnosticsDownload();
  diagnostics.recordUnhandledOpcode(250);
  expect(JSON.parse(diagnostics.diagnosticsText())[0].message).toBe('Unhandled opcode 0xfa');
  expect(document.querySelector('a[download]')).toBeNull();
});

it.each(['Connection unavailable', 'Account login refused', 'Game login refused', 'Packet send failed'] as const)('records "%s" without offering a report', async (failure) => {
  const diagnostics = await import('../lib/diagnostics');
  diagnostics.recordFailure(failure);
  diagnostics.enableDiagnosticsDownload();
  diagnostics.recordFailure(failure);
  expect(document.querySelector('[data-diagnostic-report]')).toBeNull();
  expect(diagnostics.diagnosticsCount()).toBe(2);
});

it('can dismiss a failed start and clears the notice after recovery',async () => {
  const diagnostics = await import('../lib/diagnostics');
  diagnostics.enableDiagnosticsDownload();
  diagnostics.recordFailure('Asset loading failed');
  expect(document.querySelector('a[download]')).not.toBeNull();
  const dismiss = document.querySelector<HTMLButtonElement>('[aria-label="Dismiss diagnostics"]');
  expect(dismiss).not.toBeNull();
  dismiss!.click();
  expect(document.querySelector('a[download]')).toBeNull();
  diagnostics.recordFailure('Game renderer failed to start');
  expect(document.querySelector('a[download]')).not.toBeNull();
  diagnostics.dismissDiagnostics();
  expect(document.querySelector('a[download]')).toBeNull();
  expect(JSON.parse(diagnostics.diagnosticsText())).toHaveLength(2);
});
