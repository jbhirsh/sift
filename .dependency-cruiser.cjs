/**
 * Architecture rules (dependency-cruiser): a layering violation fails the build.
 *
 * Layers, leaf to top:
 *
 *     types    → (nothing)                 type declarations
 *     utils    → types                     pure helpers
 *     theme    → types, react/react-native design tokens + ThemeContext
 *     services → types, services           providers, stores, chorus finder
 *     context  → types, utils, services    the single SiftContext reducer
 *     hooks    → context, services, utils  glue to providers
 *     components / screens                  the UI
 *
 * Forbidden: cycles, impure types or utils, lower layers reaching up. Rules the code breaks are
 * omitted.
 *
 * CommonJS (.cjs) for require(). eslint.config.mjs ignores it.
 */
module.exports = {
  forbidden: [
    {
      name: 'app-has-no-node',
      severity: 'error',
      comment:
        "The app runs in Hermes on a phone, which has none of Node's modules; only scripts/ and the tests run in Node. The tsconfig loads Node's types for those, so this rule, not the type-check, keeps them out of src/.",
      from: { path: '^src/' },
      to: { dependencyTypes: ['core'] },
    },
    {
      name: 'no-circular',
      severity: 'error',
      comment: 'Circular dependencies make modules impossible to reason about or test in isolation.',
      from: {},
      to: { circular: true },
    },
    {
      name: 'types-is-leaf',
      severity: 'error',
      comment:
        'src/types holds pure type declarations — the leaf of the graph. It may not depend on any runtime app code.',
      from: { path: '^src/types' },
      to: { path: '^src/', pathNot: '^src/types/' },
    },
    {
      name: 'utils-pure',
      severity: 'error',
      comment:
        'src/utils are pure helpers: pure logic, no device rendering. They may reach only other utils and the type layer.',
      from: { path: '^src/utils' },
      to: { path: '^src/', pathNot: '^src/(utils|types)/' },
    },
    {
      name: 'utils-framework-free',
      severity: 'error',
      comment:
        'src/utils must stay free of React and React Native so they remain directly unit-testable as plain functions.',
      from: { path: '^src/utils' },
      to: { path: '^node_modules/react' },
    },
    {
      name: 'theme-below-features',
      severity: 'error',
      comment:
        'The theme is the design-token layer the UI consumes; it must not reach up into feature code (components, screens, hooks, context, services, utils).',
      from: { path: '^src/theme' },
      to: { path: '^src/(components|screens|hooks|context|services|utils)/' },
    },
    {
      name: 'services-below-ui-and-state',
      severity: 'error',
      comment:
        'Music providers sit behind MusicProviderInterface, below the app. A service must not import UI (components/screens), the theme, hooks, or the SiftContext state layer.',
      from: { path: '^src/services' },
      to: { path: '^src/(components|screens|hooks|context|theme)/' },
    },
    {
      name: 'services-not-react',
      severity: 'error',
      comment:
        'Services are plain classes/functions implementing MusicProviderInterface, not React. They may use react-native primitives but must not import react itself.',
      from: { path: '^src/services' },
      to: { path: '^node_modules/react/' },
    },
    {
      name: 'context-below-ui',
      severity: 'error',
      comment:
        'The SiftContext reducer is the state layer under the UI. Components, screens, and hooks consume it — it must never import them back.',
      from: { path: '^src/context' },
      to: { path: '^src/(components|screens|hooks)/' },
    },
  ],
  options: {
    doNotFollow: { path: 'node_modules' },
    tsConfig: { fileName: 'tsconfig.json' },
    tsPreCompilationDeps: true,
  },
};
