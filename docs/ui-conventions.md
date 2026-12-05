# UI conventions

Back to [development.md](development.md). Design source: [../design/README.md](../design/README.md).

- Editing starts unlocked. The padlock (bottom right, next to Tuner) locks it; Live mode locks it while open and restores it afterwards.
- Dials are the default control style. The Sliders/Dials choice lives in Settings > Theme, not on the editor.
- Chain view: 14 slots as tiles showing the name only; empty slots are plain dashed placeholders; there is no "+" on the wires (they are invisible drop targets while a block is dragged, with an accent bar showing the target); right-click or long-press opens the block menu (Edit, Replace, Turn on/off, Remove); the bin appears top right while dragging; fixed blocks (Amp, Delay, Reverb) carry a padlock badge.
- The Expression slot is shown as **Volume** or **Wah**, whichever is on.
- Colours come from tokens only (`design/tokens.json`); touch targets are at least 44 px; the small standard button is `pill-btn`.
- Settings > About > Development features gates unconfirmed features (for example editing MIDI CC numbers). They stay read-only on the pedal because the write policy refuses them.
- Every interactive element gets a `data-testid`. `app/src/App.test.ts` runs the whole UI against the simulator; each feature needs a test there or in `app/src/lib/*.test.ts`.
- Anything not checked on the real pedal, in a browser at full width, on Windows/Linux, over BLE, or on an iPad or Android device must be described as unverified.
