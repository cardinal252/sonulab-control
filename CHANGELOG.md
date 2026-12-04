# Changelog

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
