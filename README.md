# StompStation Control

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
2. Connect over **USB** (desktop only) or **Bluetooth** (the app asks for Bluetooth permission the first time).
   There is also a built-in **demo** that needs no pedal.
3. Editing starts unlocked; the padlock in the header locks it again. Over USB or Bluetooth the app only sends the
   writes listed under *Known limits* below. See [Development](docs/development.md#writing-parameters-safety-rules).

Building from source, running the tests and the command-line tool are covered in [docs/development.md](docs/development.md).

## Screenshots

Captured from the built-in demo (`pnpm dev`), which runs against the simulated unit.

![Desktop with dial controls: the Amp block](docs/screenshots/dials.png)

The same screen with sliders instead of dials (choose the default control style on the Theme page in Settings):

![Desktop: preset list, signal chain and parameter sliders](docs/screenshots/main.png)

| Tablet / iPad | Phone |
|---|---|
| ![Tablet layout](docs/screenshots/tablet.png) | <img src="docs/screenshots/phone.png" alt="Phone layout" width="260"> |

### Tuner

The tuner reads the pedal's pitch detector (about 30 readings a second) and shows it as a needle or as strobe stripes.
These two were captured from the demo with a simulated A2 reading 12 cents flat, since the demo has no audio input.

| Needle | Strobe |
|---|---|
| ![Tuner, needle display](docs/screenshots/tuner.png) | ![Tuner, strobe display](docs/screenshots/tuner-strobe.png) |

## Supported platforms

An unofficial companion app for the StompStation PRO (not affiliated with Sonulab).

| Platform | Status |
|---|---|
| macOS (USB and Bluetooth) | Used and tested with a real pedal |
| iPad (Bluetooth) | **Untested** on hardware |
| Windows | **Untested** (built in CI) |
| Linux | **Untested** (built in CI) |
| Bluetooth on any platform | Lightly tested; USB is the better-tested link |

## Known limits (0.2.0)

- **Writes to a real pedal are limited** to block parameters and on/off, global volume and tempo, preset select, and the
  tuner's power and reference.
- **Simulator only for now** (refused on a real pedal, with a message): chain edits (move, insert, remove blocks),
  amp/drive/IR model select, saving a preset, reordering presets, Settings actions (clear chain, load default, factory
  reset) and any write to `root\sys` or `root\settings` other than the tuner.
- **Parallel routing is not supported**; only a series chain is drawn. Unknown routing in a preset is kept as read.
- The Live view's F1-F4 dials show the amp's Low, Mid, Treble and Gain by default; per-preset assignments made on the pedal
  are not decoded yet.
- Preset rename, import/export and firmware update are not built.

See [CHANGELOG.md](CHANGELOG.md) and the [release checklist](docs/release-checklist.md).

## License

Licensed under the [Apache License, Version 2.0](LICENSE).

This is an unofficial, independent project. It is not affiliated with or endorsed by Sonulab; "StompStation" and "Sonulab" belong to their owners.
