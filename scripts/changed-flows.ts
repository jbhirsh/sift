// The GIF flows a PR changes, which CI's Screenshots and GIFs job records
// and no others (jbhirsh/ci#89): recording takes about 90 s of a Mac a
// flow, and only a changed flow's video is attached to the PR
// (pr-gif-attach.yml). Run on a PR's merge commit, two commits deep, it
// prints the flows' names, space-separated, for scripts/take-gifs.sh, or an
// empty line when the PR changes none.
//
// A flow is what jbhirsh/ci's GIF tool takes for one (gif/scenario.ts
// isScenarioFile, gif/workflow.ts changedScenarios): a .yaml file directly
// in e2e/gifs, added, changed or renamed, with a name plain enough to pass
// on as an argument and a marker.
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
