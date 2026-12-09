# Editing: blocks, faceplates, Master and Global EQ

Everything about the main editing screen. Back to the [guide index](README.md).

Screenshots are from the built-in demo (`pnpm dev`), which runs against the simulated unit.

## Editor

Presets are listed on the left (search at the top) and the signal chain fills the main area. Click a block to open its editor below the chain; double-click it, or press B, to switch it on or off. Click an empty slot to add a block, drag a block onto another to swap them, or drag it to the bin at the top to remove it. Right-click a block (or long-press on a touch screen) for more. With a block focused, plain Left and Right move the focus along the chain and Shift+Left or Right moves the block; see [Keyboard shortcuts](shortcuts.md). Blocks the pedal fixes in place (Amp, Delay, Reverb) show a padlock and stay in their slots.

Editing starts unlocked when you connect. The padlock at the bottom right locks it; while it is locked you can browse and look, but not change anything (the tuner still works, see [Live mode and the tuner](live-and-tuner.md#tuner)). Changes are written as you drag a control, and **Save** stores them in the preset on the pedal.

The bar at the bottom shows the preset level and tempo and the connection. The volume, level and tempo numbers (including the master volume at the top) can each be edited in place: scroll the mouse wheel over it (hold Cmd or Ctrl for finer steps), or right-click it or press Enter to type a value (Up and Down step it, Cmd/Ctrl+Up and Down by a tenth, Enter keeps it, Esc cancels), and double-click it to reset it to its default. A big upward jump in output level is cut short and the app says so, and the tempo cannot be edited while an external MIDI clock drives it. The **USB**, **Wi-Fi** and **Bluetooth** icons show which connection is in use and whether the others were found, and clicking one switches to it. The demo shows them as "not checked". The tuning-fork icon beside the padlock opens the tuner.

![Bottom bar: preset level, tempo and the connection icons](../screenshots/bottom-bar.png)

![Desktop with dial controls: the Amp block](../screenshots/dials.png)

Parameters can be shown as dials, as above, as sliders, or on faceplates. Choose the control style on the Theme page in [Settings](settings-midi.md); it is kept on this computer only. Sliders:

![Desktop: preset list, signal chain and parameter sliders](../screenshots/main.png)

**Faceplates** draw the amp and the effect blocks as the real thing: the Amp as a head and cab, the Compressor and other effects as pedals, the EQ as a graphic EQ with a slider per band, and so on. The knobs and sliders on them are the block's real parameters. Anything a faceplate doesn't draw (capture menus and the extra parameters) stays below it as dials.

| Amp | Compressor |
|---|---|
| ![Faceplate: amp head and cab](../screenshots/face-amp.png) | ![Faceplate: compressor pedal](../screenshots/face-pedal.png) |

![Faceplate: graphic EQ](../screenshots/face-eq.png)

**Dual Amp.** Under the amp's plate is a Dual Amp switch. While it is off the section is one line. Switch it on and it opens a second capture with a pan for each amp, and a second plate stacked below the first, so both amps' knobs stay full size.

![Amp with Dual Amp switched on: Model 2, the two pans and a second plate](../screenshots/dual-amp.png)

The second amp's controls are new: they work in the demo, but changing them has not been tried on a real pedal.

## Master and Global EQ

The **OUT** tile at the end of the signal chain opens the Master panel: the pedal's volume and tempo, and below them the **Global EQ**. It has an on/off switch, a curve showing the combined response, a numbered handle for each of the four bands, and a tab per band with gain, frequency, Q and type. Drag a handle (frequency across, gain up and down), or focus it and use the arrow keys (Shift for bigger steps). Low-pass and high-pass cuts move in frequency only and have a slope of 6, 12, 18 or 24 dB per octave. The curve is drawn from standard filter maths, so it is an approximation of what the pedal's filters do. **Flatten** sets every band to 0 dB.

The Global EQ applies to the whole pedal rather than to one preset, so changing it does not mark the preset as edited.

![Master panel with the Global EQ curve](../screenshots/master-global-eq.png)

The Global EQ's parameters were read from a real pedal (firmware 2.2.4), and the project author has tried it on one (see the [changelog](../../CHANGELOG.md)); other firmware versions and platforms are untested. The Rust simulator does not have them yet; the browser demo does. See [docs/write-policy.md](../write-policy.md).

**Resetting a band.** Right-click a band's handle or tab (or press the Menu key on it) for **Reset gain to 0 dB** or **Reset band**, or use the same two buttons under the band's controls. *Reset gain* sets only the gain and is not offered for low-pass and high-pass cuts, which have none. *Reset band* puts gain, frequency, Q, type and slope back to the pedal's defaults. The Parametric EQ block has the same two resets on each of its bands; there a reset is one undo step and marks the preset as edited without saving it. The Global EQ belongs to the whole pedal, so its resets are not in undo.

![Right-click menu on a Global EQ band: reset gain or reset the band](../screenshots/eq-band-menu.png)

The band resets have only been tried in the demo, the simulator and automated tests, not on a real pedal.

| Tablet / iPad | Phone |
|---|---|
| ![Tablet layout](../screenshots/tablet.png) | <img src="../screenshots/phone.png" alt="Phone layout" width="260"> |

## Parallel routing

A block can run alongside the next one instead of after it: right-click it and choose to run it in parallel with the next block, or drag it to the dashed + slot (tile-sized) that opens under a block while you drag. While you drag, dashed guides between blocks show where it can be inserted. On a touch screen, hold a block for a moment to lift it, then drag; let go without moving for the block menu. The chain then splits into two lanes that rejoin afterwards. Parallel routing works on the pedal but has only been lightly tested there; see [docs/write-policy.md](../write-policy.md).

![Parallel routing: Chorus and Overdrive in two lanes](../screenshots/parallel.png)

**Faces view.** The Grid / Faces toggle above the chain swaps the tiles for each block's faceplate in a strip you scroll sideways, in signal order, at 75 % with zoom. Parallel blocks stack in one column and scroll down.

| Faces | Parallel in Faces |
|---|---|
| ![Chain Faces view](../screenshots/chain-faces.png) | ![Chain Faces view: parallel blocks stacked](../screenshots/chain-faces-parallel.png) |

With **Dual Amp** on, the second amp's plate is stacked under the first in the strip, with its own switch, and the rest of the chain stays level.

![Faces view: the amp with its Dual Amp plate stacked below](../screenshots/chain-faces-dual.png)
