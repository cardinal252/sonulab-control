# StompStation Control

[![CI](https://github.com/cardinal252/sonulab-control/actions/workflows/ci.yml/badge.svg)](https://github.com/cardinal252/sonulab-control/actions/workflows/ci.yml)
[![Coverage and E2E](https://github.com/cardinal252/sonulab-control/actions/workflows/coverage.yml/badge.svg)](https://github.com/cardinal252/sonulab-control/actions/workflows/coverage.yml)
[![UI line coverage](https://img.shields.io/endpoint?url=https://raw.githubusercontent.com/cardinal252/sonulab-control/badges/ui-lines.json)](https://github.com/cardinal252/sonulab-control/actions/workflows/coverage.yml)
[![UI branch coverage](https://img.shields.io/endpoint?url=https://raw.githubusercontent.com/cardinal252/sonulab-control/badges/ui-branches.json)](https://github.com/cardinal252/sonulab-control/actions/workflows/coverage.yml)
[![Rust line coverage](https://img.shields.io/endpoint?url=https://raw.githubusercontent.com/cardinal252/sonulab-control/badges/rust-lines.json)](https://github.com/cardinal252/sonulab-control/actions/workflows/coverage.yml)

An open, cross-platform, unofficial companion app for the StompStation PRO pedal (an alternative to VoidX-Control).
Targets: macOS, Windows, Linux, iPad and Android (see [platform status](docs/guide/limits.md#platforms)). See [PLAN.md](PLAN.md) for the roadmap and
[docs/protocol.md](docs/protocol.md) for the wire protocol (verified on hardware).

## Install

Download the latest build from the [Releases page](https://github.com/cardinal252/sonulab-control/releases/latest)
and pick the file for your system:

| System | File |
|---|---|
| macOS (Apple silicon and Intel) | `…_universal.dmg`: open it and drag the app to Applications |
| Windows | `…_x64-setup.exe` (installer) or `…_x64_en-US.msi` |
| Linux (Debian/Ubuntu) | `…_amd64.deb` or `…_arm64.deb` |
| Linux (Fedora/RHEL) | `….x86_64.rpm` or `….aarch64.rpm` |
| Linux (any distro) | `…_amd64.AppImage` or `…_aarch64.AppImage`: `chmod +x` it and run it |

Releases are currently marked pre-release, and the builds may not be code-signed. If macOS says the app can't be
opened, right-click it and choose **Open**; on Windows, choose **More info → Run anyway** in SmartScreen.

## Connect your pedal

1. Quit VoidX-Control first if it is talking to the pedal; the pedal accepts one connection at a time.
2. Connect over **USB** (desktop only), **Bluetooth** (the app asks for Bluetooth permission the first time) or **Wi-Fi**
   (the pedal and your computer or iPad must be on the same network; the app finds the pedal automatically, or you can
   type its address as `host:port`. iPadOS asks for Local Network permission the first time).
   There is also a built-in **demo** that needs no pedal.
3. Editing starts unlocked; the padlock in the header locks it again. Over USB, Bluetooth or Wi-Fi the app only sends the
   writes listed in [Known limits](docs/guide/limits.md). See [Development](docs/development.md#writing-parameters-safety-rules).

![Connect screen: USB, Bluetooth, Wi-Fi or the demo](docs/screenshots/connect.png)

This is the browser build, which only offers the demo; the desktop and iPad apps enable USB, Bluetooth and Wi-Fi and list any pedal they find.

Building from source, running the tests and the command-line tool are covered in [docs/development.md](docs/development.md).

## New in 0.7.1

- **Dual Amp in the Faces view** ([Editing](docs/guide/editing.md)): when an amp's Dual Amp is on, its second plate is stacked under the first, so the first plate and the wires between blocks stay where they were when you switch it.
- **IR sending shows progress:** the Send button on the Models and IRs sheet counts the chunks the pedal has acknowledged.
- **MIDI:** a new [MIDI control](docs/guide/settings-midi.md#midi-control) section explains assigning a CC to a parameter and the live MIDI bridge, with screenshots.
- **MIDI bridge and TONE3000 fixes:** the bridge stops when the page reloads, writes at most every 40 ms and skips values the pedal already has; TONE3000 downloads are streamed to disk instead of held in memory.

## New in 0.7

- **Master and Global EQ** ([Editing](docs/guide/editing.md#master-and-global-eq)): click the OUT tile at the end of the chain for the Master panel: volume, tempo and a four-band Global EQ you drag on a response curve.
- **Dual Amp** ([Editing](docs/guide/editing.md)): a second amp (its own model, tone and pan) beside the first, drawn as a second faceplate.
- **Setlists in Live** ([Live mode](docs/guide/live-and-tuner.md#live-mode)): pick the setlist from Live itself, step songs with the big arrows, read the song's note full screen and edit long notes (lyrics, chords) in a full-screen editor.

The full list is in the [changelog](CHANGELOG.md).

## What it does

![Dial controls on the Amp block, with the preset list and signal chain](docs/screenshots/dials.png)

| | |
|---|---|
| ![Faceplates: the amp as a head and cab](docs/screenshots/face-amp.png) | ![Library snapshots, compared with the current sound](docs/screenshots/library-snapshots.png) |
| **Faceplates:** amps and effects drawn as the real thing | **Library:** snapshots, backups and setlists |
| ![Live mode with a setlist](docs/screenshots/live-setlist.png) | ![The Global EQ on the Master panel](docs/screenshots/master-global-eq.png) |
| **Live mode:** presets, setlists and notes for the stage | **Global EQ:** drag four bands on a curve |

Screenshots are from the built-in demo (`pnpm dev`), which runs against a simulated unit.

## User guide

| Guide | What is in it |
|---|---|
| [Editing](docs/guide/editing.md) | Chain, dials, sliders and faceplates, Faces view, Dual Amp, Master and Global EQ, parallel routing |
| [Presets, undo and the Library](docs/guide/presets-library.md) | Save as, delete, reorder, export; undo and A/B; snapshots, backup, setlists |
| [Live mode and the tuner](docs/guide/live-and-tuner.md) | The stage view, setlists and notes, the tuner |
| [Settings and MIDI](docs/guide/settings-midi.md) | Global settings, theme, assigning a CC, the live MIDI bridge |
| [Models and IRs (TONE3000)](docs/guide/models-irs.md) | Download models and IRs, send an IR to the pedal |
| [Keyboard shortcuts](docs/guide/shortcuts.md) | Every key in one table |
| [Known limits](docs/guide/limits.md) | What has been tried on a real pedal, what is demo only, platform status |
| [Troubleshooting](docs/guide/troubleshooting.md) | Connection problems, locked editing, unsigned builds |

## License

Licensed under the [Apache License, Version 2.0](LICENSE).

This is an unofficial, independent project. It is not affiliated with or endorsed by Sonulab; "StompStation" and "Sonulab" belong to their owners.

## Security scanning (Semgrep)

Because the app can talk to the pedal over Wi-Fi (and so handle its Wi-Fi password), every PR runs
[Semgrep](https://semgrep.dev) in the `quality` workflow, alongside CodeQL, `cargo audit` and `cargo deny`.

- Run locally: `tools/semgrep.sh` (install with `brew install semgrep`). It exits non-zero on any finding.
- Rulesets: `p/default`, `p/rust`, `p/typescript`, `p/secrets`, plus project rules in `semgrep-rules/`
  (secrets in logs or web storage, `{@html}`, unmasked password inputs).
- Test the project rules: `cd semgrep-rules && semgrep --test .`
- Suppress a reviewed false positive with `// nosemgrep: <rule-id>` and a reason. Two noisy community
  rules are disabled in `tools/semgrep.sh` (`args.args`, mutable action tags).
