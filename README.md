# StompStation Control

An open, cross-platform replacement for VoidX-Control for the Sonulab StompStation PRO.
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
3. The app starts read-only. Switch on **Enable editing** in the header to change parameters or rearrange the
   signal chain. See [Development](docs/development.md#writing-parameters-safety-rules) for what is and isn't written to the device.

Building from source, running the tests and the command-line tool are covered in [docs/development.md](docs/development.md).

## Screenshots

Captured from the built-in demo (`pnpm dev`), which runs against the simulated unit.

![Desktop with dial controls: the Amp block](docs/screenshots/dials.png)

The same screen with sliders instead of dials (switch with the Sliders / Dials control on any block):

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

## License

Licensed under the [Apache License, Version 2.0](LICENSE).

This is an unofficial, independent project. It is not affiliated with or endorsed by Sonulab; "StompStation" and "Sonulab" belong to their owners.
