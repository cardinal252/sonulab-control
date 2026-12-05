# Changelog

## 0.4.1 - 2026-12-05

### Fixed
- Dragging: a block can be dropped on any gap or beside its group to leave parallel; the drag picture is centred on the pointer, drop strips are wider, and the drag no longer flickers when it starts.
- Touch (iPad, phone): blocks can be dragged again. Hold a block to lift it, then drag to a slot, a wire, the bin or a Parallel slot; release without moving for the menu. iOS no longer selects text or shows Copy / Look Up on a long-press.
- Dropping a block on the Parallel slot next to a locked block (the block before Delay, Delay itself) no longer fails with "locked in place".

### Changed
- The open Parallel slot is a tile-sized dashed "+", and dragging shows dashed insertion guides between blocks.

## 0.4.0 - 2026-12-05

### Added
- **Preset management on the pedal**, each confirmed over USB: right-click a preset for **Save as...**, **Delete** or Switch; drag presets to reorder (empty slots included); click an empty slot to start a **blank preset** and name it up front. Save as goes to the first empty slot or the one you pick.
- `stompctl` gains `save`, `select`, `move-preset`, `delete-preset`, `new-preset` and `save-as`.
- `stompsim --forward` records what another app sends to a real pedal (secrets redacted, localhost only).
- A MIDI test screen, Live knob assignment and F1-F4 behaviour, still unconfirmed on the pedal.

### Changed
- Unconfirmed controls (MIDI test, knob assignment, model picker, Settings actions and the Chain page) are hidden on a real pedal unless **Development features** is on; the simulator and demo always show them.
- Dragging a block or a preset now moves only that item instead of the rows after it.
- Presets lose their bin and pencil icons; use the right-click menu.

### Fixed
- Save as sent its keys in the wrong order for the pedal (`value` must come first), and the read-back after a store could miss the new preset.

## 0.3.0 - 2026-12-05

### Tests
- UI unit coverage with a ratcheted threshold, Rust coverage via `scripts/coverage-rust.sh`, a Playwright end-to-end suite (desktop, tablet and phone touch, WebKit) that records video of every gesture test, and CI that publishes the figures as README badges.

### Added
- **Parallel routing**: right-click a block, "Run in parallel with next" / "Run in series with next", or drag a block to the dashed "Parallel" slot that opens under another block (dropping a block onto a block swaps them). Blocks joined by parallel links are drawn as one stacked group; a run of links makes one group and a series link joins whole groups. The pedal stores a parallel link as `p`. It is allowed on the pedal, but only one link beside an empty slot has been tested there; real blocks, groups and the sound are unverified. Covered by `app/e2e/parallel.spec.ts`, which saves screenshots to `app/e2e-results/parallel-evidence/`.

### Fixed
- Touch: the long-press block menu closed again as soon as the finger lifted.
- The preset list did not refresh after reordering presets in the demo.

### Added
- **Wi-Fi / Ethernet connection**: "Connect via Wi-Fi" finds the pedal on the local network (mDNS) or connects to a
  `host:port` you type. Same write rules as USB and Bluetooth. `stompctl` gains `--wifi [HOST:PORT]` and `scan`.
  Tested against the simulator over loopback only; not yet confirmed on a real pedal.
- iOS/macOS Local Network permission text and Bonjour service declaration.
- **Join the pedal to Wi-Fi** from Settings, Device: network name and password (never kept or shown) and the pedal's state.
  Simulator only until confirmed on the pedal.

## 0.2.1

### Added
- **Chain edits on the pedal**: moving, removing and adding blocks now work over USB and Bluetooth (series only; the app
  refuses parallel routing on hardware until its token is confirmed). The chain is read back after each write.
- Right-click (or long-press) a block for a menu: Edit, Turn on/off, Remove; an empty slot offers Add effect.
- The bin sits at the top of the chain while dragging and highlights when a block is over it.

### Changed
- Chain grid: wider gaps (6, 4 or 3 blocks per line), empty slots are plain placeholders, the wire "+" is no longer drawn
  (wires stay invisible drop targets while dragging), block tiles show only the name, and the padlock on fixed blocks is a
  larger badge.
- The Expression block is now named **Volume** (or **Wah** when the wah is on).
- Editor: the on/off switch is left of the title; long option lists are compact dropdowns; with EQ faders the faders are
  taller and the other controls sit in a narrow right-hand column.
- Lock and Tuner moved to the bottom right; Tuner is reachable from Live and returns there; Live buttons match the rest.
- Preset level bar shortened; new settings cog icon.

## 0.2.0

### Added
- **Chain view** redesigned: the 14 slots on one wire from IN to OUT (wrapping onto more lines on smaller windows), coloured
  tiles with the block's name and value, **+** insert spots on every wire, drag to reorder or drop on the bin, fixed slots
  (Amp, Delay, Reverb) shown locked. Click a block to open its editor, click it again (or the x, or Esc) to close it;
  double-click (or press `B`) turns a block on or off. The editor can be dragged taller or expanded to near full screen.
- **Add effect** window: grouped by type with a search field and a type menu, and each effect's availability.
- **Tuner** view (needle or strobe), reading the pedal's pitch detector.
- **Live** view for performing: big preset name with bank and tempo, the three footswitch presets of the bank, previous
  and next, and four F1-F4 dials (default mapping amp Low, Mid, Treble, Gain, refreshed about five times a second).
  Editing is locked while it is open.
- **Settings** view (Tuner, Input, Misc, Ctrl, Theme, About).
- **Theme** page: dark, light or follow the system, an accent colour, and the default control style.
- Dials are now the default control style.

### Safety and privacy
- Writes to a real pedal (USB/Bluetooth) are limited to block parameters and on/off, global volume and tempo, preset
  select, and the tuner's power and reference. Chain edits, model select, preset save and reorder, Settings actions and
  anything under `root\sys` or `root\settings` (other than the tuner) work in the simulator only. The command-line tool
  enforces the same rule.
- After every chain write the router is read back, because the pedal echoes writes to fixed slots and then reverts them.
- The device id is masked and the licence key, password and Wi-Fi values never reach the web view.
- The frame reader refuses unbounded frames; a dead link no longer makes closing the app wait on timeouts.

### Known limits
See the README. Parallel routing is not part of this release (only a series chain is drawn).

## 0.1.0

First release: read-only browsing of the pedal over USB and Bluetooth, preset switching, parameter editing, the built-in
demo simulator and the `stompctl` command-line tool.
