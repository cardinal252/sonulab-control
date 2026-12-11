# Changelog

## Unreleased

## 0.9.8 - 2026-12-11

### Added
- **Firmware install (Development features, simulator only).** Settings > About > Pedal firmware can choose a `.upd` file (or the vendor's zip) and send it to a pedal in update mode, with progress; `stompctl firmware-update FILE [check]` does the same from the command line. The format was recorded from VoidX over USB; our sender is **refused on a real pedal** until it has been tried on one. Not tried on a pedal.
- **Unit report from the start screen** (*Trouble connecting?*): pick USB, Bluetooth or Wi-Fi and it reads the unit once without connecting the app and notes what failed, so a unit the app cannot use still gives something to send. Read only; refused while a unit is connected. Not yet tried on a real unit.

### Changed
- **Five things are no longer behind Development features:** effect templates (Templates menu, the Library's Effects tab and the picker's Templates group), editing the CC numbers on Settings > MIDI, choosing a capture or IR (the model picker), the Settings > Chain actions, and the MIDI test. This only shows the controls: the write policy is unchanged, so on a real pedal the app still refuses a template recall, a CC edit and the MIDI test and says why (model select was already confirmed over USB). The Chain actions (Clear chain, Load default) are not built: they only say "Not enabled yet." The factory reset (Danger zone), Live knob assignment, whole-setup backup and the firmware card stay behind Development features.
- **The Pedal firmware card (Settings > About) is now a Development feature.** It shows only with *Development features* on, and the startup look at the vendor's page happens only then. The check itself is unchanged and still read-only.

## 0.9.7 - 2026-12-09

### Changed
- **Captures and IRs moved from Settings to the Library, and rebuilt.** The Library sheet has a **Captures and IRs** tab and a separate **TONE3000** tab. Captures and IRs shows your files beside the pedal's slots in one screen, with a tab each for Amp captures, Drive captures and IRs; drag a file onto an empty slot to send it. The capture in use is an orange **Revert** pill when it differs from the preset's saved one. Settings no longer has an entry for it.

### Fixed
- **IR upload on current firmware.** The IR list's data piece size (its `chunk` field) is now followed: it is 1024 on a pedal read 2026-12-09 and was 128 in older captures. Sending 128-byte pieces made the pedal refuse the upload at the first data piece (nothing was written); with 1024 an IR went in on the real pedal.

### Added
- **Info panel on library files.** An info button on each file opens its own name (shown in the list instead of the file's name, and used as the default name on the pedal), tags, note, file name and size and where it came from. A **Select all** tickbox sits above the list.
- **`stompctl rename-model-long`** (experimental): renames with a name up to 127 characters, to find the pedal's real name limit.
- **Manage what is on the pedal.** Each filled slot in the pedal list is dragged to a new place to reorder it, and has buttons to rename it, delete it (asks first) and, for amp and drive captures, copy it off the pedal into the library (folder **From pedal**). The requests are what VoidX sent, captured 2026-12-09. Tried on a real pedal over USB (2026-12-09, throwaway captures): copy-off, rename, reorder (a swap and a three-slot move) and delete all worked and left the rest of the list untouched, so they are **on for amp captures, drive captures and IRs**. (Uploading a capture to the drive list, and copying one off it, were also tried on the pedal and worked.) IRs cannot be copied off (what the pedal returns for them was never captured). `stompctl pull-capture`, `rename-capture`, `delete-capture` and `move-capture` do the same from the command line.
- **Folders in My library.** Captures and IRs can sit in folders (one level) inside the library: zip imports keep the folder each file was in, or use the zip's name; a folder button on each row (or **Move selected**) moves files into an existing or new folder, and the empty name takes them back out. Folders fold shut, an emptied folder disappears, and notes and tags follow the file. They are real folders under the library folder; the pedal has none.
- **Multi-select send.** Tick files in My library and **Send selected** fills the next empty slots with just those.
- **Presets import from zips.** Library > Snapshots > Import file… takes several `.json` preset or backup files and `.zip` archives of them at once; files in a zip that are not presets are counted and skipped. The presets sidebar's import button takes zips too, and importing several files no longer stops at the first one that is not a preset.
- **Bulk add and send of captures and IRs.** My library has **Add files…**: pick several `.nam`, `.wav` or `.zip` files (zips are read, with zip-slip, size and entry-count limits) and they are sorted into captures and IRs by extension. **Send all new captures** and **Send all new IRs** fill the next empty slots one after another. Uploading `.nam` captures to the pedal is enabled: the upload format was decoded from a VoidX capture and confirmed over USB 2026-12-09 (four captures sent, one played). `stompctl send-capture` and `stompctl select-capture` are the command-line versions.
- **On the pedal tab** is a numbered slot table per list with a filter and a **Use** button that loads a capture or IR into the editor (capture select confirmed over USB 2026-12-09). Rename, delete, reorder and copy-off are listed under "Manage what is on the pedal".
- **Unit report** (Settings > About): saves or copies a text file describing the connected unit (name, firmware, the node tree and which nodes the app expects but the unit lacks) with an optional note, so a StompStation Core, PRO or Original can be sent to the developer for support. Made from what the app has already read; it sends nothing. The licence key, passwords, Wi-Fi network and password, device id, alias and your preset names are removed before the text exists. Not yet tried in the desktop app on a pedal.
- **Firmware check for the Core**: a connected Core is compared with the vendor's StompStation Core page (`s_core_*` downloads). Read only; the app still does not install firmware.

## 0.9.6 - 2026-12-08

### Changed
- **Backups mute the pedal.** A whole-pedal backup, or exporting chosen presets, sets the global volume to its minimum while it steps through the presets and puts it back afterwards (also if the backup fails or is cancelled). If putting it back fails the app says the pedal may still be muted. Tested against the simulator; a community tester is trying it on a real pedal with 0.9.6, so it is unconfirmed until they report.

### Fixed
- **The app stopped following the pedal.** The pedal gives each change to whichever read arrives first, whatever path it names, and the app's level-meter reads (every 150 ms over USB) took changes before the main refresh could see them, so a knob or block moved on the pedal showed late or never (the app could end up on an old value). The meter read now reads the app's values first in the same request and applies what it finds. Found by reading the real pedal over USB (a meter read first hid the change, a `root\\app` read first returned it) and covered by a store test; after the fix the app followed the volume knob, a block switched on and off, and other parameters on a real pedal over USB (checked by the user on 0.9.6); not tried over Bluetooth or Wi-Fi.

## 0.9.5 - 2026-12-08

### Known issue
- **The app can miss changes made on the pedal** (a knob or block moved on the pedal shows late, or never). The level meters read the pedal every 150 ms over USB and took changes before the main refresh saw them. Fixed in 0.9.6; update to that.

### Fixed
- **The app could miss a change made on the pedal.** The pedal reports each change only once. If the app's background read arrived while it was busy with a preset or chain operation, the app threw the reply away and never showed that change (for example a block switched on or off on the pedal) until it changed again. The changes are now kept and shown on the next read, unless you have changed that value yourself in the meantime. Covered by a store test with a simulated reply; not tried on a real pedal, so unverified there, over Bluetooth, or on iPad and Android.

### Added
- **Update banner while connected.** When a newer version is available, a banner with Download and Later now shows above the editor, not only on the connect screen. Component test only; the real updater was not run.

### Tests
- Poll test for a change held back during an operation; component tests for the update banner. No pedal writes.

## 0.9.4 - 2026-12-08

### Known issue
- **The app can miss changes made on the pedal** (a knob or block moved on the pedal shows late, or never). The level meters read the pedal every 150 ms over USB and took changes before the main refresh saw them. Fixed in 0.9.6; update to that.

### Added
- **Settings icons and keys.** Each section in the Settings list now has an icon, and the list works from the keyboard like the effects chain: Up/Down step through the sections, Cmd/Ctrl+, moves focus into the section's controls, and Esc goes back to the list and then closes Settings (an open dialog, the Models and IRs sheet or the Library takes the Esc first). Settings opens with focus on the current section. Tried in a desktop browser with the demo only; not tried with a screen reader, on a real pedal, on Windows or Linux, or on an iPad or Android device. No new text and no pedal writes.

### Tests
- Component tests for the icons (drawn as SVG), Up/Down, Cmd+, and the two-step Esc.

## 0.9.3 - 2026-12-08

### Known issue
- **The app can miss changes made on the pedal** (a knob or block moved on the pedal shows late, or never). The level meters read the pedal every 150 ms over USB and took changes before the main refresh saw them. Fixed in 0.9.6; update to that.

### Fixed
- **Connect and disconnect races.** Disconnecting while a connection is still opening now cancels it instead of letting the pedal reappear a moment later; a second connect request waits for the one in flight; and a command queued before a disconnect or a newer connect is refused rather than run on the wrong connection. Closing the window no longer waits for a stuck request. Covered by simulator and fake-transport tests; not yet tried on a real pedal, over Bluetooth, or on Windows, Linux, iPad or Android.
- A Wi-Fi pedal that closes the connection is now reported as a dropped link (an I/O error), so the app marks the link broken like it does for other lost connections.

### Changed
- The release workflow uses `tauri-apps/tauri-action` v1. Not yet run on a real release build: check that the update feed (`latest.json`) is still produced and that the in-app updater finds the new version.

### Tests
- Fault-injection tests: scripted client faults, real TCP wire faults and a Bluetooth drop (fake worker). No new pedal writes.

## 0.9.2 - 2026-12-08

### Known issue
- **The app can miss changes made on the pedal** (a knob or block moved on the pedal shows late, or never). The level meters read the pedal every 150 ms over USB and took changes before the main refresh saw them. Fixed in 0.9.6; update to that.

### Added
- **Command palette** (Ctrl/Cmd+K): find actions, blocks and presets by typing; write actions are greyed with the reason while editing is locked.
- **Live: tap blocks** (Live header, off by default): the chain pills become buttons that switch a block on or off, the only write Live allows while editing is locked.
- **Headphones** (Settings > Input and output): Stereo / Mono / L as plain options with a note, and the write is allowed on the pedal after a controlled USB test (set, read back, restored). What Mono / L sounds like is unverified.
- **App updates on the connection screen** (desktop): with no pedal connected, a newer app version is offered with *Download* and *Later*; downloading is separate from installing and nothing restarts without a click. Not yet tried end to end with a real signed release.
- **Level meters** (top bar, wide layout): input and output peaks with a 2 s peak hold, read-only. The pedal's meter nodes are not yet checked on hardware.
- **Preset summary** (under the preset list): volume, tempo, footswitch LED colour and which blocks are on for the loaded preset. Read-only.
- **Room on the pedal** (Models and IRs): slot counts next to the files you could send, and a bar per list on the pedal tab.
- **Bluetooth signal** on the connect screen, in words and dBm. Wi-Fi and USB show none.
- **Settings list** has group headings and a one-line description under each section.
- **Firmware check** (Settings > About > Pedal firmware): compares the connected pedal's firmware with the versions on the vendor's StompStation PRO page and says whether a newer one is listed; with *Check for updates at start* on it looks when About is opened. It reads that page only: it downloads no firmware, writes nothing to the pedal and opens the vendor's page for you to follow their guide. The app does not install firmware yet (the update commands have never been captured). Tried against the live page's links only; not run in the desktop app on a pedal.

## 0.9.1 - 2026-12-07

### Changed
- **Settings text in every language.** The pedal's own labels on the Input and output, Controllers, Tuner and Chain pages are now translated (for example "Digitale Verstärkung (Eingang 1)", "Vorderer Pedalanschlag", "Kette löschen"), as are the Yes/No and encoder direction values. The controller address reads "CC number" while the source is MIDI CC. German comes from a customer's review; the other languages are still drafts.
- The controller CC number shows as a whole number (32, not 32.0); the measured tuner frequency and the reference pitch show "Hz".

### Fixed
- In-app updates found nothing because GitHub marked v0.7.7 as the latest release, so the update feed served 0.7.7. A new workflow (`latest.yml`) now marks the highest version as Latest whenever a release is published.

## 0.9.0 - 2026-12-07

### Added
- **Language support:** the whole interface can be shown in German, Dutch, Italian, French, Spanish or Czech (Settings > Theme > Language; "Auto" follows the system). The translations are machine-made drafts that need a native speaker's review; English is the fallback for anything missing. Rust and Tauri messages and the user guide are not translated yet (docs/i18n.md).
- **Batched writes.** Several parameters written together (a MIDI bridge sweep, an effect template, undo, A/B compare) are sent to the pedal as one message of up to 16 writes instead of one round trip each; Live mode's four dials are re-read in one message too. Measured over USB: 2 to 16 writes took the time of one (about 21 ms). `stompctl latency-batch` repeats the measurement. Not measured over Wi-Fi or Bluetooth.

### Fixed
- Firmware 2.5.3 over USB runs consecutive `read` answers together on one line; they are now split into their records, so refreshes and Live no longer miss values. Not tried over Wi-Fi or Bluetooth.
- A Svelte warning about the transport list in the footer.
- The main poll of the pedal pauses while the window is hidden, and the tuner skips redraws when nothing changed, so a background window no longer keeps talking to the pedal.

### Known gaps
- If the connection fails part way through a batch of more than 16 writes, the whole batch is reported as failed although the first 16 were sent (the link is marked broken either way).

## 0.8.0 - 2026-12-07

### Added
- **MIDI bridge listens on all inputs.** Every computer MIDI input port is listened on at once (untick any you do not want), so several controllers, a USB hub or a chained or merged port work; rules still match channel and CC, so controllers need different channels. Not tested with two physical controllers. Whether the pedal's own USB port can host a MIDI hub is untested and not claimed.
- **Per-band EQ resets (#20).** In the Parametric EQ block and the Global EQ, each band has **Reset gain to 0 dB** (gain only; hidden for LP/HP cuts) and **Reset band** (gain, frequency, Q, type and slope back to the pedal's defaults), as buttons and on the right-click or Menu-key menu. The block's reset is one undo step and marks the preset Edited without saving; the Global EQ is device-wide so it is not in undo. Simulator and tests only: writing the Global EQ from this app is unverified on a real pedal.
- **Whole-setup backup** (Settings > Device > Whole setup, behind Settings > About > Development features until tried on a pedal): one `.stompbundle.json` file with Library snapshots and notes, setlists with song notes and PDFs, MIDI bridge rules, model and IR notes and effect templates, and optionally every pedal preset. A manifest in the file lists what it holds and what it leaves out (F1-F4 and controller mappings, MIDI port names, Wi-Fi and licence details, unsaved edits, the model files themselves). Restoring shows a preview first: what would be added, what is already here, setlist presets and bridge targets the connected pedal lacks, models it does not hold. Nothing is replaced and nothing is written to the pedal; pedal presets come back as Library snapshots. The individual exports still work on their own. Not tried on a real pedal, iPad or Android.

### Changed
- **Icon-only controls.** The connection types (USB, Wi-Fi, Bluetooth), the Tuner, Save and Disconnect are icons now, with their names and state in the tooltip and accessible name. The connection in use is a solid green disc. The Tuner is a tuning fork the size of the edit lock, here and in Live.
- Plain arrow keys move the focus between chain blocks; Shift+arrow reorders them.
- At tablet width the footer no longer overflows: the Tuner and the edit lock stay on screen.

### Fixed
- Escape with an EQ band menu open closed the whole editor as well; it now closes only the menu.
- A setup file over the size limit named the file twice in its error.
- A one-song setlist in Live read "1 songs".
- Updated serde_json to 1.0.157 (RUSTSEC-2026-0649 and -0650).

## 0.7.7 - 2026-12-06

### Added
- **PDFs on setlist songs:** attach a PDF chart or lyrics to a song in Library > Setlists; Live shows it in the notes view. The file is kept on this device only, and travels inside a setlist export (as far as the file size limit allows).
- **Export and import** of MIDI bridge rules (without the MIDI port) and of setlists, as JSON files, to move a setup between a desktop, an iPad and an iPhone.
- **Phone layout:** a two-row header, compact footer, a chain grid that fits, a Settings strip and one-row Live footswitches with two-line names.

### Fixed
- A PDF is drawn with limits (60 pages, 16 megapixels a page), since setlist files can carry PDFs from anyone.
- Imported setlists never overwrite existing ones, and a PDF in a file is checked by content before it is kept.

## 0.7.6 - 2026-12-06

### Added
- **MIDI bridge: tuner on/off.** A bridge rule can now target the pedal's global tuner switch (CC 127 turns it on, 0 turns it off), offered only when the pedal has that node. The tuner's reference pitch and level stay out of reach. Not yet tried through the bridge on a pedal.
- `stompctl timing`, `read-sizes` and `probe-list`: read-only tools that print sizes, timings and paths (never values) for working out faster connects. Findings are in docs/protocol.md: a full `browse` takes about 4.7 s over Bluetooth against 113 ms over USB, and a `read` of a container behaves as a change feed (confirmed on USB).

### Fixed
- The iPad and Android builds failed in 0.7.5 (the updater permission was granted on every platform, but the updater is desktop only). It is now a desktop-only capability. The iOS target compiles; the Android build was not run locally.

## 0.7.5 - 2026-12-06

### Added
- **In-app updates (desktop):** Settings > About > Updates checks the GitHub release feed and installs a newer version on request (nothing downloads until you ask). Updates are accepted only if signed with the project key; release builds now sign them. Needs a published (not draft) release to be seen. The iPad and Android apps still update through TestFlight and the APK. Not yet tried end to end: the first real update will be from 0.7.5 to the next release.

## 0.7.4 - 2026-12-06

### Fixed
- Pedals on firmware 2.5.3 (seen over USB and Bluetooth) begin every reply with a `token <hex> n` line; it is now dropped before parsing, so those replies read correctly. A reply that is only a token line is kept. Not yet tried on a 2.5.3 pedal.

### Changed
- iOS: the app opts out of running on a Mac as an iPad app, so TestFlight on a Mac no longer offers it.

## 0.7.3 - 2026-12-06

### Added
- **Diagnostics:** an opt-in, in-memory log of the scan, each connect step with timings, every request with a short preview of its reply, and the Bluetooth steps. Start it from the start screen ("Having trouble connecting?") or Settings > About; Copy log or Save log to send it to us. The licence, `key`, `pwd`, `wifi` values and the device id are never recorded. Not yet checked on iOS, Android or a real pedal.
- **MIDI bridge on iPad** (CoreMIDI); Android keeps the not-available stub.

### Changed
- The README is now a short overview, with a user guide under `docs/guide` (MIDI control, limits, troubleshooting, shortcuts).

## 0.7.2 - 2026-12-06

### Added
- **Effect templates:** keep one effect's settings (say a delay) from its **Templates** menu and recall them onto the same kind of effect in any preset, or add one from Add effect, which places a free block and applies the settings. Library > Effects renames, exports, imports and deletes them. Behind Settings > About > Development features, and simulator only until tried on a pedal (docs/write-policy.md).

### Internal
- More guards and tests for the MIDI bridge, tuner, core client and Tauri commands; a Faces end-to-end test.

## 0.7.1 - 2026-12-06

### Changed
- Live with a setlist: the big arrows now step songs like the Song buttons and the arrow keys (they stepped presets, which looked broken), and from a preset outside the setlist, back goes to the last song. The next-song line no longer shows its note.

### Added
- **Global EQ** (Master block, reached from the OUT tile): a switch and four parametric bands (gain, frequency, Q and type: low and high shelf, low and high cut, bell) drawn as one curve you can drag, stored on the pedal and not part of a preset. Found by recording VoidX against the real pedal (`root\app\output\global_eq`, firmware 2.2.4) and tried on the real pedal by the author; the hidden slope settings are not exposed.
- **Big note editor:** a song note in Library > Setlists opens full screen for editing (the expand button beside the note box), for lyrics and charts.
- **Setlist picker in Live:** choose which setlist is in Live, or none to step through the presets, without leaving Live.
- **Faces view of the signal chain:** a Grid / Faces toggle above the chain (remembered). Faces shows every block as its faceplate, in signal order, in a sideways-scrolling strip: the centred plate snaps in, a chip rail jumps to a block, and the arrows or arrow keys step along. Plates are drawn at 75 % with zoom buttons (50 % to 125 %, or Ctrl/Cmd and the wheel). Blocks in parallel stack in one column, each with its own connector to a bus on either side. Cab IR is drawn as a speaker. Design: `design/ChainScroll.dc.html`.

### Fixed
- Faces view: the Dual Amp's second plate is stacked below the first, and switching a block on or off no longer moves its plate or the wires between columns.
- MIDI bridge: stops on a page reload, does not write to a link already marked broken, writes at most every 40 ms, skips values the pedal already has, and uses less CPU while idle.
- TONE3000: downloads stream to a file instead of memory, the screen reuses the tone it already fetched, and status, library and delete no longer block the interface.
- The tuner and bridge listeners are released when a start fails or is replaced.
- Sending an IR shows progress on the Send button (each acknowledged chunk).

### Internal
- The Tauri shell, the TONE3000 module, the core client and the UI store are split into smaller modules; no change in behaviour.

## 0.6.0 - 2026-12-06

### Added
- **Undo and redo** (Header, or Cmd/Ctrl+Z and Cmd/Ctrl+Shift+Z): one step per edited parameter burst, chain edit or applied snapshot, up to 200, re-sent through the normal checked writes. Undoing back to the saved state clears "Edited".
- **A/B compare** (Header "A/B", Cmd/Ctrl+Shift+B): flip between the preset as last saved and your unsaved edits.
- **Library** (Header, books icon): keep the sound on screen as a snapshot, import and export `.stomppreset.json` and `.stompbackup.json` files, compare a snapshot with the current sound, apply it to the current preset or create a preset from it, and review what changed from the saved state. Imports are validated; applying lists what it skipped.
- **Backup and export:** Settings > Device > Backup saves every preset to one file (with progress and Cancel), and a preset's menu has Export. Both ask where to save with the system Save dialog; phones and tablets save into Downloads without overwriting.
- **Setlists:** ordered songs, each a preset with an optional song name and note. In Live the setlist shows "Song n of m", the note and what is next; the on-screen buttons, arrow keys and Page Up/Down step through it.
- **Live Notes view:** a Notes button in Live shows the current song's note full screen with line breaks kept, for lyrics or a chord chart, with A- / A+ text size (remembered). A song note can now hold 20000 characters (was 300) and is edited in a multi-line box.
- **Input and output as stereo pairs:** the chain's IN and OUT tiles read "1·2", and IN shows a dot for each plugged-in jack (live refresh not yet confirmed on a pedal).

### Changed
- Effect category colours now use the pedal's own hues (from each block's `style` in its tree), and active chain tiles are filled with their colour like the pedal's own screen.
- IR upload to a real pedal is documented as allowed (confirmed in 0.5.0); models remain refused.
- Dependencies: btleplug 0.13, sha2 0.11, base64 0.23, getrandom 0.4, TypeScript 6.

### Unverified
- Real TONE3000 sign-in and downloads, Bluetooth with btleplug 0.13, the Save dialog on Windows and Linux, saving on iPad and Android, and faceplate fonts on iPad, Android, Windows and Linux.

## 0.5.0 - 2026-12-06

### Added
- **Faceplates control style** (Settings > Theme > Control style, next to Sliders and Dials): the Amp is drawn as a British head and cab, a Cali head or an American combo (by model name; fake brands), and compressor, gate, overdrive, chorus and other mod blocks, delay, reverb, wah, Virtual Capo and Dynamic Comp as stompboxes in their chain colour. Knobs, the wah treadle and the footswitch work like the dials (drag, arrow keys); the block's other controls stay below as dials. The EQ is drawn as a graphic EQ: a fader per band and a Level knob. Any named amp model gets a head (an unknown name gets the generic Cali one); blocks with no drawing (cab, parametric EQ, crossover, Dual Detune) keep the dials. Unverified: iPad, Android and Windows/Linux fonts for the script logos.
- **Models and IRs manager** (the **Models and IRs…** entry in the Settings sidebar, Settings > Device, or "Browse TONE3000…" in a model picker): sign in to TONE3000 (in a window of the app, not your browser), browse your Favorites, Created and Downloaded tones or open TONE3000's own browser, and download NAM models and IRs into a library on this computer with the creator and licence kept beside each file; see what the pedal holds (read only). An IR in the library can be sent to an empty IR slot, **also on a real pedal** (converted the way VoidX does it, checked against two real VoidX captures; confirmed over USB 2026-12-06: the pedal acknowledged every chunk and listed the IR, neighbouring slots untouched). The app cannot delete or rename an IR on the pedal yet (use VoidX). Models cannot be sent yet. A real TONE3000 sign-in is untested (see docs/tone3000.md).
- **MIDI CC to any parameter** (Settings > MIDI > Assign a CC to a parameter): point one of the pedal's six controllers at a CC (32-127) and up to three parameters (reverb, delay, EQ bands, any float or on/off switch) with a min and max range. Writing the controllers was confirmed over USB; what a CC then does on the pedal is not tested yet. The CC list also shows what the controllers are linked to.
- **MIDI bridge** (desktop and iPad apps, Settings > MIDI; the iPad build compiles and links CoreMIDI but has not been run on an iPad, and Android has no MIDI input yet): listens on a MIDI input port of the computer and writes each CC that matches a rule straight to its parameter, so there is no limit of three. Changes are live only: nothing is saved to the pedal, the preset is not marked as edited, and choosing a preset brings back what is stored (waiting values are dropped on a preset change). Needs the app open and connected; a checked write over USB takes about 21 ms on the real pedal (30 writes, reverb mix, restored; `stompctl --allow-write latency PATH [N]`), so about 45 changes a second across parameters; automated tests send a real CC through the OS loopback port to the real pedal over USB: reverb mix followed it (127, 0, 64 gave 1.0, 0.0, 0.504) in about 41 ms each and was restored; a physical keyboard has not been tried (a loopback test through the OS passes).
- `stompmidi`, a small real MIDI sender and monitor (`cc`, `pc`, `sweep`, `listen`) to test CC control of the pedal from a MIDI source.
- `stompctl send-ir FILE NAME SLOT` (experimental) puts a 48 kHz mono IR in an empty IR slot.
- `stompctl ctl-assign` (experimental) and `tools/ctl-snapshot.sh` (read-only snapshot of the controllers).

### Fixed
- TONE3000 sign-in could stay stuck on "Already waiting for TONE3000 in your browser" after its window or browser tab was closed; a new attempt now ends the old one.
- A browse or refresh no longer fails when the pedal sends leftover bytes for an unused node (seen in never-set-up global controllers); the line is skipped and its path reported.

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
