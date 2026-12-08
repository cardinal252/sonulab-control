# StompStation Control

Cross-platform, automation-tested controller for the Sonulab StompStation PRO pedal (a replacement for the vendor's VoidX-Control). Rust core + Tauri 2 + Svelte 5, for desktop, iPad and Android. Public repo (`cardinal252/sonulab-control`, Apache-2.0): keep the neutral name and never redistribute vendor material (manual text, VoidX binaries or strings).

## Layout
- `crates/core` (protocol, node tree, transports, built-in simulated pedal, write policy), `crates/cli` (`stompctl`), `crates/simserver` (`stompsim`), `crates/midi` (`stompmidi`, real MIDI sender/monitor)
- `app/` (Svelte UI in `src`, Tauri shell in `src-tauri`), `design/` (design boards and colour tokens), `docs/`, `traces/` (git-ignored captures)

## Commands
```bash
cargo test --workspace && cargo clippy --workspace --all-targets -- -D warnings && cargo fmt --all -- --check
cd app && pnpm test && pnpm check      # pnpm test includes the design token check
pnpm dev                                # browser preview with demo data
pnpm tauri dev                          # desktop app (pedal or `cargo run -p stompsim`)
tools/semgrep.sh                        # security rules (see README)
```
`app/src-tauri` is its own crate: `cd app/src-tauri && cargo test`.

## Read the doc for the subject you are touching
- Wire protocol and device facts: [docs/protocol.md](docs/protocol.md) (start with "Key facts")
- Anything that writes to the pedal: [docs/write-policy.md](docs/write-policy.md)
- UI behaviour and conventions: [docs/ui-conventions.md](docs/ui-conventions.md); design boards and publishing: [design/README.md](design/README.md)
- Tests, layout, fixtures: [docs/development.md](docs/development.md); captures: [docs/capture.md](docs/capture.md)
- TONE3000 and the Models and IRs manager: [docs/tone3000.md](docs/tone3000.md)
- Languages (UI text, `t()`, adding a language): [docs/i18n.md](docs/i18n.md)
- Android: [docs/android.md](docs/android.md); releases: `/release <version>` (`.claude/skills/release`), hardware checks in [docs/release-checklist.md](docs/release-checklist.md)

## Rules that matter
- Hardware writes are gated by one function, mirrored in the UI. New write capabilities start simulator-only and are enabled after a controlled test on the real pedal (write-policy.md). Parallel routing is allowed on hardware but only lightly tested (see write-policy.md).
- Never print or log the licence key, `key`, `pwd`, `wifi` values or the full device id.
- Do not commit, push or tag unless asked. A release tag must equal the version in `Cargo.toml`, `app/package.json` and `tauri.conf.json`.
- Several sessions can share this checkout: check `git status`, leave other sessions' uncommitted files alone, never switch branches or push someone else's unfinished work.
- Say plainly what is unverified (real pedal, Windows/Linux, BLE, iPad, Android device).
- Keep this file short: put detail in a subject doc and link it here.
