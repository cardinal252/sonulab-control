# Live mode and the tuner

The stage view and the tuner. Back to the [guide index](README.md).

Screenshots are from the built-in demo (`pnpm dev`), which runs against the simulated unit.

## Live mode

A full-screen view for use on stage, opened from the toolbar. It shows the current preset name in large type with its bank and letter, and the tempo. The previous / next arrows step through presets, and the A / B / C footswitch buttons switch to the presets on the current bank with a tap.

The four dials mirror the pedal's F1 to F4 encoders and refresh about five times a second (the four values are read in one message); by default they control the amp's Low, Mid, Treble and Gain. The row at the bottom shows the signal chain with each block's on / off state. Editing is locked while you are in Live mode so nothing can be changed by accident, and the screen is kept awake where the platform allows it. **Done** or Esc returns to the editor with your previous lock setting restored, and **Tuner** opens the tuner from here.

![Live mode: preset, footswitches, F1 to F4 dials and signal chain](../screenshots/live.png)

**Setlists in Live.** Once you have made a setlist (Library > Setlists), Live shows a **Setlist** menu: choose which one is in Live, or *None* to step through the presets instead. The song panel shows "Song n of m", the song's note and what is next. The big arrows, the **Song** buttons, the arrow keys and Page Up/Down all step through the songs. From a preset that is not in the setlist, forward goes to the first song and back to the last.

![Live mode with a setlist: song, note, next song and the setlist menu](../screenshots/live-setlist.png)

**Notes view.** The **Notes** button shows the current song's note full screen with line breaks kept, for lyrics or a chord chart. **A−** and **A+** change the text size (it is remembered), and the Song buttons move through the setlist. **Controls** returns to the dials.

![Live Notes view: a chord chart at a readable size](../screenshots/live-notes.png)

**PDFs.** If a song has a PDF attached (in Library > Setlists), the Notes view shows the PDF instead of the text, with the song's note beneath it. The PDF is drawn on this device and limited to 60 pages and 16 megapixels a page, because setlist files can carry PDFs from other people.

![Live Notes view showing a PDF chord chart](../screenshots/live-pdf.png)

**Phone layout.** On a phone Live uses one row of footswitches with two-line names, the setlist panel above them, and the dials below.

<img src="../screenshots/phone-live.png" alt="Live mode on a phone" width="260">

A song's note can hold up to 20000 characters. In Library > Setlists the expand button beside a note opens it in a full-screen editor, which saves as you type; Done or Esc closes it.

![Full-screen note editor](../screenshots/note-editor.png)

## Tuner

The tuner reads the pedal's pitch detector (about 30 readings a second) and shows the note, how many cents sharp or flat it is, the detected frequency and the input level, as a needle or as strobe stripes. Open it with the tuning-fork icon beside the padlock in the bottom bar, or with **Tuner** in Live. Choose **Needle** or **Strobe** at the top, change the reference pitch (A4) with the minus and plus buttons, and switch the tuner on or off on the pedal itself; **Done** or Esc closes it. The tuner switch and the reference pitch work even while editing is locked. The app skips redrawing when nothing changes, and the main poll of the pedal pauses while the tuner or Live is open. A MIDI bridge rule can also switch the pedal's tuner on and off (see [Settings and MIDI](settings-midi.md)).
These two were captured from the demo with a simulated A2 reading 12 cents flat, since the demo has no audio input.

| Needle | Strobe |
|---|---|
| ![Tuner, needle display](../screenshots/tuner.png) | ![Tuner, strobe display](../screenshots/tuner-strobe.png) |
