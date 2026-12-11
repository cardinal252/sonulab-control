# Presets, undo and the Library

Managing presets on the pedal, and the snapshots, backups and setlists kept on your computer. Back to the [guide index](README.md).

Screenshots are from the built-in demo (`pnpm dev`), which runs against the simulated unit.

## Presets

Right-click a preset in the list (or long-press it on a touch screen) for its menu. Editing must be unlocked for anything that changes the pedal's stored presets.

- **Switch to this preset** loads it. If the current preset has unsaved edits you are asked whether to save them, discard them, or cancel.
- **Save as…** stores a copy of the sound, including any unsaved edits, under a new name in the first empty slot, and switches to it.
- **Delete…** empties the slot after a confirmation. Later presets do not shift, and the last remaining preset cannot be deleted.
- **Create a preset here…** (on an empty slot, or just click it) asks for a name first and starts a blank preset there, not a copy of the current sound.
- **Export…** (right-click or long-press a preset) asks where to save its sound as a `.stomppreset.json` file; a preset that is not the active one is loaded first. **Import…** (above the list) reads such a file into the first empty slot as a new preset, applies it and saves. A backup file, or several files, go to the Library instead. Import is refused on a real pedal until it has been tried there (see [docs/write-policy.md](../write-policy.md)); export works everywhere.
- **Select** (above the list) lets you tick several presets, or Cmd/Ctrl-click them, or Shift-click to take a range. **Export…** then saves the chosen presets together in one `.stompbackup.json` file, with their slot numbers, which the Library can import again. Selecting only chooses what to export: it never switches presets or writes to the pedal, though exporting reads each preset from the pedal in turn.
- **Reorder** by dragging a preset: drop it on the middle of another to swap them, or on the top or bottom edge to move it between two.
- **Save** in the toolbar stores your edits to the current preset on the pedal. An orange dot in the list and "Edited" under the preset name show that there is something unsaved.

| Preset menu | Save as |
|---|---|
| ![Preset menu: switch, save as, delete](../screenshots/preset-menu.png) | ![Save as: name the copy](../screenshots/preset-saveas.png) |
| **Delete** | **Unsaved changes** |
| ![Delete confirmation](../screenshots/preset-delete.png) | ![Save, discard or cancel when switching presets](../screenshots/preset-unsaved.png) |

![Preset list in select mode, with two presets ticked](../screenshots/preset-select.png)

Save as, new, reorder and delete have only been tried on a real pedal over USB; the plain Save of the current preset was tried on one over USB (`stompctl save`, 2026-12-05) and the user reported on 2026-12-06 that Save works. See [docs/write-policy.md](../write-policy.md).

## Undo, A/B and the library

The toolbar's undo and redo arrows and **A/B** button sit at the top left, and the books icon opens the Library.

![Toolbar: undo, redo and A/B](../screenshots/undo-ab.png)

- **Undo / redo** (Cmd/Ctrl+Z, Shift+Cmd/Ctrl+Z) step back through your edits to the current preset, including chain changes. **A/B** flips the pedal between the preset as saved and your edits without storing anything. Cmd/Ctrl+S saves.
- **Snapshots** are the sound of a preset (every parameter, the chain and the captures), kept on this computer. Keep the current sound, add a note, compare a snapshot with the preset on screen, apply it to the current preset, create a new preset from it, or export it to a `.stomppreset.json` file and import it again. **Settings > Device > Back up whole pedal…** saves every preset to one file, which the Library can import.
- **Changes** lists what differs from the saved preset.
- **Effects** (a Library tab; recalling one on a real pedal is refused for now): effect templates, the settings of one effect such as a delay, kept from a block's **Templates** menu and recalled onto the same kind of effect in any preset, or added from **Add effect…**. The tab renames, exports, imports and deletes them. Recalling or placing one is refused on a real pedal until it has been tried there.
- **Setlists** put presets in song order, each with an optional song name, a note (capo, tuning, cues) and, if you like, a PDF chart or lyrics (the **PDF** button beside the note). The PDF is kept on this device only and shows in Live's Notes view; setlists can be exported (**Export this** or **Export all**) to a file and imported (**Import…**) on another device, which carries the PDFs too as far as the file size limit allows. Imported setlists are added next to yours and never replace them. Tick *Use in Live* (or choose it in Live mode itself) and Live steps through the list; see [Live mode](live-and-tuner.md#live-mode).

![Library: snapshots, with a comparison against the current sound](../screenshots/library-snapshots.png)

| Changes | Setlists |
|---|---|
| ![Library: changes since the saved preset](../screenshots/library-changes.png) | ![Library: a setlist with song names and notes](../screenshots/library-setlists.png) |

**Whole setup** (a development feature: turn on Settings > About > Development features to see it). Settings > Device > Whole setup saves one `.stompbundle.json` file with your Library snapshots and notes, setlists (song notes and PDFs), MIDI bridge rules, capture and IR notes and effect templates, and, if you tick it, every pedal preset. The file says what it holds and what it leaves out: F1-F4 and controller mappings (the pedal does not expose them to this app yet), MIDI port names, Wi-Fi details, the licence key, unsaved edits and the capture files themselves. "Restore a saved setup…" shows a preview before anything is stored: what will be added, what is already here, setlist presets or MIDI rule targets the connected pedal does not have, and captures it does not hold. Nothing you have is replaced, and nothing is written to the pedal; pedal presets arrive as Library snapshots to apply from there. The separate preset, backup, setlist and rules files still work.

Applying a snapshot or creating a preset from one works in the demo and simulator; it is refused on a real pedal until it has been tried on one (see [docs/write-policy.md](../write-policy.md)). Exporting asks where to save the file (the desktop app shows the system Save dialog; cancelling saves nothing). Not yet tried on a real pedal: undo and A/B, and the whole-pedal backup. Undo, redo, A/B, effect templates and EQ resets send their changed parameters as one batched message where the desktop app can (see [Known limits](limits.md)).
