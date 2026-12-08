# Development

Back to the [README](../README.md). Roadmap: [PLAN.md](../PLAN.md). Wire protocol: [protocol.md](protocol.md).

## Layout
- `crates/core` — protocol framing, node tree, client, USB serial transport, and a
  built-in simulated unit used by all automated tests (no hardware needed).
- `crates/simserver` — `stompsim`: the simulator as a network fake pedal (`--port`, `--log`, `--forward usb|PORT_PATH|HOST:PORT` for the recording proxy); see [capture.md](capture.md).
- `crates/midi` — `stompmidi` (`ports`, `cc`, `pc`, `sweep`, `listen`): sends real MIDI to any OS MIDI port (a USB-MIDI interface, paired Bluetooth MIDI, the IAC loopback; the pedal's own input is a 3.5 mm jack, so a hardware route needs an interface and cable that suit it) to try what the pedal does with a control change; the pedal's USB serial link is not a MIDI port. Loopback check: `stompmidi listen --port iac 5 &` then `stompmidi cc --port iac 1 40 127`.
- `crates/cli` — `stompctl` (USB by default; `--port PATH`, `--ble` for Bluetooth, `--wifi [HOST:PORT]`), read-only by default; `write` needs `--allow-write`, passes the same validation as the app, and is limited to value writes the app allows on hardware (no chain, `root\sys` or `root\settings` writes beyond the Wi-Fi join and the tuner). Commands that change stored presets, controllers or IRs, and the batch timing probe (`latency-batch`), are marked EXPERIMENTAL in its usage text and need `--allow-write --experimental`; use them only as [write-policy.md](write-policy.md) says.
- `app/` — Tauri 2 + Svelte 5 UI (`app/src`, `app/e2e`, `app/scripts/gen-fixture.mjs`) and the Tauri shell `app/src-tauri` (its own crate in the workspace, package `stompstation-control`, with the MIDI bridge, TONE3000 and the transports): preset list, signal chain, parameter panels,
  live value polling. Runs against the pedal over USB, Bluetooth or Wi-Fi, or a built-in demo. Editing starts unlocked; the padlock (bottom right, next to the Tuner) locks it.
  The MIDI bridge has ignored tests (`app/src-tauri/src/bridge_hw_tests.rs`): the two `loopback_…` ones use the simulator and need the macOS IAC Driver enabled (`cargo test -p stompstation-control -- --ignored loopback`); the `real_pedal_…` ones write to (or, for the batched reads, only read) a real pedal on USB with nothing else connected and restore the values; the first of them also needs the IAC Driver.
- `scripts/` (`coverage-rust.sh`, `coverage-badges.mjs`) and `tools/` (`semgrep.sh`, `ctl-snapshot.sh`, and Python probes `usb_client.py`, `ble_probe.py`, `fake_device.py`); `design/` holds the design boards and tokens ([design/README.md](../design/README.md)); `tests/fixtures` the captured tree.

## Try it
```bash
cargo test --workspace                    # simulator-backed tests
cargo run -p stompctl -- info             # needs the pedal on USB
cargo run -p stompctl -- presets
cargo run -p stompctl -- tree 'root\app\gate'
cargo run -p stompsim                     # a fake pedal on 127.0.0.1:5555 (no hardware)
```
Quit VoidX-Control first if it is talking to the pedal.

### Run the app
```bash
cd app && pnpm install
pnpm test && pnpm check        # design token check + UI/model tests, type-check
pnpm dev                       # browser preview with demo data at http://localhost:1420
pnpm tauri dev                 # desktop app; connects to the pedal over USB, Bluetooth or Wi-Fi
```
Everything except the physical pedal is covered by automated tests (`cargo test --workspace`, `pnpm test`).

## Testing

| Layer | Command | What it covers |
|---|---|---|
| UI unit | `cd app && pnpm test:coverage` | Svelte components, store, model, chain, policy. Coverage report in `app/coverage/index.html`; thresholds (a ratchet) are in `app/vite.config.ts` |
| Rust unit/integration | `scripts/coverage-rust.sh [--html]` | `stomp-core`, `stompctl` (real binary against a loopback simulator), `simserver`, the app's backend logic. Needs `cargo install cargo-llvm-cov --locked` |
| End to end | `cd app && pnpm e2e:install && pnpm e2e` | The real UI in Chromium (projects `desktop`, `tablet-touch`, `phone-touch`) and WebKit against the demo pedal; Playwright starts `pnpm dev` itself |

**CI** (`.github/workflows`): `ci.yml` (pushes to `main` and pull requests, on macOS, Windows and Linux: `pnpm design:check`, `pnpm check`, `pnpm test`, `pnpm build`, then `cargo fmt --check`, `clippy -D warnings`, `cargo test --workspace`); `coverage.yml` (UI and Rust coverage with badges, and the e2e projects with videos); `quality.yml` (CodeQL, `cargo audit`/`cargo deny`, Semgrep, weekly); `release.yml` (tags and manual runs: desktop installers, iPad, Android; see [release-checklist.md](release-checklist.md) and [android.md](android.md)). Windows and Linux are built and unit tested in CI only, not on hardware.

**Fault injection.** `crates/core/tests/fault_injection.rs` (scripted transport faults: timeout, link loss, truncated or wrong-path replies, lost write acknowledgement) and `wire_faults.rs` (real loopback TCP: fragmented replies, idle deadline, link lost mid-preset) need no hardware. One of them records a current limitation rather than desired behaviour and must be inverted when fixed: a late same-path reply is accepted as the next answer (no request ID). The BLE drop tests use fake workers, so they say nothing about the radio. Contributed by sly76690 (GitHub PR sly76690/sonulab-control#1); notes in [sly/reliability-r01.md](sly/reliability-r01.md).

**Not unit tested, and why.** Anything that needs the physical pedal or the OS: Bluetooth LE (`ble.rs`), opening a real USB port, mDNS discovery, the Tauri window and command wrappers, and the app entry point. Their logic is factored into pure functions that are tested; each remaining spot has a `// coverage:` comment saying why. The unconfirmed-on-hardware writes are tested against the simulator only.

**End-to-end evidence.** Every e2e test is video recorded (`app/e2e-results/<test>/video.webm`), pass or fail, and `pnpm e2e:report` opens an HTML report with the videos, traces for failures and screenshots. CI uploads both as artifacts (`e2e-<project>`), kept 30 days. The gesture tests cover mouse drag and drop (reorder, bin, wire insert, presets), double-click, right-click menu, keyboard shortcuts, dial / fader / editor-resize drags, and on touch: tap, double-tap, long-press, finger drags, drawer and Live mode. Touch input is sent as real touch events through the DevTools protocol (Chromium); browsers do not fire HTML drag-and-drop from touch, so the app's touch alternatives (long-press menu) are what is tested there.

Specs: `chainfaces` (the Grid / Faces chain views), `library-live` (Library snapshots and Changes, setlists, Live with a setlist and the Notes view, Master and Global EQ), `gestures` (desktop mouse and keyboard), `touch` (tablet and phone), `parallel` (routing), `presets-midi` (create/delete presets, MIDI test, knob assignment, Wi-Fi card), `faceplates-models` (faceplates, Models and IRs manager, MIDI bridge panel), `workflows` (Add effect picker, undo/redo/Save/Compare, tap tempo, model picker, tuner, settings persistence, connect screen) and `smoke` (WebKit). The tablet project (`tablet-touch`) also runs `workflows`, `presets-midi`, `faceplates-models` and `library-live`; the phone project runs `touch`. Tests must fail, not skip, when a demo feature disappears; the only skip is the phone-width parallel drag. Desktop-only features (TONE3000 sign-in, a real MIDI port, USB, Bluetooth) cannot run in a browser: the specs check the browser fallback, and the Tauri paths are covered by mocked unit tests; `readonly-info` (preset summary, level meters, Models and IRs room bars, Settings headings; the Bluetooth signal needs the desktop shell, so only the unit tests cover it).

**Coverage badges.** On every push to `main`, CI writes the figures to the `badges` branch (`ui-lines.json`, `ui-branches.json`, `rust-lines.json`) and the README badges read them through shields.io. They show once the first run on `main` has finished; the repository must be public for shields.io to read them.

## Test fixtures
`tests/fixtures/pro_tree.txt` is a capture of the unit's tree (635 nodes, asserted in `crates/core/tests/sim_roundtrip.rs`) with the device id
and licence key removed; the app's demo data is generated from it by `app/scripts/gen-fixture.mjs` (`pnpm dev` and `pnpm build` run it). Raw captures go in `traces/` (git-ignored).

## Writing parameters (safety rules)

Writes are gated twice. The padlock (bottom right; also in Settings; editing starts **unlocked**, by choice; it locks again after disconnect, and Live mode locks it while open) turns floats into sliders, enums into segmented controls/selects and the block on/off into a switch. Edits show immediately, are sent at most one per 40 ms per control (`WRITE_INTERVAL_MS`; the final value is always sent) and are replaced by the device's reply; a failed write reverts and shows a dismissible error. In the browser demo, writes go to an in-memory simulator.

**Hardware write gate.** Over USB/Bluetooth/Wi-Fi these are sent: block parameters and on/off (`root\app\…`, including global volume and tempo), preset select, the tuner power and reference, chain edits (move, remove, add, replace, parallel links), preset save, save as (first empty slot or a chosen one), a blank new preset, reorder and delete, the Wi-Fi join, controller assignment (`ctl-assign`), IR upload to an empty slot, and several value writes in one frame (`ValueBatch`, 2026-12-07). Everything else is simulator-only until confirmed on the pedal: model select, MIDI test, Live knob assignment, Settings actions, and anything else under `root\sys` or `root\settings`. The UI hides those unconfirmed controls on a real pedal unless **Development features** (Settings > About) is on; in the simulator and demo they always show. One function decides (`stomp_core::policy::hardware_write_allowed`), mirrored in the UI (`app/src/lib/policy.ts`); detail in [write-policy.md](write-policy.md). The snapshot sent to the web view never contains `key`, `pwd`, `_license` or `wifi` values, and the device id is masked.

Every write (app, `stompctl write`, simulator) goes through `Tree::validate_write` in `stomp-core`, which rejects: unknown or read-only (`_name`) nodes; anything under `root\sys` or `root\presets`; list/plist/action/router/ctrl/array nodes; floats that are non-finite or outside `min..max`; enum values not in `options`. Preset slot data (`dread`/`dwrite`) and firmware (`upd`/`supd`) are never sent. Rejected writes never reach the device.

## Presets and chain editing

With **Enable editing** on (the backend keeps its own lock too and refuses every write while it is off): click a preset (or use the title-bar arrows) to switch (`write root\app\preset` by name; `root\app` is then re-read), drag a chain tile to reorder (HTML drag, or focus it and press ←/→; Delete removes), drop it on the trash zone to remove it, click an empty chain slot to add an effect (a picker opens). Locked blocks (amp, delay, reverb positions) refuse all of this. After each chain write the router is read back: the firmware enforces fixed slots by echoing a write and then reverting it, so the echo is not proof. Every chain change is one `write root\app\router` of the whole list, validated by `stomp_core::Chain` first; the UI updates optimistically, one preset/chain write is in flight at a time, and a failure rolls back with an error message.

**Preset management:** right-click a preset for Switch, Save as… and Delete; drag a preset to reorder; an empty slot starts a blank preset you name up front. Save as stores into the first empty slot, or the one you chose, by `write root\app\preset` with `value` before `save`; delete writes a blank record to the slot (later presets do not shift); reorder is `dmove`. Preset rename is not built.

**Model pickers (simulator only, UNCONFIRMED):** any `plist` whose `ref` is a list (Amp, Dual-amp, Drive, IR 1/2) is a "Model" row that opens a searchable list (empty slots hidden). The write (`write <path>:{"value":"<name>"}`) is assumed from the preset behaviour and unconfirmed, so the backend refuses it on USB and the row is read-only on a pedal unless Development features is on.

## iPad
The app builds for iPadOS from the same code (USB serial is desktop-only; on iPad use Bluetooth or Wi-Fi, or the built-in demo). The Xcode project is in `app/src-tauri/gen/apple`. CI: the `ipad (ios)` job in `release.yml` builds a signed IPA when the iOS signing secrets are set (attached to the draft release on a tag; uploaded to TestFlight on a tag or with the `testflight` input) and otherwise only runs `cargo check --target aarch64-apple-ios`. **Unverified:** the app on a real iPad.
```bash
rustup target add aarch64-apple-ios aarch64-apple-ios-sim
cd app && pnpm tauri ios dev       # simulator / connected iPad
pnpm tauri ios build               # needs APPLE_DEVELOPMENT_TEAM and signing set up
```

Android: see [android.md](android.md).
