// `npm run pr-gifs -- <pr> [options]`: a PR's before/after GIFs via jbhirsh/ci's GIF tool
// (gif/videos.ts; settings in .github/ci.json's `gif`). CI records the e2e/gifs scenarios a PR
// changes; a gifs_only run on main records "before".
//
// This clones or fast-forwards ../ci (failed pulls use what's there), then runs its CLI with
// APP_ROOT here. CI_TOOLING_DIR uses another clone untouched.
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Fetches the GIF tool and runs it on `root` with `args` under `env`; `say` reports errors. Returns
 * its exit code, or 1 if unfetched.
 */
export function prGifs(input: {
  root: string;
  args: string[];
  env: NodeJS.ProcessEnv;
  say: (line: string) => void;
}): number {
  const { root, args, env, say } = input;
  // Expo's types make a process.env key they don't name `any`; read it as
  // what Node gives, text or nothing.
  const given = (env as Record<string, string | undefined>).CI_TOOLING_DIR;
  const tooling = given ? path.resolve(given) : path.resolve(root, '..', 'ci');
  // Runs git, its output shown; says whether it worked.
  const git = (gitArgs: string[]) => spawnSync('git', gitArgs, { stdio: 'inherit', env }).status === 0;

  if (!given) {
    if (existsSync(path.join(tooling, '.git'))) {
      if (!git(['-C', tooling, 'pull', '--ff-only', '--quiet'])) {
        say(`gif: couldn't update ${tooling}; running it as it is`);
      }
    } else if (!git(['clone', '--quiet', 'https://github.com/jbhirsh/ci', tooling])) {
      say(`gif: couldn't clone jbhirsh/ci into ${tooling}`);
      return 1;
    }
  }
  // While jbhirsh/ci has gif/cli.mjs, cli.ts alone does nothing. ci#180 deletes cli.mjs and makes
  // cli.ts the entry. Then run only cli.ts, and name it below.
  const mjs = path.join(tooling, 'gif', 'cli.mjs');
  const cli = existsSync(mjs) ? mjs : path.join(tooling, 'gif', 'cli.ts');
  if (!existsSync(cli)) {
    say(`gif: ${mjs} isn't there: is ${tooling} a clone of jbhirsh/ci?`);
    return 1;
  }
  const result = spawnSync(process.execPath, [cli, ...args], {
    stdio: 'inherit',
    env: { ...env, APP_ROOT: root },
  });
  return result.status ?? 1;
}

/** The command line: prGifs() on this checkout, with Node's arguments and environment. */
export function main(args = process.argv.slice(2), env = process.env): void {
  process.exitCode = prGifs({
    root: path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'),
    args,
    env,
    say: (line) => process.stderr.write(`${line}\n`),
  });
}

if (import.meta.main) main();
