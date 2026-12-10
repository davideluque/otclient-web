import js from '@eslint/js';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  js.configs.recommended,
  ...tseslint.configs.recommended,
  { ignores: ['dist/', 'dist-tv/'] },
  {
    // Version-specific wire code stays behind the GameProtocol interface;
    // only src/lib/net/ (and tests of the 7.6 implementation) may import it.
    files: ['src/**/*.ts'],
    ignores: ['src/lib/net/**', 'src/__tests__/**'],
    rules: {
      'no-restricted-imports': ['error', {
        patterns: [{
          regex: '(^|/)net/7\\.6(/|$)',
          message: 'Import from src/lib/net/createProtocol or the GameProtocol interface, not net/7.6 directly.',
        }],
      }],
    },
  },
);
