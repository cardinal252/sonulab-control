# Captures and IRs (TONE3000)

Finding, downloading and sending amp captures and cab IRs. Back to the [guide index](README.md).

Screenshots are from the built-in demo (`pnpm dev`), which runs against the simulated unit.

## Captures and IRs (TONE3000)

**Captures and IRs…** in the Settings sidebar, **Manage captures and IRs…** on the Device page of Settings, or **Browse TONE3000…** at the foot of a capture picker opens the Captures and IRs sheet. It has three tabs:

- **TONE3000** signs you in to [TONE3000](https://www.tone3000.com) (it opens tone3000.com in your web browser, and the app waits for you to finish there) and lists your Favorites, Created and Downloaded tones, with search and a Browse TONE3000 button for the whole catalogue. You can filter by format (NAM captures, IRs or both) and NAM architecture. A tone's page shows its creator and licence, and each capture has a Download button.
- **My library** lists the NAM captures (`.nam`) and IRs (`.wav`) downloaded to this computer, with where each came from and a delete button. Files you drop into the library folder are listed too. Each file has an info button: its own name (shown instead of the file name), tags, a note, and its size and source; the list can be filtered by name, tag or note, and **Select all** ticks every file shown; **Open folder** shows where the files are. An IR can be sent to an empty IR slot on the pedal (**Send to pedal…**: pick the slot and a name; only 48 kHz mono IRs are accepted, and the first 2048 samples are used, as VoidX does).
- **On the pedal** shows what the pedal holds (its amp, drive and IR lists, and how many slots are used). With editing on, drag a row to reorder it, rename it (pencil), delete it (trash, asks first) or copy an amp or drive capture off the pedal into the library (IRs cannot be copied off). Tried on a real pedal over USB for all three lists on 2026-12-09; not yet over Wi-Fi or Bluetooth.

![Captures and IRs: signed in to TONE3000](../screenshots/models-tone3000.png)

![A TONE3000 tone with its creator, licence and downloads](../screenshots/models-detail.png)

A build made without a TONE3000 key cannot browse TONE3000 (the sheet says so); the library and sending IRs still work.

Captures and IRs belong to their creators, so check each licence before using one. These shots are from the demo, which uses a stand-in for tone3000.com. A real TONE3000 sign-in and downloads have not been tried end to end. Sending an IR to an empty slot is allowed on a real pedal and was tried over USB (2026-12-06) with a captured VoidX upload as the reference; it has not been tried over Wi-Fi or Bluetooth, and the app cannot delete or rename an IR on the pedal. Sending NAM captures is not built yet, and choosing a capture on a real pedal needs **Development features** and is still refused (see [Known limits](limits.md)). See [docs/tone3000.md](../tone3000.md).
