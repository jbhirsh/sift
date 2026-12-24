import eslint from '@eslint/js';
import tseslint from 'typescript-eslint';
import reactHooks from 'eslint-plugin-react-hooks';
import eslintComments from '@eslint-community/eslint-plugin-eslint-comments';
import jsdoc from 'eslint-plugin-jsdoc';
import prettier from 'eslint-config-prettier/flat';

// Fails a type-coverage ignore comment, saying how to type the value instead.
const noTypeCoverageIgnore = {
  meta: {
    type: 'problem',
    schema: [],
    messages: {
      ignore:
        'type-coverage ignore comments are not allowed: give the value its type where it enters ' +
        '(const x: unknown = JSON.parse(...), then narrow it; a process.env key goes in ' +
        'src/types/env.d.ts).',
    },
  },
  create(context) {
    return {
      Program() {
        for (const comment of context.sourceCode.getAllComments()) {
          if (/type-coverage:ignore/i.test(comment.value)) {
            context.report({ loc: comment.loc, messageId: 'ignore' });
          }
        }
      },
    };
  },
};

export default tseslint.config(
  {
    ignores: [
      'node_modules/',
      'ios/',
      'android/',
      '.expo/',
      '*.config.js',
      '.dependency-cruiser.cjs',
      // Generated: test and mutation reports, a leftover Stryker sandbox, builds.
      'coverage/',
      'reports/',
      '.stryker-tmp/',
      'build/',
      'dist/',
      // Other checkouts of this repo (agent worktrees): jest.config.js skips
      // them too, and their own tsconfig would confuse the type-aware rules.
      '.claude/',
    ],
  },
  eslint.configs.recommended,
  ...tseslint.configs.strict,
  {
    files: ['**/*.{ts,tsx}'],
    plugins: {
      'react-hooks': reactHooks,
      '@eslint-community/eslint-comments': eslintComments,
    },
    rules: {
      ...reactHooks.configs.recommended.rules,
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      // Lint errors are fixed, never suppressed, so inline eslint control comments are banned. The
      // escape hatch is a file-scoped override here. ts-ignore/ts-nocheck are blocked by
      // ban-ts-comment.
      '@eslint-community/eslint-comments/no-use': 'error',
    },
  },
  {
    // With type-coverage at 100%, its ignore comments would hide `any` unseen. A must-skip
    // generated file goes in typeCoverage.ignoreFiles, with its reason in "//typeCoverage".
    files: ['**/*.{ts,tsx}'],
    plugins: { local: { rules: { 'no-type-coverage-ignore': noTypeCoverageIgnore } } },
    rules: { 'local/no-type-coverage-ignore': 'error' },
  },
  {
    // Icons come from expo-symbols, @expo/vector-icons the only fallback. Rejects package imports
    // naming "icon" and common icon libraries. Local files are exempt.
    files: ['**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: [
                '*icon*',
                'lucide-react-native',
                '@fortawesome/*',
                'phosphor-react-native',
                'react-native-feather',
                '!@expo/vector-icons',
                '!@expo/vector-icons/**',
                '!./**',
                '!../**',
              ],
              caseSensitive: false,
              message: 'Use expo-symbols (SymbolView), or @expo/vector-icons as the fallback; no other icon package.',
            },
          ],
        },
      ],
    },
  },
  {
    // Colors come from the theme, never literals: a hard-coded rgba was near-invisible in dark mode
    // (#136). Add each file once it's clean.
    files: ['src/screens/SiftScreen.tsx', 'src/screens/SettingsScreen.tsx'],
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector: 'Literal[value=/^(#[0-9a-fA-F]{3,8}|rgba?\\()/]',
          message: 'Use a theme color (useTheme().colors or COLORS), not a color literal.',
        },
        {
          selector: 'TemplateElement[value.raw=/(#[0-9a-fA-F]{3,8}|rgba?\\()/]',
          message: 'Use a theme color (useTheme().colors or COLORS), not a color literal.',
        },
      ],
    },
  },
  {
    // RNTL 14 made render, renderHook, rerender, unmount, fireEvent.* and act
    // async, and a missed `await` leaves a test that passes without checking
    // anything. no-floating-promises catches every un-awaited
    // promise, those included, so it needs type information for the tests.
    files: ['__tests__/**/*.{ts,tsx}'],
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      '@typescript-eslint/no-floating-promises': 'error',
    },
  },
  {
    // These three files `require()` the iOS-only MusicKit module at call time inside try/catch,
    // falling back to the mock where unlinked. A static import would be eager and break that.
    // Deliberate, not a lint workaround.
    files: ['src/hooks/useResolvedArtwork.ts', 'src/services/index.ts', 'src/services/AppleMusicProvider.ts'],
    rules: {
      '@typescript-eslint/no-require-imports': 'off',
    },
  },
  {
    files: ['__tests__/**/*.{ts,tsx}'],
    rules: {
      '@typescript-eslint/no-require-imports': 'off',
    },
  },
  {
    // Jest manual mocks are CommonJS modules evaluated in the Jest runtime.
    files: ['__mocks__/**/*.js'],
    languageOptions: {
      sourceType: 'commonjs',
      globals: {
        jest: 'readonly',
        module: 'writable',
        require: 'readonly',
      },
    },
  },
  {
    // JSDoc must be right where it exists, not required. Wrong @param names, unknown tags or
    // redundant types error. Rules demanding comments, tags or descriptions are off.
    ...jsdoc.configs['flat/recommended-typescript-error'],
    files: ['**/*.{ts,tsx,js,mjs}'],
  },
  {
    files: ['**/*.{ts,tsx,js,mjs}'],
    rules: {
      'jsdoc/require-jsdoc': 'off',
      'jsdoc/require-param': 'off',
      'jsdoc/require-param-description': 'off',
      'jsdoc/require-property': 'off',
      'jsdoc/require-property-description': 'off',
      'jsdoc/require-returns': 'off',
      'jsdoc/require-returns-description': 'off',
      'jsdoc/require-yields': 'off',
      'jsdoc/require-next-type': 'off',
      'jsdoc/require-yields-type': 'off',
      'jsdoc/require-throws-type': 'off',
    },
  },
  // Last: turns off every rule that would fight Prettier's formatting
  // (.prettierrc.json), which `npm run format:check` enforces instead.
  prettier,
);
