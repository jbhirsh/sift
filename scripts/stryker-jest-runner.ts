// Jest runner for Stryker's mutant runs: loads only test files holding a named test
// (strykerJestRunner.test.ts).
//
// --findRelatedTests loads every importing file. Needless ones took half the sweep, and growing.
//
// The pattern-less dry run records each test's file; unknown means run everything.

import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import JestRunner, { type Test, type TestRunnerOptions, type TestWatcher } from 'jest-runner';

/** Each test's full name (describe blocks and title), to the files holding a test of that name. */
export type TestFileMap = Record<string, string[]>;

/** `map` with the tests of one file's run recorded. */
export function recordTests(map: TestFileMap, testPath: string, fullNames: readonly string[]): TestFileMap {
  const next: TestFileMap = { ...map };
  for (const name of fullNames) {
    const files = next[name] ?? [];
    if (!files.includes(testPath)) next[name] = [...files, testPath];
  }
  return next;
}

/** The files holding a test whose full name `pattern` matches, as Jest matches it (case-insensitive). */
export function filesMatching(pattern: string, map: TestFileMap): Set<string> {
  const re = new RegExp(pattern, 'i');
  const files = new Set<string>();
  for (const [name, paths] of Object.entries(map)) {
    if (re.test(name)) for (const p of paths) files.add(p);
  }
  return files;
}

/**
 * Test files a run loads: all, if no pattern or no known test named; else those holding named
 * tests.
 */
export function selectTests<T extends { path: string }>(
  tests: readonly T[],
  pattern: string | null | undefined,
  map: TestFileMap,
): T[] {
  if (!pattern) return [...tests];
  const files = filesMatching(pattern, map);
  if (files.size === 0) return [...tests];
  return tests.filter((test) => files.has(test.path));
}

/** The runner's reads and writes of the saved map: Node's, handed over. */
export interface MapFiles {
  read: (file: string) => string;
  write: (file: string, text: string) => void;
  rename: (from: string, to: string) => void;
}

/** The map one runner process works from (testFileMapStore). */
export interface TestFileMapStore {
  load: (file: string) => TestFileMap;
  save: (file: string, map: TestFileMap) => void;
}

/**
 * One map per process. `load` reads the saved copy once; a missing one counts as unknown and is
 * retried. `save` writes a per-`pid` file and renames it, avoiding half reads.
 */
export function testFileMapStore(files: MapFiles, pid: number): TestFileMapStore {
  let known: TestFileMap | null = null;
  return {
    load(file) {
      if (known === null) {
        try {
          known = parseTestFileMap(files.read(file));
        } catch {
          return {}; // not saved (yet): run every file, and look again next time
        }
      }
      return known;
    },
    save(file, map) {
      known = map;
      const temp = `${file}.${pid}`;
      files.write(temp, JSON.stringify(map));
      files.rename(temp, file);
    },
  };
}

/**
 * One run. With a name pattern, runs only selectTests' files. Without (the dry run), runs all,
 * records passed files' tests (`onFilePassed` subscribes, returns unsubscribe) and saves, even on
 * failure.
 */
export async function runCovering<T extends { path: string }, R>(input: {
  tests: T[];
  pattern: string | null | undefined;
  /** The saved map, in Stryker's sandbox. */
  file: string;
  store: TestFileMapStore;
  run: (tests: T[]) => Promise<R>;
  onFilePassed: (record: (testPath: string, fullNames: string[]) => void) => () => void;
}): Promise<R> {
  const { tests, pattern, file, store, run, onFilePassed } = input;
  if (pattern) return run(selectTests(tests, pattern, store.load(file)));
  let map = store.load(file);
  const unsubscribe = onFilePassed((testPath, fullNames) => {
    map = recordTests(map, testPath, fullNames);
  });
  try {
    return await run(tests);
  } finally {
    unsubscribe();
    store.save(file, map);
  }
}

/** A saved map read back: anything not of its shape counts as nothing known. */
export function parseTestFileMap(text: string): TestFileMap {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return {};
  }
  if (!isRecord(value)) return {};
  const map: TestFileMap = {};
  for (const [name, paths] of Object.entries(value)) {
    if (isStrings(paths)) map[name] = paths;
  }
  return map;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isString(value: unknown): value is string {
  return typeof value === 'string';
}

function isStrings(value: unknown): value is string[] {
  return Array.isArray(value) && value.every(isString);
}

// The dry run saves test-to-file knowledge in the sandbox for other processes. Sandboxes are fresh
// per run. Anything unknown runs every file.
const MAP_FILE = '.stryker-test-files.json';

// The dry run's process builds the map; others read the saved copy when first needed.
const store = testFileMapStore(
  { read: (file) => readFileSync(file, 'utf8'), write: writeFileSync, rename: renameSync },
  process.pid,
);

export default class StrykerCoveringFilesRunner extends JestRunner {
  override runTests(tests: Test[], watcher: TestWatcher, options: TestRunnerOptions): Promise<void> {
    return runCovering({
      tests,
      pattern: this._globalConfig.testNamePattern,
      file: join(this._globalConfig.rootDir, MAP_FILE),
      store,
      run: (chosen) => super.runTests(chosen, watcher, options),
      onFilePassed: (record) =>
        this.on('test-file-success', ([test, result]) => {
          record(
            test.path,
            result.testResults.map((t) => t.fullName),
          );
        }),
    });
  }
}
