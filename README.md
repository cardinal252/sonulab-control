# StompStation Control

[![CI](https://github.com/cardinal252/sonulab-control/actions/workflows/ci.yml/badge.svg)](https://github.com/cardinal252/sonulab-control/actions/workflows/ci.yml)
[![Coverage and E2E](https://github.com/cardinal252/sonulab-control/actions/workflows/coverage.yml/badge.svg)](https://github.com/cardinal252/sonulab-control/actions/workflows/coverage.yml)
[![UI line coverage](https://img.shields.io/endpoint?url=https://raw.githubusercontent.com/cardinal252/sonulab-control/badges/ui-lines.json)](https://github.com/cardinal252/sonulab-control/actions/workflows/coverage.yml)
[![UI branch coverage](https://img.shields.io/endpoint?url=https://raw.githubusercontent.com/cardinal252/sonulab-control/badges/ui-branches.json)](https://github.com/cardinal252/sonulab-control/actions/workflows/coverage.yml)
[![Rust line coverage](https://img.shields.io/endpoint?url=https://raw.githubusercontent.com/cardinal252/sonulab-control/badges/rust-lines.json)](https://github.com/cardinal252/sonulab-control/actions/workflows/coverage.yml)

An open, cross-platform, unofficial companion app for the StompStation PRO pedal (an alternative to VoidX-Control).
Targets: macOS, Windows, Linux, iPad and Android (see [platform status](docs/guide/limits.md#platforms)). See [PLAN.md](PLAN.md) for the roadmap and
[docs/protocol.md](docs/protocol.md) for the wire protocol (most of it checked on a real pedal; what is not is marked there).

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
   (Android has Wi-Fi only; the pedal and your computer, iPad or phone must be on the same network; the app finds the pedal automatically, or you can
   type its address as `host:port`. iPadOS asks for Local Network permission the first time).
   There is also a built-in **demo** that needs no pedal.
3. Editing starts unlocked; the padlock in the bottom bar locks it again. Over USB, Bluetooth or Wi-Fi the app only sends the
   writes listed in [Known limits](docs/guide/limits.md). See [Development](docs/development.md#writing-parameters-safety-rules).

![Connect screen: USB, Bluetooth, Wi-Fi or the demo](docs/screenshots/connect.png)

This is the browser build, which only offers the demo; the desktop and iPad apps enable USB, Bluetooth and Wi-Fi and list any pedal they find.

Building from source, running the tests and the command-line tool are covered in [docs/development.md](docs/development.md).

## New in 0.9.8

- **Unit report from the start screen** (*Trouble connecting?*, [guide](docs/guide/settings-midi.md#about-updates-and-diagnostics)): pick USB, Bluetooth or Wi-Fi and the app reads the unit once without connecting and notes what failed, so a unit it cannot use still gives you something to send. Read only. Not yet tried on a real unit.
- **Five controls are out from behind Development features:** effect templates, CC numbers on Settings > MIDI, the capture and IR picker, the Chain actions and the MIDI test. On a real pedal the write policy still refuses what is not confirmed, and says why.
- **Header fits between 1200 and 1359 px:** the master cluster and level meters show from 1360 px; below that the bottom bar carries volume and tempo.
- **Firmware install (Development features, simulator only):** refused on a real pedal until it has been tried on one.

## New in 0.9.6

- **The app follows the pedal again.** The level meters were taking changes made on the pedal before the app could see them, so a knob could show late or stay on an old value. Checked on a real pedal over USB (volume, block on/off and other parameters); Bluetooth and Wi-Fi not tried.
- **Backups mute the pedal** while they step through the presets and put the volume back afterwards ([presets and Library](docs/guide/presets-library.md)). Being tried on a real pedal by a community tester; unconfirmed until they report.

## New in 0.9.7

- **Captures and IRs manager** ([guide](docs/guide/models-irs.md)): add `.nam`, `.wav` and zip files (zips inside zips too) to library folders, tick several and send them at once, give each file its own name, tags and note in an info panel. On the pedal list, drag to reorder, rename, delete, and copy amp or drive captures back into the library. Confirmed on a real pedal over USB (amp, drive and IR lists); not tried over Wi-Fi or Bluetooth, on Windows, Linux, iPad or Android.
- **IR upload fixed for current firmware** (the pedal asks for 1024-byte pieces).
- **Unit report** ([Settings > About](docs/guide/settings-midi.md#about-updates-and-diagnostics)): save or copy a text file describing the connected unit (name, firmware, node tree, nodes the app expects but the unit lacks) with an optional note, for bug reports. Contains no licence key, passwords or Wi-Fi details.
- **Firmware check for the Core**: a connected Core is compared with the vendor's Core page. Read only; the app installs no firmware.

## New in 0.9.5

- **Known issue:** the app can miss changes made on the pedal (fixed in 0.9.6).
- **Pedal changes no longer get lost** while the app is busy: a block switched on or off on the pedal at that moment now shows up on the next refresh. Update banner shown while connected too. Unverified on a real pedal.

## New in 0.9.4

- **Known issue:** the app can miss changes made on the pedal (fixed in 0.9.6).
- **Settings icons and keyboard** ([Settings](docs/guide/settings-midi.md), [shortcuts](docs/guide/shortcuts.md)): every section has an icon; Up/Down step through the sections, Cmd/Ctrl+, moves into the controls and Esc goes back, then closes Settings. Tried in a browser with the demo only.

## New in 0.9.3

- **Known issue:** the app can miss changes made on the pedal (fixed in 0.9.6).
- **More reliable connecting**: disconnecting while a connection is opening now cancels it, repeated connect requests no longer open a second link, and closing the window no longer waits on a stuck request. Tried against the simulator and in tests, not on a real pedal.
- **Release builds** use the newer Tauri release action; the in-app update path is still to be checked on the first release.

## New in 0.9.2

- **Known issue:** the app can miss changes made on the pedal (fixed in 0.9.6).
- **Level meters** (top bar on a wide window): input and output peaks with a short peak hold. Read-only; which meter is which channel is not yet checked on a pedal.
- **Command palette** (Ctrl/Cmd+K): find actions, blocks and presets by typing; write actions are greyed with the reason while editing is locked.
- **Live: tap blocks** (Live header, off by default): tap a block in the chain to switch it on or off while the rest of Live stays locked.
- **Headphones** (Settings > Input and output): Stereo or Mono / L; writing it to a pedal was tried once over USB, what Mono / L sounds like is unchecked.
- **Wi-Fi network name**: the Wi-Fi card shows the network the pedal has stored.
- **Preset summary** under the preset list: volume, tempo, footswitch LED colour and which blocks are on for the loaded preset.
- **Room on the pedal** ([Captures and IRs](docs/guide/models-irs.md)): how many amp, drive and IR slots are used, next to the files you could send, with a bar per list.
- **Bluetooth signal** on the connect screen, in words and dBm (Wi-Fi and USB report none).
- **Settings** has group headings and a one-line description for each section.
- **App updates on the connection screen** (desktop): a newer version is offered with Download and Later before you connect a pedal. Nothing installs or restarts without a click.
- **Firmware check** (Settings > About): says whether the vendor lists a newer firmware than the pedal has. The app installs no firmware.

Not yet tried on a real pedal; see [Known limits](docs/guide/limits.md).

## New in 0.9.1

- **Settings in your language**: the pedal's own labels (inputs, controllers, tuner, chain) and their values are translated, German from a customer's review. The update feed now always points at the highest version.

## New in 0.9.0

- **Languages** ([Settings](docs/guide/settings-midi.md)): German, Dutch, Italian, French, Spanish and Czech, chosen in Settings > Theme > Language. They are drafts awaiting a native speaker's review; the user guide stays in English. See [docs/i18n.md](docs/i18n.md).
- **Faster multi-parameter writes**: a template, undo, A/B compare or a MIDI bridge sweep goes to the pedal as one message, and Live re-reads its dials in one. Measured over USB only.
- **Firmware 2.5.3 over USB**: answers the pedal runs together are read correctly. Not tried on Wi-Fi or Bluetooth.

## New in 0.8.0

- **MIDI bridge listens on all inputs** ([MIDI control](docs/guide/settings-midi.md#midi-control)): every computer MIDI input is listened to at once (untick any you do not want), so several controllers, a hub or a merged port work. Give each controller its own MIDI channel. Not tried with two physical controllers.
- **Per-band EQ resets** ([Editing](docs/guide/editing.md#master-and-global-eq)): in the Parametric EQ block and the Global EQ, each band has *Reset gain to 0 dB* and *Reset band*, as buttons and on the right-click menu.
- **Whole-setup backup** ([Presets and the Library](docs/guide/presets-library.md)): one file with your snapshots, setlists (with notes and PDFs), MIDI bridge rules, model and IR notes and effect templates, and optionally every pedal preset, with a preview before restoring. Behind Development features; not tried on a real pedal.
- **Edit the volume and tempo numbers in place** ([Editing](docs/guide/editing.md#editor)): scroll over a value, or right-click it (or press Enter) to type one, and double-click to reset it. The bottom bar also shows USB, Wi-Fi and Bluetooth and which one is in use.
- **Select presets to export** ([Presets and the Library](docs/guide/presets-library.md)): tick several presets in the list and export them in one go.

## New in 0.7.5 to 0.7.7

- **PDFs on setlist songs** ([Live mode](docs/guide/live-and-tuner.md)): attach a PDF chart or lyrics to a song and Live shows it in the Notes view. The file stays on this device and travels inside a setlist export.
- **Export and import** of MIDI bridge rules and of setlists as files, to move a setup between a desktop, an iPad and an iPhone.
- **Phone layout**: a two-row header, compact footer, a chain grid that fits and one-row footswitches in Live.
- **MIDI bridge can switch the tuner** on and off (CC 127 on, 0 off). Not tried through the bridge on a pedal.
- **In-app updates** on the desktop app ([Settings](docs/guide/settings-midi.md#about-updates-and-diagnostics)): check for a newer version and install it on request. Updates are accepted only if signed with the project key. Not yet tried end to end.
- **Connection diagnostics and firmware 2.5.3** ([Troubleshooting](docs/guide/troubleshooting.md)): an opt-in log you can copy or save when a connection fails, and replies from firmware 2.5.3 are read correctly. Not tried on a 2.5.3 pedal.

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

For developers: [development and tests](docs/development.md), [wire protocol](docs/protocol.md), [write policy](docs/write-policy.md), [UI conventions](docs/ui-conventions.md), [languages](docs/i18n.md), [Android](docs/android.md), and a [proposal for the vendor](docs/firmware-midi-proposal.md) to run the MIDI bridge inside the pedal firmware (an idea only; nothing like it exists today).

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
| [Captures and IRs (TONE3000)](docs/guide/models-irs.md) | Download captures and IRs, send an IR to the pedal |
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
