# StompStation Control

[![CI](https://github.com/cardinal252/sonulab-control/actions/workflows/ci.yml/badge.svg)](https://github.com/cardinal252/sonulab-control/actions/workflows/ci.yml)
[![Coverage and E2E](https://github.com/cardinal252/sonulab-control/actions/workflows/coverage.yml/badge.svg)](https://github.com/cardinal252/sonulab-control/actions/workflows/coverage.yml)
[![UI line coverage](https://img.shields.io/endpoint?url=https://raw.githubusercontent.com/cardinal252/sonulab-control/badges/ui-lines.json)](https://github.com/cardinal252/sonulab-control/actions/workflows/coverage.yml)
[![UI branch coverage](https://img.shields.io/endpoint?url=https://raw.githubusercontent.com/cardinal252/sonulab-control/badges/ui-branches.json)](https://github.com/cardinal252/sonulab-control/actions/workflows/coverage.yml)
[![Rust line coverage](https://img.shields.io/endpoint?url=https://raw.githubusercontent.com/cardinal252/sonulab-control/badges/rust-lines.json)](https://github.com/cardinal252/sonulab-control/actions/workflows/coverage.yml)

An open, cross-platform, unofficial companion app for the StompStation PRO pedal (an alternative to VoidX-Control).
Targets: macOS, Windows, Linux, iPad. See [PLAN.md](PLAN.md) for the roadmap and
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
   writes listed under *Known limits* below. See [Development](docs/development.md#writing-parameters-safety-rules).

![Connect screen: USB, Bluetooth, Wi-Fi or the demo](docs/screenshots/connect.png)

This is the browser build, which only offers the demo; the desktop and iPad apps enable USB, Bluetooth and Wi-Fi and list any pedal they find.

Building from source, running the tests and the command-line tool are covered in [docs/development.md](docs/development.md).

## Screenshots

Captured from the built-in demo (`pnpm dev`), which runs against the simulated unit.

### Editor

Presets are listed on the left (search at the top) and the signal chain fills the main area. Click a block to open its editor below the chain; double-click it, or press B, to switch it on or off. Click an empty slot to add a block, drag a block onto another to swap them, or drag it to the bin at the top to remove it. Right-click a block for more. Blocks the pedal fixes in place (Amp, Delay, Reverb) show a padlock and stay in their slots.

Nothing is sent to the pedal until editing is unlocked with the padlock at the bottom right. While it is locked you can browse and look, but not change anything. Changes are written as you drag a control, and **Save** stores them in the preset on the pedal.

![Desktop with dial controls: the Amp block](docs/screenshots/dials.png)

Parameters can be shown as dials, as above, or as sliders (choose the default control style on the Theme page in Settings):

![Desktop: preset list, signal chain and parameter sliders](docs/screenshots/main.png)

| Tablet / iPad | Phone |
|---|---|
| ![Tablet layout](docs/screenshots/tablet.png) | <img src="docs/screenshots/phone.png" alt="Phone layout" width="260"> |

### Presets

Right-click a preset in the list (or long-press it on a touch screen) for its menu. Editing must be unlocked for anything that changes the pedal's stored presets.

- **Switch to this preset** loads it. If the current preset has unsaved edits you are asked whether to save them, discard them, or cancel.
- **Save as…** stores a copy of the sound, including any unsaved edits, under a new name in the first empty slot, and switches to it.
- **Delete…** empties the slot after a confirmation. Later presets do not shift, and the last remaining preset cannot be deleted.
- **Create a preset here…** (on an empty slot, or just click it) asks for a name first and starts a blank preset there, not a copy of the current sound.
- **Reorder** by dragging a preset: drop it on the middle of another to swap them, or on the top or bottom edge to move it between two.
- **Save** in the toolbar stores your edits to the current preset on the pedal. An orange dot in the list and "Edited" under the preset name show that there is something unsaved.

| Preset menu | Save as |
|---|---|
| ![Preset menu: switch, save as, delete](docs/screenshots/preset-menu.png) | ![Save as: name the copy](docs/screenshots/preset-saveas.png) |
| **Delete** | **Unsaved changes** |
| ![Delete confirmation](docs/screenshots/preset-delete.png) | ![Save, discard or cancel when switching presets](docs/screenshots/preset-unsaved.png) |

Save as, new, reorder and delete have only been tried on a real pedal over USB; the plain Save of the current preset has not yet been tried on one. See [docs/write-policy.md](docs/write-policy.md).

### Parallel routing

A block can run alongside the next one instead of after it: right-click it and choose to run it in parallel with the next block, or drag it to the dashed + slot (tile-sized) that opens under a block while you drag. While you drag, dashed guides between blocks show where it can be inserted. On a touch screen, hold a block for a moment to lift it, then drag; let go without moving for the block menu. The chain then splits into two lanes that rejoin afterwards. Parallel routing works on the pedal but has only been lightly tested there; see [docs/write-policy.md](docs/write-policy.md).

![Parallel routing: Chorus and Overdrive in two lanes](docs/screenshots/parallel.png)

### Settings

The gear in the toolbar opens the pedal's global settings, grouped by page: Input and output, Controllers, MIDI, Tuner, Chain, Device, Theme and About. They are written to the pedal like any other parameter and need editing unlocked.

| Input and output | Controllers |
|---|---|
| ![Settings: input and output](docs/screenshots/settings-io.png) | ![Settings: controllers](docs/screenshots/settings-controllers.png) |

*Input and output* has the two input gains and which inputs are connected, plus headphone mode, ground lift and encoder direction. *Controllers* sets the source (control input or MIDI CC), learn mode and address for each global controller, and calibrates the expression pedal. *Device* shows how you are connected and lets you join the pedal to a Wi-Fi network. *Theme* is stored on this computer only and is never sent to the pedal:

![Settings: theme, accent colour and control style with a live preview](docs/screenshots/settings-theme.png)

### Live mode

A full-screen view for use on stage, opened from the toolbar. It shows the current preset name in large type with its bank and letter, and the tempo. The previous / next arrows step through presets, and the A / B / C footswitch buttons switch to the presets on the current bank with a tap.

The four dials mirror the pedal's F1 to F4 encoders and refresh about five times a second; by default they control the amp's Low, Mid, Treble and Gain. The row at the bottom shows the signal chain with each block's on / off state. Editing is locked while you are in Live mode so nothing can be changed by accident, and the screen is kept awake where the platform allows it. **Done** or Esc returns to the editor with your previous lock setting restored, and **Tuner** opens the tuner from here.

![Live mode: preset, footswitches, F1 to F4 dials and signal chain](docs/screenshots/live.png)

### Tuner

The tuner reads the pedal's pitch detector (about 30 readings a second) and shows the note, how many cents sharp or flat it is, the detected frequency and the input level, as a needle or as strobe stripes. The reference pitch (A4) can be changed, and the tuner can be switched on or off on the pedal itself.
These two were captured from the demo with a simulated A2 reading 12 cents flat, since the demo has no audio input.

| Needle | Strobe |
|---|---|
| ![Tuner, needle display](docs/screenshots/tuner.png) | ![Tuner, strobe display](docs/screenshots/tuner-strobe.png) |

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
