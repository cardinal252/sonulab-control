# Models and IRs (TONE3000)

Finding, downloading and sending amp models and cab IRs. Back to the [guide index](README.md).

Screenshots are from the built-in demo (`pnpm dev`), which runs against the simulated unit.

## Models and IRs (TONE3000)

**Manage models and IRs…** on the Device page of Settings, or **Browse TONE3000…** at the foot of a model picker, opens the Models and IRs sheet. It has three tabs:

- **TONE3000** signs you in to [TONE3000](https://www.tone3000.com) through your browser and lists your Favorites, Created and Downloaded tones, with search and a Browse TONE3000 button for the whole catalogue. You can filter by format (NAM models, IRs or both) and NAM architecture. A tone's page shows its creator and licence, and each model has a Download button.
- **My library** lists the NAM models (`.nam`) and IRs (`.wav`) downloaded to this computer, with where each came from and a delete button. Files you drop into the library folder are listed too. An IR can be sent to an empty IR slot on the pedal.
- **On the pedal** shows what the pedal holds (its amp, drive and IR lists, and how many slots are used), read only.

![Models and IRs: signed in to TONE3000](../screenshots/models-tone3000.png)

![A TONE3000 tone with its creator, licence and downloads](../screenshots/models-detail.png)

Models and IRs belong to their creators, so check each licence before using one. These shots are from the demo, which uses a stand-in for tone3000.com. A real TONE3000 sign-in and downloads, and sending an IR to the pedal from this screen (only tried over USB, and refused on a real pedal for now), have not been tried end to end. Sending NAM models is not built yet. See [docs/tone3000.md](../tone3000.md).
