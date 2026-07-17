import js from '@eslint/js'
import tseslint from 'typescript-eslint'
import reactHooks from 'eslint-plugin-react-hooks'
import reactRefresh from 'eslint-plugin-react-refresh'
import prettier from 'eslint-config-prettier'
import globals from 'globals'

export default tseslint.config(
  { ignores: ['dist', 'node_modules', 'test-results', 'playwright-report'] },

  js.configs.recommended,
  ...tseslint.configs.recommended,
  // Prettier owns formatting — disable any stylistic rules that would fight it.
  prettier,

  {
    files: ['**/*.{ts,tsx}'],
    languageOptions: {
      globals: { ...globals.browser, ...globals.es2021 },
    },
    plugins: {
      'react-hooks': reactHooks,
      'react-refresh': reactRefresh,
    },
    rules: {
      // Classic hooks rules only. The plugin's full recommended set now also
      // ships React-Compiler-era rules (purity, set-state-in-effect, refs)
      // that flag long-standing patterns here (hydrate-from-storage effects,
      // Date.now() in render) — revisit if the app adopts the compiler.
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'warn',
      'react-refresh/only-export-components': ['warn', { allowConstantExport: true }],
      // Pre-existing `any`s at supplier-data and JSON boundaries; keep them
      // visible without blocking merges.
      '@typescript-eslint/no-explicit-any': 'warn',
      // The codebase leans on `_`-prefixed placeholders for intentionally
      // unused values (mirrors the backend convention).
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrors: 'none' },
      ],
    },
  },

  // Node-context files: configs and Playwright specs (run under Node, may
  // use process.env / node: imports).
  {
    files: ['e2e/**/*.ts', 'playwright.config.ts', 'vite.config.ts', 'vitest.config.ts'],
    languageOptions: {
      globals: { ...globals.node },
    },
  },

  // Vitest suites run with `globals: true` (describe/it/expect injected).
  {
    files: ['src/**/*.test.{ts,tsx}', 'src/test/**'],
    languageOptions: {
      globals: {
        ...globals.node,
        describe: 'readonly',
        it: 'readonly',
        test: 'readonly',
        expect: 'readonly',
        vi: 'readonly',
        beforeEach: 'readonly',
        afterEach: 'readonly',
        beforeAll: 'readonly',
        afterAll: 'readonly',
      },
    },
  },
)
