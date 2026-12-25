// The scene server's RSA key: made on first use, shared by every build to compare.
import { fileURLToPath } from 'node:url';
export const PERF_KEY = fileURLToPath(new URL('../node_modules/.cache/otclient-perf/key.json', import.meta.url));
process.env.MOCK_RSA_KEY_FILE ??= PERF_KEY;
