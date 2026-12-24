// `mutation.wiring` lists Stryker setup files: changing one runs the smoke scope, exposing broken
// setup. Every local file jest.config.js loads, and the custom runner, must be listed.

import { readFileSync } from 'node:fs';
import { matchesGlob } from 'node:path';

function isStrings(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string');
}

function wiring(): string[] {
  const ci: unknown = JSON.parse(readFileSync('.github/ci.json', 'utf8'));
  const mutation: unknown = typeof ci === 'object' && ci !== null && 'mutation' in ci ? ci.mutation : undefined;
  const list: unknown =
    typeof mutation === 'object' && mutation !== null && 'wiring' in mutation ? mutation.wiring : undefined;
  if (!isStrings(list)) throw new Error('.github/ci.json has no mutation.wiring list');
  return list;
}

const listed = (file: string) => wiring().some((glob) => matchesGlob(file, glob));

describe('mutation wiring', () => {
  it('lists every file of the repository jest.config.js loads', () => {
    // jest.config.js is CommonJS; read its setup file lists as text.
    const config = readFileSync('jest.config.js', 'utf8');
    const lists = [...config.matchAll(/setupFiles(?:AfterEnv)?:\s*\[([^\]]*)\]/g)];
    const local = lists.flatMap(([, list]) => [...list.matchAll(/'<rootDir>\/([^']+)'/g)].map(([, file]) => file));
    expect(local.length).toBeGreaterThan(0);
    for (const file of local) expect([file, listed(file)]).toEqual([file, true]);
  });

  it('lists the configs and the Jest runner Stryker uses', () => {
    for (const file of [
      'stryker.config.json',
      'jest.config.js',
      'babel.config.js',
      'package.json',
      'package-lock.json',
      'scripts/stryker-jest-runner.ts',
    ]) {
      expect([file, listed(file)]).toEqual([file, true]);
    }
  });

  it('leaves out source, tests and docs, which have their own rules', () => {
    for (const file of [
      'src/utils/sorting.ts',
      '__tests__/unit/sorting.test.ts',
      '__tests__/helpers/renderWithProviders.tsx',
      'README.md',
      'my-stryker.config.json',
    ]) {
      expect([file, listed(file)]).toEqual([file, false]);
    }
  });
});
