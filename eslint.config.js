import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import reactHooks from 'eslint-plugin-react-hooks';
import prettier from 'eslint-config-prettier';

export default tseslint.config(
  {
    ignores: [
      'dist/**',
      'node_modules/**',
      'worker-configuration.d.ts',
      'dev-dist/**',
      '.wrangler/**',
      '*.timestamp-*.mjs',
      // Claude Code's worktrees: other checkouts of this repository.
      '.claude/**',
      // Local output git ignores too (`npm run a11y -- --shots shots.local/…`).
      '*.local/**',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.strict,
  reactHooks.configs['recommended-latest'],
  {
    rules: {
      '@typescript-eslint/no-explicit-any': 'error',
    },
  },
  {
    // Plain JS/Node scripts (icon builder, smoke) — no TS rules.
    files: ['scripts/**/*.mjs', '*.config.js'],
    languageOptions: {
      globals: {
        console: 'readonly',
        process: 'readonly',
        fetch: 'readonly',
        URL: 'readonly',
        setTimeout: 'readonly',
        Buffer: 'readonly',
      },
    },
    rules: {
      '@typescript-eslint/no-require-imports': 'off',
    },
  },
  // Must stay last so Prettier owns formatting concerns.
  prettier,
);
