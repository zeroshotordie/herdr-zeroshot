# Contributing

A security problem does not go in an issue or a pull request. Report it the private way described in [SECURITY.md](SECURITY.md).

## Run the checks

The mod has no dependencies and no build step. Node is needed only to check it: version 22 or newer for the tests, 24 or newer for everything.

```bash
npm ci            # two dev tools at exact versions; install scripts are switched off
npm run verify    # every check below that needs no network; the last one, the seeded-bug replay, takes longest
```

| Command | What it checks |
|---|---|
| `npm test` | The test suite. Needs nothing installed. |
| `npm run test:parity` | The suite again, with Node made to behave like Herdr's engine. |
| `npm run lint` | Formatting and lint rules (Biome). |
| `npm run typecheck` | Types, from the JSDoc comments (TypeScript, no build). |
| `npm run coverage` | The suite with a floor on how much of the mod it runs: 56% of lines, 85% of branches, 92% of functions. The figure moves by about half a point from run to run with nothing changed: each test file runs in its own process, and Node joins their results in an order that differs from run to run. Measured on 2026-12-27 over 18 runs, 17 on macOS and one on Linux: 57.72 to 57.91 of lines, 86.62 to 87.22 of branches, 93.00 of functions every time. The floors sit a point and a half under the lowest of those, so that a run with nothing changed does not fail. Node 24 or newer, and so `npm run verify` needs it too. |
| `npm run mutate` | Plants each bug listed in `tests/mutations`, one at a time, and counts how many the suite catches. The slowest check by far. `-- --area <name>` replays one file of the list. |
| `npm run lint:workflows` | The workflow files (actionlint, downloaded and checked against a pinned checksum). |
| `npm run check` | Loads the mod in Herdr. Needs Herdr installed. |
| `npm run test:engine` | Runs the mod's pure modules inside Herdr's engine. Needs Herdr installed. |

`lint` and `typecheck` compare against a recorded list (`scripts/ratchet-baseline.json`): the code that was there before these tools has findings that are being worked off. A new finding fails. When you fix one, run the command with `-- --update` to record the lower number. The modules that hold the mod's rules and talk to nothing (`*-core.js`, `catalog.js`, `router-local.js`) have no type finding, and a test fails if one is recorded for them.

## What runs where

- **On every push and pull request:** lint, types, the tests on Node 22, 24 and 26 on Linux, macOS and Windows, the engine-like run, coverage, the clean-room scan, the brand check and the workflow checks (`.github/workflows/ci.yml`). They are meant to stay fast and steady: a healthy run of each takes a few minutes at most.
- **The seeded-bug replay is not one of them**, because it still takes minutes with every core busy: 898 entries took 8 minutes on a desktop computer with 12 copies running side by side (measured 2026-12-28). For each bug it runs the tests nearest to the file first and the whole suite only when those miss it; before 1.3.0 it ran the whole suite for every bug, and 777 entries took 49 minutes. It is the last step of `npm run verify`, which the publisher runs before tagging a release. On GitHub only a person starts it: Actions, "Seeded bugs", "Run workflow", one job for each file in `tests/mutations`. No other workflow waits for it, the release included. Whether a release tag should start it is decided once it has been timed on GitHub's machines.
- **Between replays the list cannot go stale unseen:** `npm test` fails as soon as a listed bug no longer fits the code it is planted in.
- **The replay checks itself.** `tests/mutations/controls.json` holds four edits that change no behaviour: a comment, one text built from two halves, a subtraction written the other way round, and a yes-or-no asked the other way round. If the suite fails on one of them, the replay fails, because it would then be counting something other than behaviour. The test that holds each bug's text is still in the code is left out of the runs with a bug planted: planting takes that text out, so it would fail for every bug.

Every test has three minutes. One that never ends is named when they are up. On Node 22 the three minutes cover a whole test file: the file is stopped and named, and the run ends. From Node 24 they cover each test: the test is named at once, but its file may run on, and then the run ends only when you stop it or the job's own limit does. A loop that never gives the turn back is beyond this limit on Node 24 and newer.

Every run of the whole suite is counted. `tests/count-floor.json` records how many tests there are, and a run in which fewer ran fails, also when none of them failed: a run that loses tests must not be green. Raise the number when you add tests; the run tells you when it is behind. No script uses node's `--test-force-exit`: it ends a test file as soon as the tests registered so far are done, and the tests a file registers after an `await` are then never run.

## Herdr's engine is not Node

The mod runs inside Herdr, in a JavaScript engine that has no `Intl`, `TextEncoder`, `structuredClone` or `AbortController`, where `setTimeout` throws, where `Buffer` is there but is not the one Node has (it finds no text, so the mod may not use it at all), and where `obj[key] = value` throws on a plain `{}` when the key is the name of an inherited method such as `constructor`. Code that passes in Node can fail there. `tests/engine/limits.json` is the full list, read from the engine itself; the test suite scans the mod's source against it and `npm run test:parity` runs the tests under the same limits. Keep keys that come from outside in a `Map` or an `Object.create(null)`. A new module that holds rules and talks to nothing joins the list the engine run loads (`tests/engine/mod/checks`), and a new pass over the person's text joins its timed texts.

## What a change needs

- A change in behaviour comes with a test that fails without it.
- Made-up data only, in code, tests, fixtures and commit messages: no real person, account, path, hostname or key. `tests/clean-room.test.mjs` checks this.
- A finding or decision number you cite, such as RT-07 or D31, has a row in [docs/security-review.md](docs/security-review.md) or [docs/decisions.md](docs/decisions.md). A new number gets its row in the same change. The same test file checks this in every tracked file and file name.
- An address inside this repository names the current release or no version at all: no link to a commit, a comparison, a numbered pull request or issue, a workflow run, or another tag or branch. The project was published again from a single commit at 1.1.0, so nothing older is there to link to, and the change log names the earlier versions in words. The same test file checks this.
- No page and no comment names a commit by its id, as in "passes on" followed by the id: say the version, or what changed. After a start from a single commit the id points at nothing. The same test file checks this: it reads pages and other text files in full, and program files in their comments. It does not see an id inside a quoted string or in JSON data, and it does not count an action pinned in a workflow or a checksum as a commit.
- A change to what ZeroShot learns keeps the rules D38 and after in [docs/decisions.md](docs/decisions.md). Fixtures for it use invented folder names, and a made-up home path is put together from parts when the fixture loads, as `tests/fixtures/hostile-paths.mjs` does. A release that saves anything more than the last one says so in the change log and on the pages that list what is saved.
- No runtime dependency and no build step.

## How a change lands

Nobody uses GitHub's merge buttons here. Every commit in the published history carries one identity, the project's, and one time of day, midnight UTC; a merge button would stamp the commit with GitHub's name and the clock time.

So the maintainer lands your change by hand under the project's identity and credits you with a `Co-authored-by` line, using the name and address you choose in the pull request. Your pull request then shows as closed, not merged. On a pull request from outside, CI skips the two tests that check identity and date; everything else runs.

In a clone of your fork, `npm test` fails one test from the start: "Local git identity and remotes point at the publisher when they are set", because the clone's remote is your fork. Two more, both named "Published history", fail once you commit under your own name and clock time. That is expected and says nothing about your change: `npm test -- --test-skip-pattern=Published.history --test-skip-pattern=Local.git.identity` runs everything else.

Dependabot's update proposals are landed the same way.

## Releases

1. Set the version in `package.json` and `package-lock.json`, give `CHANGELOG.md` a dated section for it, and put the same tag in the README's install line and in the clone line of `docs/reference.md`. `npm test` fails while any of them disagree.
2. Run `npm run verify`. It includes the seeded-bug replay, which the release workflow does not run.
3. Tag the commit `vX.Y.Z` on `main` and push the tag.
4. The release workflow runs the checks a push gets on the tagged commit, packs the mod folder, `keys.json`, `RECIPE.md` and `LICENSE` into one archive, signs a record of the build, and publishes the release with that version's notes. In the notes, a link to a page of the repository is written out in full at the tag, because the release page is read away from the repository's folders.

To check a downloaded archive, compare it with `SHA256SUMS` from the same release, and verify the signed record with GitHub's CLI: `gh attestation verify <archive> --repo <owner>/<repository>`. To rebuild it yourself, check out the tag and run `node scripts/pack-release.mjs vX.Y.Z`. The archive is made from the commit, stored uncompressed, with the commit's time on every file, so the same commit packs to the same checksum whatever the machine's time zone.

## Versions that are updated by hand

Dependabot proposes updates for the actions in `.github/workflows` and for the two dev tools. It cannot see two other pins: the actionlint version and checksums in `scripts/actionlint.mjs`, and the zizmor version in `.github/workflows/ci.yml`.
