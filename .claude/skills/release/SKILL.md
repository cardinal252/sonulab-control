---
name: release
description: Cut a release of StompStation Control: /release <version> (for example /release 0.9.3). Runs the full test and quality audit, checks for bugs and leaks, updates the changelog and README, bumps the version in a pull request, then tags the merge commit. Only run when the user types /release.
disable-model-invocation: true
---

# /release <version>

`$ARGUMENTS` is the new version, `X.Y.Z` without the `v`. If it is missing, not semver, or not greater than the latest tag (`git tag --sort=-v:refname | head -1`), stop and say so.

Read `CLAUDE.md` first and follow its rules (never print the licence key, `key`, `pwd`, `wifi` values or the full device id; several sessions can share this checkout). `main` is protected: it changes only through a pull request, and the PR's checks (`ci`, `coverage-and-e2e`, `quality`) run there, not again on the push to `main`. The user typing `/release` authorises the release branch, its pull request and the tag in this skill, nothing else; never merge the PR yourself. Do not force-push, skip hooks or amend published commits. Stop at the first failing gate, report it, and leave the tag uncreated.

## 1. Preflight
- `git status`, current branch, `git fetch`. Files that are not yours (other sessions) stay untouched and unstaged; say which. Work from a branch cut from `origin/main` (a fresh worktree if the checkout is on another branch or has other sessions' files); if `main` is not an ancestor of `HEAD`, stop.
- Note the previous tag; the release range is `<prev-tag>..HEAD`.

## 2. Pending work
- Feature work reaches `main` through its own pull request before a release. If this session has uncommitted work that belongs in the release, tell the user it needs its own PR first; the release PR carries only the version, changelog and docs. Do not commit secrets, `traces/`, or `.env`-style files.

## 3. Audit (all must pass)
Run in this order; fix real failures (re-run after each fix) rather than loosening a test:
```bash
cargo fmt --all -- --check
cargo clippy --workspace --all-targets -- -D warnings
cargo test --workspace
(cd app/src-tauri && cargo test)
cd app && pnpm design:check && pnpm check && pnpm test && pnpm build
E2E_SLOWMO=0 pnpm exec playwright test        # all projects
cd .. && tools/semgrep.sh                      # if semgrep is installed; otherwise say it was skipped
cargo audit                                    # if installed; known accepted advisories are listed in the repo, report new ones
```
Unit tests audit: look at the tests touching `<prev-tag>..HEAD`; every new or changed behaviour needs a test (unit, component or e2e), and no test was deleted, skipped (`it.skip`, `#[ignore]` outside the existing real-pedal ones) or weakened to pass. Add missing ones.

## 4. Bug and leak review of the diff
Read `git diff <prev-tag>..HEAD` (not the whole repo) and look for: panics and `unwrap` on device data, unchecked indexing, write paths that bypass `hardware_write_allowed` or the UI mirror in `app/src/lib/policy.ts` (the two must agree), secrets in logs or tests, timers/intervals/listeners/`setTimeout`s not cleared on destroy or disconnect, Svelte `$effect`s without cleanup, unbounded caches or arrays, event listeners added in `onMount` without removal, Tauri tasks or threads left running after disconnect, i18n keys missing in any of the seven languages. For heavier checks use a subagent on the diff. Fix what is real; list what you chose not to fix.
Confirm new hardware writes have an entry in `docs/write-policy.md` saying how they were tested, and say plainly what is unverified (real pedal, Windows/Linux, BLE, iPad, Android device).

## 5. Docs and version
- `CHANGELOG.md`: move `Unreleased` under `## <version> - <today>` (leave an empty `## Unreleased` above only if the file has used one before), covering every user-visible change in the range, plain wording, unverified items marked.
- `README.md`: replace the "New in" / "Coming in the next release" section for this version with the user-visible highlights (short bullets, link to the guide page).
- Check `docs/guide/*`, `docs/guide/limits.md`, `docs/release-checklist.md` and `docs/ui-conventions.md` mention each new feature and its unverified parts.
- Version: set `<version>` in `Cargo.toml` (`[workspace.package]`), `app/package.json`, `app/src-tauri/tauri.conf.json`; refresh `Cargo.lock` with `cargo check --workspace` (and in `app/src-tauri`). All three must equal the tag.
- Re-run the quick gates (`cargo fmt --check`, `pnpm check`, `pnpm test`) and commit on a `release-<version>` branch as `<version>: <short summary>` (end the message with the attribution line the conversation gives).

## 6. Pull request
- `git push -u origin release-<version>` and open a PR to `main` titled `<version>: version bump and changelog`, with the audit result and the unverified list in the body. Its checks run on the PR (`gh pr checks`; wait in the background with Monitor, do not sleep-poll). If one fails: read `gh run view --log-failed`, fix, commit, push. After two failed attempts, stop and ask.
- The user merges it. Never merge it, and never push to `main`.

## 7. Tag
- After the user says it is merged: `git fetch`, confirm `origin/main` is the merge commit and that the three version files equal `<version>`. The PR's checks were the CI for it (a push to `main` is not built again, except the coverage badge job); check `gh pr checks <n>` were green. Then `git tag -a v<version> -m "<version>" <merge-sha>` and `git push origin v<version>`. The tag must equal the version in the three files (`release.yml` fails otherwise).
- Report: the tag, the commit, what the audit covered and found, what you fixed, and what stays unverified. The release workflow builds a draft release and its last job (`publish`) publishes it when every build succeeded; if a build failed it stays a draft for the user (see `docs/release-checklist.md`, Updates). Never publish a release by hand yourself.
