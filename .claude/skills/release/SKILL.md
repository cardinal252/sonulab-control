---
name: release
description: Cut a release of StompStation Control: /release <version> (for example /release 0.9.3). Commits pending work, runs the full test and quality audit, checks for bugs and leaks, updates the changelog and README, bumps the version, waits for CI, then pushes the tag. Only run when the user types /release.
disable-model-invocation: true
---

# /release <version>

`$ARGUMENTS` is the new version, `X.Y.Z` without the `v`. If it is missing, not semver, or not greater than the latest tag (`git tag --sort=-v:refname | head -1`), stop and say so.

Read `CLAUDE.md` first and follow its rules (never print the licence key, `key`, `pwd`, `wifi` values or the full device id; several sessions can share this checkout). The user typing `/release` authorises the commits, the push to `main` and the tag in this skill, nothing else. Do not force-push, skip hooks or amend published commits. Stop at the first failing gate, report it, and leave the tag uncreated.

## 1. Preflight
- `git status`, current branch, `git fetch`. Files that are not yours (other sessions) stay untouched and unstaged; say which. If `main` is not an ancestor of `HEAD`, or the branch has diverged from `origin/main`, stop.
- Note the previous tag; the release range is `<prev-tag>..HEAD`.

## 2. Commit pending work
- Commit this session's uncommitted work in one or more logical commits (end messages with the attribution line the conversation gives). Do not commit secrets, `traces/`, or `.env`-style files.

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
- Re-run the quick gates (`cargo fmt --check`, `pnpm check`, `pnpm test`) and commit as `<version>: <short summary>`.

## 6. Push and wait for CI
- `git push origin HEAD:main` (fast-forward only). Then wait for the `ci`, `coverage-and-e2e` and `quality` runs for that exact commit to finish (`gh run list --commit <sha>`; run it in the background with Monitor, do not sleep-poll). If any fails: read the log with `gh run view --log-failed`, fix, commit, push, wait again. After two failed attempts, stop and ask.

## 7. Tag
- Only when every run for the release commit succeeded: `git tag -a v<version> -m "<version>" <sha>` then `git push origin v<version>`. The tag must equal the version in the three files (`release.yml` fails otherwise).
- Report: the tag, the commit, what the audit covered and found, what you fixed, and what stays unverified. The release workflow builds a draft release and its last job (`publish`) publishes it when every build succeeded; if a build failed it stays a draft for the user (see `docs/release-checklist.md`, Updates). Never publish a release by hand yourself.
