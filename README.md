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

## New in 0.7.1

- **Dual Amp in the Faces view:** when an amp's Dual Amp is on, its second plate is stacked under the first, so the first plate and the wires between blocks stay where they were when you switch it.
- **IR sending shows progress:** the Send button on the Models and IRs sheet counts the chunks the pedal has acknowledged.
- **MIDI bridge and TONE3000 fixes:** the bridge stops when the page reloads, writes at most every 40 ms and skips values the pedal already has; TONE3000 downloads are streamed to disk instead of held in memory.

## New in 0.7

- **Master and Global EQ:** click the OUT tile at the end of the chain for the Master panel: volume, tempo and a four-band Global EQ you drag on a response curve.
- **Dual Amp:** a second amp (its own model, tone and pan) beside the first, drawn as a second faceplate.
- **Setlists in Live:** pick the setlist from Live itself, step songs with the big arrows, read the song's note full screen and edit long notes (lyrics, chords) in a full-screen editor.

Details and screenshots are below; the full list is in the [changelog](CHANGELOG.md).

## Screenshots

Captured from the built-in demo (`pnpm dev`), which runs against the simulated unit. Most use the default blue accent; some use orange, one of the six accent colours (or any custom colour) you can pick in Settings > Theme.

### Editor

Presets are listed on the left (search at the top) and the signal chain fills the main area. Click a block to open its editor below the chain; double-click it, or press B, to switch it on or off. Click an empty slot to add a block, drag a block onto another to swap them, or drag it to the bin at the top to remove it. Right-click a block for more. Blocks the pedal fixes in place (Amp, Delay, Reverb) show a padlock and stay in their slots.

Nothing is sent to the pedal until editing is unlocked with the padlock at the bottom right. While it is locked you can browse and look, but not change anything. Changes are written as you drag a control, and **Save** stores them in the preset on the pedal.

![Desktop with dial controls: the Amp block](docs/screenshots/dials.png)

Parameters can be shown as dials, as above, as sliders, or on faceplates. Choose the control style on the Theme page in Settings; it is kept on this computer only. Sliders:

![Desktop: preset list, signal chain and parameter sliders](docs/screenshots/main.png)

**Faceplates** draw the amp and the effect blocks as the real thing: the Amp as a head and cab, the Compressor and other effects as pedals, the EQ as a graphic EQ with a slider per band, and so on. The knobs and sliders on them are the block's real parameters. Anything a faceplate doesn't draw (model menus and the extra parameters) stays below it as dials.

| Amp | Compressor |
|---|---|
| ![Faceplate: amp head and cab](docs/screenshots/face-amp.png) | ![Faceplate: compressor pedal](docs/screenshots/face-pedal.png) |

![Faceplate: graphic EQ](docs/screenshots/face-eq.png)

**Dual Amp.** Under the amp's plate is a Dual Amp switch. While it is off the section is one line. Switch it on and it opens a second model with a pan for each amp, and a second plate stacked below the first, so both amps' knobs stay full size.

![Amp with Dual Amp switched on: Model 2, the two pans and a second plate](docs/screenshots/dual-amp.png)

The second amp's controls are new: they work in the demo, but changing them has not been tried on a real pedal.

### Master and Global EQ

The **OUT** tile at the end of the signal chain opens the Master panel: the pedal's volume and tempo, and below them the **Global EQ**. It has an on/off switch, a curve showing the combined response, a numbered handle for each of the four bands, and a tab per band with gain, frequency, Q and type. Drag a handle (frequency across, gain up and down), or focus it and use the arrow keys (Shift for bigger steps). Low-pass and high-pass cuts move in frequency only and have a slope of 6, 12, 18 or 24 dB per octave. The curve is drawn from standard filter maths, so it is an approximation of what the pedal's filters do. **Flatten** sets every band to 0 dB.

The Global EQ applies to the whole pedal rather than to one preset, so changing it does not mark the preset as edited.

![Master panel with the Global EQ curve](docs/screenshots/master-global-eq.png)

The Global EQ's parameters were read from a real pedal (firmware 2.2.4), and the project author has tried it on one (see the [changelog](CHANGELOG.md)); other firmware versions and platforms are untested. The Rust simulator does not have them yet; the browser demo does. See [docs/write-policy.md](docs/write-policy.md).

| Tablet / iPad | Phone |
|---|---|
| ![Tablet layout](docs/screenshots/tablet.png) | <img src="docs/screenshots/phone.png" alt="Phone layout" width="260"> |

### Presets

Right-click a preset in the list (or long-press it on a touch screen) for its menu. Editing must be unlocked for anything that changes the pedal's stored presets.

- **Switch to this preset** loads it. If the current preset has unsaved edits you are asked whether to save them, discard them, or cancel.
- **Save as…** stores a copy of the sound, including any unsaved edits, under a new name in the first empty slot, and switches to it.
- **Delete…** empties the slot after a confirmation. Later presets do not shift, and the last remaining preset cannot be deleted.
- **Create a preset here…** (on an empty slot, or just click it) asks for a name first and starts a blank preset there, not a copy of the current sound.
- **Export…** (right-click or long-press a preset) asks where to save its sound as a `.stomppreset.json` file; a preset that is not the active one is loaded first. **Import…** (above the list) reads such a file into the first empty slot as a new preset, applies it and saves. A backup file, or several files, go to the Library instead. Import is refused on a real pedal until it has been tried there (see [docs/write-policy.md](docs/write-policy.md)); export works everywhere.
- **Reorder** by dragging a preset: drop it on the middle of another to swap them, or on the top or bottom edge to move it between two.
- **Save** in the toolbar stores your edits to the current preset on the pedal. An orange dot in the list and "Edited" under the preset name show that there is something unsaved.

| Preset menu | Save as |
|---|---|
| ![Preset menu: switch, save as, delete](docs/screenshots/preset-menu.png) | ![Save as: name the copy](docs/screenshots/preset-saveas.png) |
| **Delete** | **Unsaved changes** |
| ![Delete confirmation](docs/screenshots/preset-delete.png) | ![Save, discard or cancel when switching presets](docs/screenshots/preset-unsaved.png) |

Save as, new, reorder and delete have only been tried on a real pedal over USB; the plain Save of the current preset was tried on one over USB (`stompctl save`, 2026-12-05) and the user reported on 2026-12-06 that Save works. See [docs/write-policy.md](docs/write-policy.md).

### Parallel routing

A block can run alongside the next one instead of after it: right-click it and choose to run it in parallel with the next block, or drag it to the dashed + slot (tile-sized) that opens under a block while you drag. While you drag, dashed guides between blocks show where it can be inserted. On a touch screen, hold a block for a moment to lift it, then drag; let go without moving for the block menu. The chain then splits into two lanes that rejoin afterwards. Parallel routing works on the pedal but has only been lightly tested there; see [docs/write-policy.md](docs/write-policy.md).

![Parallel routing: Chorus and Overdrive in two lanes](docs/screenshots/parallel.png)

**Faces view.** The Grid / Faces toggle above the chain swaps the tiles for each block's faceplate in a strip you scroll sideways, in signal order, at 75 % with zoom. Parallel blocks stack in one column and scroll down.

| Faces | Parallel in Faces |
|---|---|
| ![Chain Faces view](docs/screenshots/chain-faces.png) | ![Chain Faces view: parallel blocks stacked](docs/screenshots/chain-faces-parallel.png) |

With **Dual Amp** on, the second amp's plate is stacked under the first in the strip, with its own switch, and the rest of the chain stays level.

![Faces view: the amp with its Dual Amp plate stacked below](docs/screenshots/chain-faces-dual.png)

### Settings

The gear in the toolbar opens the pedal's global settings, grouped by page: Input and output, Controllers, MIDI, Tuner, Chain, Device, Theme and About. They are written to the pedal like any other parameter and need editing unlocked.

| Input and output | Controllers |
|---|---|
| ![Settings: input and output](docs/screenshots/settings-io.png) | ![Settings: controllers](docs/screenshots/settings-controllers.png) |

![Settings: MIDI address and the control changes the pedal receives](docs/screenshots/settings-midi.png)

*Input and output* has the two input gains and which inputs are connected, plus headphone mode, ground lift and encoder direction. *Controllers* sets the source (control input or MIDI CC), learn mode and address for each global controller, and calibrates the expression pedal. *MIDI* sets the pedal's MIDI address and lists which control changes (CC) it receives and what each one does, such as switching a block on or off. *Device* shows how you are connected and lets you join the pedal to a Wi-Fi network. *Theme* is stored on this computer only and is never sent to the pedal:

![Settings: theme, accent colour and control style with a live preview](docs/screenshots/settings-theme.png)

### Models and IRs (TONE3000)

**Manage models and IRs…** on the Device page of Settings, or **Browse TONE3000…** at the foot of a model picker, opens the Models and IRs sheet. It has three tabs:

- **TONE3000** signs you in to [TONE3000](https://www.tone3000.com) through your browser and lists your Favorites, Created and Downloaded tones, with search and a Browse TONE3000 button for the whole catalogue. You can filter by format (NAM models, IRs or both) and NAM architecture. A tone's page shows its creator and licence, and each model has a Download button.
- **My library** lists the NAM models (`.nam`) and IRs (`.wav`) downloaded to this computer, with where each came from and a delete button. Files you drop into the library folder are listed too. An IR can be sent to an empty IR slot on the pedal.
- **On the pedal** shows what the pedal holds (its amp, drive and IR lists, and how many slots are used), read only.

![Models and IRs: signed in to TONE3000](docs/screenshots/models-tone3000.png)

![A TONE3000 tone with its creator, licence and downloads](docs/screenshots/models-detail.png)

Models and IRs belong to their creators, so check each licence before using one. These shots are from the demo, which uses a stand-in for tone3000.com. A real TONE3000 sign-in and downloads, and sending an IR to the pedal from this screen (only tried over USB, and refused on a real pedal for now), have not been tried end to end. Sending NAM models is not built yet. See [docs/tone3000.md](docs/tone3000.md).

### Undo, A/B and the library

The toolbar's undo and redo arrows and **A/B** button sit at the top left, and the books icon opens the Library.

![Toolbar: undo, redo and A/B](docs/screenshots/undo-ab.png)

- **Undo / redo** (Cmd/Ctrl+Z, Shift+Cmd/Ctrl+Z) step back through your edits to the current preset, including chain changes. **A/B** flips the pedal between the preset as saved and your edits without storing anything. Cmd/Ctrl+S saves.
- **Snapshots** are the sound of a preset (every parameter, the chain and the models), kept on this computer. Keep the current sound, add a note, compare a snapshot with the preset on screen, apply it to the current preset, create a new preset from it, or export it to a `.stomppreset.json` file and import it again. **Settings > Device > Back up whole pedal** saves every preset to one file, which the Library can import.
- **Changes** lists what differs from the saved preset.
- **Setlists** put presets in song order, each with an optional song name and a note (capo, tuning, cues). Tick *Use in Live* (or choose it in Live mode itself) and Live steps through the list; see Live mode below.

![Library: snapshots, with a comparison against the current sound](docs/screenshots/library-snapshots.png)

| Changes | Setlists |
|---|---|
| ![Library: changes since the saved preset](docs/screenshots/library-changes.png) | ![Library: a setlist with song names and notes](docs/screenshots/library-setlists.png) |

Applying a snapshot or creating a preset from one works in the demo and simulator; it is refused on a real pedal until it has been tried on one (see [docs/write-policy.md](docs/write-policy.md)). Exporting asks where to save the file (the desktop app shows the system Save dialog; cancelling saves nothing). Not yet tried on a real pedal: undo and A/B, and the whole-pedal backup.

### Live mode

A full-screen view for use on stage, opened from the toolbar. It shows the current preset name in large type with its bank and letter, and the tempo. The previous / next arrows step through presets, and the A / B / C footswitch buttons switch to the presets on the current bank with a tap.

The four dials mirror the pedal's F1 to F4 encoders and refresh about five times a second; by default they control the amp's Low, Mid, Treble and Gain. The row at the bottom shows the signal chain with each block's on / off state. Editing is locked while you are in Live mode so nothing can be changed by accident, and the screen is kept awake where the platform allows it. **Done** or Esc returns to the editor with your previous lock setting restored, and **Tuner** opens the tuner from here.

![Live mode: preset, footswitches, F1 to F4 dials and signal chain](docs/screenshots/live.png)

**Setlists in Live.** Once you have made a setlist (Library > Setlists), Live shows a **Setlist** menu: choose which one is in Live, or *None* to step through the presets instead. The song panel shows "Song n of m", the song's note and what is next. The big arrows, the **Song** buttons, the arrow keys and Page Up/Down all step through the songs. From a preset that is not in the setlist, forward goes to the first song and back to the last.

![Live mode with a setlist: song, note, next song and the setlist menu](docs/screenshots/live-setlist.png)

**Notes view.** The **Notes** button shows the current song's note full screen with line breaks kept, for lyrics or a chord chart. **A−** and **A+** change the text size (it is remembered), and the Song buttons move through the setlist. **Controls** returns to the dials.

![Live Notes view: a chord chart at a readable size](docs/screenshots/live-notes.png)

A song's note can hold up to 20000 characters. In Library > Setlists the expand button beside a note opens it in a full-screen editor, which saves as you type; Done or Esc closes it.

![Full-screen note editor](docs/screenshots/note-editor.png)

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
