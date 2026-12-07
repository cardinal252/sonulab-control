# Known limits and what has been tried

Back to the [guide index](README.md). The app sends only the writes that have been tried on a real pedal. Everything else works in the demo and the built-in simulator, and is refused (with a reason) on a real connection. This page is the user-facing summary; the full record, with dates and test details, is in [write-policy.md](../write-policy.md).

## Sent to a real pedal

| What | Status |
|---|---|
| Block parameters and on/off, global volume, tempo | Allowed. |
| Selecting a preset; the tuner's power and reference pitch | Allowed. |
| Chain edits: move, add, replace, remove | Allowed. |
| Save the current preset | Tried over USB (2026-12-05); also reported working. |
| Save as, new preset, reorder, delete | Tried over USB only. |
| Parallel routing | Allowed, lightly tested: it was reported to work, but real block pairs, groups of three or more, and how they sound are not recorded. |
| Wi-Fi join (Settings > Device) | The app's own join was tried on a pedal (2026-12-05) and the user reported it worked. Only the `DISCONNECTED` and `CONNECTED` states are known. |
| Assign a CC to a controller | Tried over USB. What the pedal does with the CC afterwards has not been tested. |
| Send an IR to an empty IR slot | Tried over USB (2026-12-06). The app cannot delete or rename an IR on the pedal. |
| MIDI bridge (live writes) | Tried with a CC through the macOS IAC loopback over USB. A physical keyboard has not been tried. It runs on desktop and iPad (CoreMIDI), not Android. |
| Global EQ | Tried on a real pedal by the author (firmware 2.2.4). |

## Demo and simulator only

- Choosing amp and drive models on a pedal, and sending models (`.nam`) to it.
- Applying a snapshot, creating a preset from one, and importing a preset file.
- The whole-setup backup and restore (also behind Development features).
- The MIDI test message, assigning the Live knobs, and the Settings actions (clear chain, load default, factory reset). **Development features** in Settings > About shows them on a real pedal's screen, but the pedal's own protections still refuse them.

## Not yet tried on a real pedal

Undo, redo and A/B; the whole-pedal backup and the whole-setup bundle; Dual Amp controls; the Global EQ band resets; the MIDI bridge's tuner rule and listening on several inputs with two physical controllers; in-app updates (the first real update is still to come); connection diagnostics, and firmware 2.5.3 pedals; PDFs on setlist songs on iPad and Android; a real TONE3000 sign-in and downloads; the Library's Save dialog on Windows and Linux; saving on iPad and Android.

## Platforms

| Platform | Connection | Status |
|---|---|---|
| macOS | USB, Bluetooth, Wi-Fi | Where the project is developed and tested. |
| Windows, Linux | USB, Bluetooth, Wi-Fi | Built in CI. Not tried on hardware. |
| iPad | Bluetooth, Wi-Fi | Built in CI. Not tried on hardware. MIDI bridge supported. |
| Android | Wi-Fi only (Bluetooth and USB are not built) | Built in CI. Not tried on a device. See [android.md](../android.md). |
| Browser | Demo only | `pnpm dev`. |

Faceplate fonts (the script logos) have not been checked on iPad, Android, Windows or Linux.
