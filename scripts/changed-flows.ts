// The GIF flows a PR changes. CI records only those (jbhirsh/ci#89), as each
// takes about 90 s of a Mac. Run on a PR's merge commit, two commits deep, it
// prints their names, space-separated, for take-gifs.sh.
//
// A flow is a plainly named .yaml file directly in e2e/gifs, as jbhirsh/ci's
// GIF tool has it (gif/scenario.ts, gif/workflow.ts).
import { execFileSync } from 'node:child_process';

const FOLDER = 'e2e/gifs/';

/** The flows' names among the changed `files` (paths from the repository's root), each once, sorted. */
export function changedFlows(files: readonly string[]): string[] {
  const names = files
    .filter((file) => file.startsWith(FOLDER) && file.endsWith('.yaml'))
    .map((file) => file.slice(FOLDER.length, -'.yaml'.length))
    .filter((name) => /^\w[\w.-]*$/.test(name) && !name.includes('--'));
  return [...new Set(names)].sort();
}

/** The files the checked-out merge commit adds, changes or renames in e2e/gifs, against its base. */
function changedFiles(): string[] {
  const args = ['diff', '--name-only', '--diff-filter=AMR', 'HEAD^1', 'HEAD', '--', FOLDER];
  return execFileSync('git', args, { encoding: 'utf8' }).split('\n').filter(Boolean);
}

/** Prints the changed flows' names on one line. */
export function main(files: () => readonly string[] = changedFiles, say: (line: string) => void = console.log): void {
  say(changedFlows(files()).join(' '));
}

if (import.meta.main) main();
