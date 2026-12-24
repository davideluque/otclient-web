// Throwaway RSA key for the 8.60 mock server, generated once per Playwright
// run and never committed. The private JWK goes to a temp file the mock reads
// (MOCK_RSA_KEY_FILE); the public modulus goes to Vite (VITE_RSA_MODULUS).
// Playwright workers re-import the config with the runner's environment, so
// they reuse the runner's key instead of generating a new one.
import { generateKeyPairSync } from 'node:crypto';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

function modulusOf(jwk) {
  return '0x' + Buffer.from(jwk.n, 'base64url').toString('hex');
}

export function writeRsaKey(file) {
  const jwk = generateKeyPairSync('rsa', { modulusLength: 1024, publicExponent: 65537 }).privateKey.export({ format: 'jwk' });
  writeFileSync(file, JSON.stringify(jwk), { mode: 0o600 });
  return jwk;
}

export function mockRsaKey() {
  const existing = process.env.MOCK_RSA_KEY_FILE;
  if (existing) {
    return { file: existing, modulus: modulusOf(JSON.parse(readFileSync(existing, 'utf8'))) };
  }
  const file = join(mkdtempSync(join(tmpdir(), 'otclient-mock-rsa-')), 'key.json');
  const jwk = writeRsaKey(file);
  process.env.MOCK_RSA_KEY_FILE = file;
  return { file, modulus: modulusOf(jwk) };
}
