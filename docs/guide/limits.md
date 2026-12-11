# Known limits and what has been tried

Back to the [guide index](README.md). The app sends only the writes that have been tried on a real pedal. Everything else works in the demo and the built-in simulator, and is refused (with a reason) on a real connection. This page is the user-facing summary; the full record, with dates and test details, is in [write-policy.md](../write-policy.md).

## Sent to a real pedal

| What | Status |
|---|---|
| Block parameters and on/off, global volume, tempo | Allowed. |
| Selecting a preset; the tuner's power and reference pitch | Allowed. The tuner switch works while editing is locked. |
| Several writes in one message (MIDI bridge sweeps, undo, A/B, effect templates, EQ resets; desktop app) | Up to 16 writes in one message, tried 2026-12-07 over USB and Wi-Fi (about 21 ms whatever the count). Not tried over Bluetooth. |
| Chain edits: move, add, replace, remove | Allowed. |
| Save the current preset | Tried over USB (2026-12-05); also reported working. |
| Save as, new preset, reorder, delete | Tried over USB only. |
| Parallel routing | Allowed, lightly tested: it was reported to work, but real block pairs, groups of three or more, and how they sound are not recorded. |
| Wi-Fi join (Settings > Device) | The app's own join was tried on a pedal (2026-12-05) and the user reported it worked. Only the `DISCONNECTED` and `CONNECTED` states are known. |
| Assign a CC to a controller | Tried over USB. What the pedal does with the CC afterwards has not been tested. |
| Send an IR to an empty IR slot | Tried over USB (2026-12-06). The app cannot delete or rename an IR on the pedal. |
| MIDI bridge (live writes) | Tried with a CC through the macOS IAC loopback over USB. A physical keyboard has not been tried. It runs on desktop and iPad (CoreMIDI), not Android. Listening on all inputs at once and the tuner on/off rule are untested with real controllers (see below). |
| MIDI into the pedal's 3.5 mm jack | Not tried here. The app cannot send to it; the pedal's own CC and program change maps, and what a CC does through a controller, are unconfirmed. Its 3.5 mm MIDI output has no settings. |
| Global EQ | Tried on a real pedal by the author (firmware 2.2.4). |

## Demo and simulator only

- Choosing amp and drive captures on a pedal, and sending captures (`.nam`) to it.
- Applying a snapshot, creating a preset from one, and importing a preset file.
- Effect templates (visible, but recalling one is refused on a real pedal) and the whole-setup backup and restore (behind Development features).
- Editing the CC and program numbers on Settings > MIDI (editable on screen; the app refuses the writes on a real pedal).
- The MIDI test message (visible; sending is refused on a real pedal), the Settings > Chain actions (clear chain, load default: they only say "Not enabled yet." for now), assigning the Live knobs and the factory reset. **Development features** in Settings > About shows the last two on a real pedal's screen, but the pedal's own protections still refuse them.

## Not yet tried on a real pedal

Undo, redo and A/B; the whole-pedal backup (**Back up whole pedal…**) and the whole-setup bundle; Dual Amp controls; the Global EQ band resets; the MIDI bridge's tuner rule and listening on several inputs with two physical controllers; in-app updates (none has been installed end to end yet); connection diagnostics; firmware 2.5.3 pedals (the read-reply fix is tested over USB only; Wi-Fi and Bluetooth are not); the interface translations (machine-made drafts, not reviewed by native speakers); PDFs on setlist songs on iPad and Android; a real TONE3000 sign-in and downloads; the Library's Save dialog on Windows and Linux; saving on iPad and Android; the backup's mute (the global volume goes to minimum and back while it runs), the level meters (which meter node is which channel, units and read cost), the preset summary's LED colour read, the Bluetooth signal values on the connect screen, and the firmware check against a real pedal.

## Platforms

| Platform | Connection | Status |
|---|---|---|
| macOS | USB, Bluetooth, Wi-Fi | Where the project is developed and tested. In-app updates are desktop only. |
| Windows, Linux | USB, Bluetooth, Wi-Fi | Built in CI. Not tried on hardware. |
| iPad | Bluetooth, Wi-Fi (not USB) | Built in CI. Not tried on hardware. MIDI bridge supported (CoreMIDI, not run on an iPad). Updates come through TestFlight. |
| Android | Wi-Fi only (Bluetooth and USB are not built) | Built in CI. Not tried on a device. No MIDI bridge. Updates come through the APK. See [android.md](../android.md). |
| Browser | Demo only | `pnpm dev`. |

Faceplate fonts (the script logos) have not been checked on iPad, Android, Windows or Linux.
