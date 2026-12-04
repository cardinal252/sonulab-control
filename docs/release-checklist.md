# Release checklist: manual hardware smoke test

Run with a real StompStation PRO. Close VoidX-Control first (the pedal accepts one connection). Use the **USB** cable first,
then repeat the short Bluetooth section. Nothing here writes a chain, a model or a preset save to the pedal; if the app
offers to, stop and report it.

## Before
- [ ] `cargo fmt --check`, `cargo clippy --workspace --all-targets -- -D warnings`, `cargo test --workspace`
- [ ] `pnpm design:check`, `pnpm check`, `pnpm test`, `pnpm build` (in `app/`)
- [ ] Version is the same in `Cargo.toml`, `app/src-tauri/tauri.conf.json`, `app/package.json`, and the tag

## Connect
- [ ] Connect via USB: the preset list and chain appear; the About page shows a masked id (last four characters only)
- [ ] Disconnect and reconnect works; Disconnect with unsaved edits asks first

## Parameters and presets (allowed on hardware)
- [ ] Turn a block on and off (double-click a tile, or `B`); the pedal follows
- [ ] Move one dial or slider; the pedal follows and the value sticks after a refresh
- [ ] Global volume and tempo change; Tap tempo sets a sensible BPM
- [ ] Select a preset from the list, with the title-bar arrows and from the Live view footswitch buttons

## Refused on hardware (each should show "simulator only" and change nothing)
- [ ] Dragging a block, using a **+** insert spot, or deleting a block
- [ ] Choosing a different amp, drive or IR model
- [ ] Save, and preset reorder
- [ ] Settings actions (clear chain, load default, factory reset)

## Tuner
- [ ] Open the tuner: needle moves with a played note; change the reference pitch; switch needle/strobe
- [ ] Leave the tuner: the pedal is not left in tuner mode (check the pedal's screen), also after closing the window while it was open

## Live view
- [ ] Enter Live: editing locks; F1-F4 dials show amp Low, Mid, Treble, Gain and follow the pedal's knobs (about 5 Hz)
- [ ] Done / Esc leaves Live and restores the padlock as it was; with unsaved edits, switching preset warns "Unsaved edits will be lost"

## Bluetooth (repeat briefly)
- [ ] Connect via Bluetooth, change a parameter, select a preset, open the tuner

## Platforms not covered by this checklist
iPad (Bluetooth), Windows and Linux are built in CI but untested on hardware.
