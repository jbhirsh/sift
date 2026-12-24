module.exports = {
  preset: 'jest-expo',
  setupFilesAfterEnv: ['@testing-library/react-native/matchers', '<rootDir>/__tests__/helpers/clock.setup.ts'],
  // performance.now() follows Date.now() (helpers/clock.setup.ts), which fake
  // timers do move.
  fakeTimers: { doNotFake: ['performance'] },
  transformIgnorePatterns: [
    'node_modules/(?!((jest-)?react-native|@react-native(-community)?)|expo(nent)?|@expo(nent)?/.*|@expo-google-fonts/.*|react-navigation|@react-navigation/.*|@unimodules/.*|unimodules|sentry-expo|@sentry/.*|native-base|react-native-svg|react-native-reanimated|react-native-gesture-handler|react-native-worklets|@react-native-async-storage/async-storage|fast-check|pure-rand)',
  ],
  moduleFileExtensions: ['ts', 'tsx', 'js', 'jsx'],
  // Anchored to rootDir: the main checkout skips .claude/worktrees/; worktree runs find their
  // tests. .stryker-tmp likewise: leftover sandboxes would double suites. Stryker's own runs stay
  // unfiltered.
  testPathIgnorePatterns: [
    '/node_modules/',
    '__tests__/helpers/',
    '<rootDir>/\\.claude/worktrees/',
    '<rootDir>/\\.stryker-tmp/',
  ],
  modulePathIgnorePatterns: ['<rootDir>/\\.stryker-tmp/'],
  // Every loadable source file: untested ones count 0% and fail the per-file gate.
  collectCoverageFrom: [
    'index.ts',
    'src/**/*.{ts,tsx}',
    // The TypeScript side of the native module (the Swift is the bridge
    // check's job).
    'modules/expo-musickit/src/**/*.ts',
    // The scripts: each is one file, its command line included, that Node
    // runs as it is and the tests import.
    'scripts/*.ts',
  ],
  // Per-file coverage (like BoardGames' `perFile: true, lines: 80`): a glob key applies to each
  // file, so weak files can't hide behind strong ones. `collectCoverageFrom` picks the files.
  coverageThreshold: {
    '**/*.{ts,tsx}': {
      lines: 80,
    },
  },
};
