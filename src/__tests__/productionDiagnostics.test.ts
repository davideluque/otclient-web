import { expect, it } from 'vitest';
import { resolve } from 'node:path';
import { build } from 'vite';

// Exercise the emitted production code. No development globals or console spies.
it('exports only bounded failure summaries from a production packet dispatcher', async () => {
  const entry = resolve('diagnostics-test-entry.js');
  const output = await build({
    configFile: false, logLevel: 'silent', mode: 'production',
    define: { 'import.meta.env.DEV': 'false' },
    plugins: [{
      name: 'diagnostics-check',
      resolveId(id) { if (id === entry) return '\0' + entry; },
      load(id) {
        if (id !== '\0' + entry) return;
        return `
          import { PacketDispatcher } from '/src/lib/net/common/PacketDispatcher';
          import { InputPacket } from '/src/lib/net/common/InputPacket';
          import { diagnosticsText } from '/src/lib/diagnostics';
          const dispatcher = new PacketDispatcher();
          for (let n = 0; n <= 100; n++) {
            dispatcher.dispatch(new InputPacket(Uint8Array.of(n, ...new TextEncoder().encode('private chat and password')).buffer));
          }
          export default diagnosticsText();
        `;
      },
    }],
    build: { write: false, lib: { entry, formats: ['es'], fileName: 'check' } },
  });
  const result = Array.isArray(output) ? output[0] : output;
  if (!('output' in result)) throw Error('Expected generated bundle');
  const code = result.output[0].code;
  const report = await import(/* @vite-ignore */ 'data:text/javascript;base64,' + Buffer.from(code).toString('base64'));
  const entries = JSON.parse(report.default);
  expect(entries).toHaveLength(64);
  expect(entries[0].message).toBe('Unhandled opcode 0x25');
  expect(entries[63]).toEqual({ level: 'warn', message: 'Unhandled opcode 0x64', time: expect.any(String) });
  expect(report.default).not.toContain('private');
});

