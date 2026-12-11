# Release checklist: manual hardware smoke test

Run with a real StompStation PRO. Close VoidX-Control first (the pedal accepts one connection). Use the **USB** cable first,
then repeat the short Bluetooth section. The preset-management steps write stored presets: do them only on throwaway
presets named `ZZ ...`, and check the preset list against a note taken before you start. Effect templates, the MIDI test, the CC editing on the MIDI page, the Chain actions and the model picker show on a pedal
without Development features, but the write policy refuses all of them except the model picker (see the next section); knob assignment
and the factory reset stay hidden: if those two show with Development features off, stop and report it.

## Before
- [ ] `cargo fmt --all -- --check`, `cargo clippy --workspace --all-targets -- -D warnings`, `cargo test --workspace`
- [ ] `pnpm design:check`, `pnpm check`, `pnpm test`, `pnpm build` (in `app/`); the e2e specs (`pnpm e2e`) run in CI (`coverage.yml`), run them locally if UI behaviour changed
- [ ] Version is the same in `Cargo.toml` (`[workspace.package]`), `app/src-tauri/tauri.conf.json`, `app/package.json`, and the tag `vX.Y.Z` (`release.yml` fails the run if the tag and `tauri.conf.json` differ); `Cargo.lock` is updated; `CHANGELOG.md` has the entry

## Updates (desktop)
- [ ] Repo secret `TAURI_SIGNING_PRIVATE_KEY` is set (`..._PASSWORD` only if the key has one; GitHub cannot store an empty secret, and an unset one reads as empty); the public key in `tauri.conf.json` matches it. Losing the key means installed apps can never update
- [ ] The `publish` job of the tag run publishes the release when every build succeeded (and sets Latest when it is the highest version); if any build failed it stays a draft: fix, re-run the failed jobs, and the job publishes. Otherwise publish the draft by hand (the feed is `releases/latest/download/latest.json`; a draft is invisible to it). The feed follows whichever release GitHub marks "Latest", which goes to the most recently *published* one: `latest.yml` re-marks the highest version as Latest whenever a release is published (0.9.0 was missed once because 0.7.7 was published after it); still check `gh release list` shows the new one as Latest
- [ ] With no pedal connected, the connection screen offers the new version (Download, then Install and restart or Later); nothing installs or restarts without a click. Unverified until a real release has been through this
- [ ] From the previous version: Settings > About > Updates > Check now offers the new one; Install and restart relaunches into it. Unverified until a real release has been through this
- [ ] iPad and Android do not self-update (TestFlight and the APK are manual)

## Connect
- [ ] Connect via USB: the preset list and chain appear; the About page shows a masked id (last four characters only)
- [ ] Disconnect and reconnect works; Disconnect with unsaved edits asks first

## Parameters and presets (allowed on hardware)
- [ ] Turn a block on and off (double-click a tile, or `B`); the pedal follows
- [ ] Move one dial or slider; the pedal follows and the value sticks after a refresh
- [ ] Global volume and tempo change; Tap tempo sets a sensible BPM
- [ ] Undo and redo after a few edits put the values back on the pedal (several values go out as one batched frame; undo, A/B and EQ resets have not been tried on a pedal)
- [ ] Hide or minimise the window for a minute and bring it back: the values refresh and nothing is lost (the poll pauses while hidden)
- [ ] Select a preset from the list, with the title-bar arrows and from the Live view footswitch buttons

## Chain edits
- [ ] Drag a block, add one by clicking an empty slot (Add effect), remove one; the chain is read back and matches the pedal
- [ ] While dragging a block or a preset, only that one item follows the pointer

## Preset management (throwaway presets only)
- [ ] Click an empty preset row (or right-click it, Create a preset here…): it asks for a name first, starts a blank preset, and the new preset has only the fixed amp, delay and reverb
- [ ] Right-click a preset, Save as...: it lands in the first empty slot and becomes active; the original is unchanged
- [ ] Drag a preset to a new place and onto an empty slot; the list read back from the pedal matches
- [ ] Change a parameter on a ZZ preset and Save; select another preset and back: the change is kept
- [ ] Right-click, Delete a ZZ preset: the slot is empty, later presets did not move, another preset is active

## Models and IRs on the pedal (amp, drive and IR lists confirmed over USB 2026-12-09 with throwaway entries)
- [ ] Repeat over Wi-Fi and Bluetooth with a throwaway amp model: send, rename, drag to reorder, copy off (byte-identical), delete; no other slot changes
- [ ] Drag a row onto another and onto an empty slot in the app, with editing on; the padlock off blocks dragging
- [ ] Do not delete or move the model the active preset uses (never tried)
- [ ] Info panel: set a name, tags and note on a library file; the list shows the name; sending uses it by default
- [ ] Settings > About > Unit report: save and copy; open the file and check it holds no key, password or Wi-Fi value
- [ ] Connect screen > *Trouble connecting?* > unit report over USB, Bluetooth and Wi-Fi with no unit connected: the report names the unit or says what failed, and holds no key, password or Wi-Fi value

## Hidden or refused on hardware (Settings > About > Development features off)
- [ ] No Live knob assignment and no factory reset in Settings
- [ ] Shown but refused with a reason on a pedal: the MIDI test (Send), editing a CC number, the Chain page's Clear chain and Load default ("Not enabled yet."), recalling an effect template. Nothing changes on the pedal when you try them
- [ ] The amp/drive/IR model picker opens and a choice is written (model select is confirmed over USB)
- [ ] Turning Development features on shows the hidden ones (knob assignment, factory reset, whole-setup backup, firmware card); they are unconfirmed: do not use them on a pedal you care about

## Read-only information (new, unverified on a pedal)
- [ ] Level meters (top bar, wide window): with a guitar plugged into input 1, the IN 1 bar moves and the peak marker holds for about 2 s; note which bar moves for each jack and whether OUT 1 and OUT 2 match the outputs. Over Wi-Fi and Bluetooth the bars update about 2 to 3 times a second and writes feel no slower
- [ ] Preset summary (under the preset list): volume, tempo, LED colour and blocks on match the pedal for a few presets (the colour should match the footswitch LED)
- [ ] Models and IRs: the slot counts match the pedal's own lists
- [ ] Connect screen over Bluetooth: the signal wording changes when you move the pedal away
- [ ] Settings > About > Pedal firmware: Check firmware reports the right state for the installed version; the app installs nothing

## Headphones
- [ ] Play through a connected input with headphones plugged in: they play that input; toggle Settings > Input and output > Headphones between Stereo and Mono / L and listen (what Mono / L does is unverified); change main Volume and confirm the headphones follow it (no independent headphone level exists in the node tree)

## Tuner
- [ ] Open the tuner: needle moves with a played note; change the reference pitch; switch needle/strobe
- [ ] Leave the tuner: the pedal is not left in tuner mode (check the pedal's screen), also after closing the window while it was open

## Live view
- [ ] Enter Live: editing locks; F1-F4 dials show amp Low, Mid, Treble, Gain and follow the pedal's knobs (about 5 Hz)
- [ ] Done / Esc leaves Live and restores the padlock as it was; with unsaved edits, switching preset warns "Unsaved edits will be lost"

## Bluetooth (repeat briefly)
- [ ] Connect via Bluetooth, change a parameter, select a preset, open the tuner

## Platforms not covered by this checklist
iPad (Bluetooth or Wi-Fi), Windows and Linux are built in CI but untested on hardware. The Android APK is built in CI and has never been run on a device ([android.md](android.md)). Languages other than English are machine-made drafts ([i18n.md](i18n.md)); switch Settings > Theme > Language to one and check the footer and Live for clipped text if the UI changed.
