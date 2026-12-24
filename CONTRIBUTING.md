# Contributing

## Setup

Node 24, as CI uses; the scripts need at least 22.18, as Node runs them as TypeScript. Xcode 26.4
or later for a native iOS build (Expo SDK 58 needs it). Expo comes with the project: use
`npx expo`, with no global CLI.

```bash
git clone https://github.com/jbhirsh/sift.git
cd sift
npm install                  # also points core.hooksPath at .githooks/
cp .env.example .env.local   # optional: a Sentry DSN; the app runs without one
npx expo run:ios             # the first build, which compiles the native MusicKit module
npx expo start               # later launches
```

Configuration lives in environment variables ([`.env.example`](.env.example) says what each is
for). Expo inlines `EXPO_PUBLIC_*` values into the bundle at build time; real secrets go in the
gitignored `.env.local`. Without the native module (Expo Go, the E2E build, CI) the app runs on an
in-memory mock library.

## Commands

| Command                                     | What it does                                                                                 |
| ------------------------------------------- | -------------------------------------------------------------------------------------------- |
| `npm start` / `npm run ios`                 | the Expo dev server / a build run on iOS (compiles the native module)                        |
| `make test` / `make test-coverage`          | Jest unit tests / with the per-file 80% coverage gate                                        |
| `make lint`                                 | ESLint over the whole repo, then the native bridge check (`npm run bridge`)                  |
| `make format`                               | Prettier rewrites the tree (CI only checks it)                                               |
| `make typecheck` / `npm run typecov`        | TypeScript 7 / type coverage at 100% (`npm run typecov:strict` also counts `as` casts)       |
| `npm run depcruise`                         | the import layering rules (`.dependency-cruiser.cjs`)                                        |
| `make check`                                | the unit job's lint, format check, typecheck, type coverage, depcruise, bridge check and tests with coverage. It leaves out the commit, pins, writing, autofix-trigger, unmeasured, Expo Doctor and audit steps |
| `make build-e2e`, then `make test-e2e`      | the E2E simulator build, then the Maestro suite on a booted simulator                        |
| `make test-mutation`                        | Stryker over the whole mutation scope (slow; `npx stryker run --mutate <file>` while iterating) |
| `make doctor`                               | Expo Doctor (needs the network; CI runs it as advice)                                        |
| `npx knip` / `npm run jscpd`                | what the weekly audit reports: dead code / duplicated code                                   |
| `npm run pr-gifs -- <PR> --out <dir>`       | a PR's before/after GIFs into a folder, unattached. CI attaches the GIFs of flows a PR changes in `e2e/gifs/` |

The git hooks:

- on commit: lint, Prettier on the staged files, the type-check, the layering rules and the native
  bridge check;
- on push: the unit tests under coverage, but not for a push of only the `screenshots` branch.

Both do nothing when `$CI` is set; CI re-runs everything.

## Tests

| Layer    | What it tests                                   | Where it runs                                                                    |
| -------- | ----------------------------------------------- | -------------------------------------------------------------------------------- |
| Unit     | reducers, services, hooks, utils and components | Jest and React Native Testing Library, on push and in CI; 80% of lines per file  |
| E2E      | whole flows on the iOS Simulator                | Maestro flows in `.maestro/`, on every PR that can affect the app                |
| Mutation | how much the unit tests check                   | Stryker over each PR's changed lines, and a monthly full sweep                   |

CI also runs Xcode's accessibility audit on Setup, Sift, Settings and Done in light and dark. It
runs on the E2E job's Mac, after the flows, and its results are the `a11y-audit` artifact. CI takes
screenshots of the main screens too, which visual review compares with main's.

**When a simulator job fails or flakes,** its run summary gives the verdict and what needs
attention. That is failed or re-run flows, flaky ones, and steps and flows slower than usual. It
links to the job's report, which holds:

- every step and flow beside the job's recent runs;
- the machine's CPU across the job;
- its notes:
  - the simulator, runner image, Xcode, Maestro and the warm-up;
  - whether the simulator booted from the settled snapshot;
  - apsd and the busiest processes after setup.

Read the report before the logs. The E2E job's `maestro-results` artifact then holds:

- `trace.txt`, the app's trace (E2E build only):
  - every touch, with where it landed and how late JavaScript saw it;
  - every screen and sheet: when it started rendering, when React committed it, when it was up;
  - every app action, each decision-guard check and any JavaScript stall;
- Maestro's log, each command's result and the view hierarchy at the failure (`suite-debug/`);
- the system log for the app (`app-log.txt`);
- the machine's load: `machine-load.txt` (the busiest processes every 10 s), `machine-memory.txt`,
  `machine-disk.txt`;
- the screenshots.

**Visual changes** (`visual-review.yml`, from jbhirsh/ci) compares a PR's screenshots with main's
of the PR's base. It puts the before/after table in the PR's description. A changed screen fails
the check until the owner ticks "Screens approved" in the PR's Checklist. A bot's PR has no box: it
fails while auto-merge is on, and a person merges it.

A screen that wasn't taken is a flow that stopped. The `ios-screenshots` artifact holds Maestro's
logs and the app's trace. Read them as for a failed E2E flow.

## Required checks

The `main` branch rule requires these jobs by name, and each reports on every PR:

| Check                         | Workflow           | What it runs                                                                                                       |
| ----------------------------- | ------------------ | ------------------------------------------------------------------------------------------------------------------ |
| `Lint, Typecheck & Unit Test` | `ci.yml`           | commit messages, pins, writing, autofix triggers, lint, Prettier, typecheck, type coverage, layering and the native bridge. Then Jest with coverage, unmeasured source files and `npm audit --omit=dev` (critical) |
| `Build iOS simulator app`     | `ci.yml`           | the E2E app. It is the native code's compile gate when a PR changes native files. Otherwise it is built when it isn't cached |
| `E2E Tests (Maestro)`         | `ci.yml`           | the Maestro suite on the Simulator, then the accessibility audit on the same Mac                                   |
| `Accessibility audit`         | `ci.yml`           | what Xcode's accessibility audit found, reported from the E2E job                                                  |
| `Mutation Tests (Stryker)`    | `mutation.yml`     | mutation testing of the lines a PR changed                                                                         |
| `Claude Review`               | `claude-review.yml` | jbhirsh/ci's AI review; this repo's guide is `.github/claude-review.md`                                           |
| `Description Check`           | `pr-description.yml` | the PR's description in the shared shape (headings, the goal's issue, each change's commit, Revisions naming the head) |
| `Visual changes`              | `pr-screens.yml`, `visual-review.yml` | a status, not a job. A changed screen fails it until the owner ticks "Screens approved". A bot's PR fails only while auto-merge is on |
| `Gitleaks`, `Semgrep`         | `code-security.yml` | gitleaks and Semgrep's free CLI, also swept weekly (rows `Code Security / Gitleaks` and `Code Security / Semgrep`) |

`Screenshots and GIFs` makes pictures and never gates. The CI tooling is shared with
fog-and-frontier and BoardGames from [jbhirsh/ci](https://github.com/jbhirsh/ci), run from its
`main`. This repo's settings for each tool are its key in `.github/ci.json`. Dependabot's npm PRs
merge themselves once every required check is green.

## PR GIFs

CI's `Screenshots and GIFs` job records only the GIF flows a PR changes: a `.yaml` added or
edited in `e2e/gifs/`. For a change in `src/` alone that moves something:

- edit the flow that shows it (a comment is enough), and its GIFs attach on their own; or
- record every flow by hand and make the GIFs on your machine (needs `ffmpeg`):

  ```sh
  gh workflow run ci.yml --ref <the PR's branch> -f gifs_only=true
  npm run pr-gifs -- <PR> --after-run <that run's id> --out <dir>
  ```

## Visual review

`Visual changes` (`visual-review.yml`) is a required check. `BOT_PR_TOKEN` (One-time setup) needs
Issues read and write for it too, beside Contents and Pull requests. It posts a mockup's pictures
on the mockup's issue.

## Deployment

Every merge to `main` runs `preview-deploy.yml`. JavaScript-only changes ship as an EAS Update. The
installed preview build downloads it on launch and runs it from its next cold launch. For that,
swipe Sift away and reopen it.

A change to native code (anything in the native fingerprint) builds a new preview app instead. It
builds on a GitHub macOS runner rather than with EAS's monthly cloud builds. It is uploaded to EAS
and installed from its link on expo.dev.

Preview builds install only on registered iPhones:

1. Register one with `npx eas-cli device:create`: open its link in Safari on the phone and install
   the profile.
2. Run Preview deploy from the Actions tab with "Build a new preview app" ticked. The new build's
   ad hoc provisioning profile then includes the phone.

The phone also needs Developer Mode on (Settings, Privacy & Security), which iOS asks for on the
first launch.

## One-time setup

- **Actions secrets:** `EXPO_TOKEN` (EAS builds and updates), `SENTRY_AUTH_TOKEN` (source maps) and
  `BOT_PR_TOKEN`. Bots' PRs get no Actions secrets, so the simulator app builds without an Expo or
  Apple login on them (`scripts/build-simulator-app.sh`).
- **`BOT_PR_TOKEN`** is a fine-grained token for this repository. It has Contents and Pull requests
  read and write and Actions read, and no Workflows permission. It is for:
  - Claude autofix, which pushes its fixes and runs `gh` with it, so its pushes start the PR's
    workflows. Actions read is for the failed runs' logs;
  - the README screenshot bot, which opens its PR with it. A PR the default Actions token opens
    starts no workflows, so its required checks would never report;
  - PR GIFs attach (`pr-gif-attach.yml`), and PR GIFs (`pr-gif.yml`) run by hand, to attach GIFs.
    GitHub refuses the Actions token for attachments.
- **Claude Review and autofix** run on the Agent SDK. They sign in to the API by workload identity
  federation. The workflows pass the IDs of a rule in the Anthropic Console (Workload identity).
  The IDs aren't secret. Claude Review uses the API only as a backup, after the subscription token
  (next bullet).
- **`CLAUDE_CODE_OAUTH_TOKEN`** is the owner's Claude subscription token, from
  `claude setup-token`. Keep it as an Actions secret and as a Dependabot secret. Dependabot's PRs
  see only Dependabot secrets. Each Claude Review pass signs in with it first. A pass stopped at
  its limit, or whose token is refused, runs once more on the API. Without it, every pass runs on
  the API alone (jbhirsh/ci#57).
- **The `main` branch rule:** it requires the checks above, Claude Review included, and resolved
  review threads. A bot PR merges as soon as the rule lets it. So a check missing from the rule
  doesn't gate it.
- **Pages:** Settings, Pages: Deploy from a branch, `job-reports`, `/ (root)`, for each simulator
  job's report. `job-reports.yml` publishes them when CI finishes, so a PR's checks list shows no
  row for it.
- **ShazamKit:** Start at chorus falls back to ShazamKit, which needs the ShazamKit App Service on
  the App ID. Turn it on in Apple Developer: Identifiers, `com.jessicahirsh.sift`, App Services.
  Without it the setting still works, from lyrics and the estimate.
- **The shared Claude rules:** sessions read them from jbhirsh/ci. On your own computer, link them
  once as its `CONTRIBUTING.md` says ("The shared Claude rules").
- **Blame:** `git config blame.ignoreRevsFile .git-blame-ignore-revs`, so local blame skips the
  one-time reformat (GitHub's blame already does).

## The app icon

`ios.icon` in `app.json` takes three pictures:

- `assets/icon.png`: light, on Setup's dark purple;
- `icon-dark.png`: no background, as iOS adds its own;
- `icon-tinted.png`: grayscale on black, as iOS tints it.

The launch screen shows `splash-icon.png` (the light icon as a rounded tile) on Setup's light or
dark purple.

Each PNG is its same-named SVG in `assets/icon-source/`, rendered at 1024x1024 (with headless
Chromium, say). The dark icon and the tile have a transparent background. A new PNG is a native
change: it ships in a new build, not an EAS Update.
