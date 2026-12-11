# Capture plan: how VoidX updates the pedal's firmware

Back to [capture.md](capture.md). **None of the stages has been run** (the logging in stage 2 is built). The app can only *check* for firmware today (`crates/core/src/firmware.rs`); it cannot install it, and `supd`/`upd` (the update verbs, named in [protocol.md](protocol.md)) have never been seen on the wire. Do not guess them: a wrong or interrupted update can leave a pedal that does not boot. Follow the stages in order and stop at the first surprise.

Ground rules
- Real-pedal stages need the user's go-ahead and their hands on the pedal. One client at a time: quit the app and `stompctl` first.
- Firmware zips and captured payloads are vendor material: keep them under `traces/` (git-ignored), never commit, paste or publish them or their contents. Notes in this repo describe the verbs, sizes and order only.
- Treat the downloaded zip as untrusted data: save it into its own new empty directory under `traces/fw/`, list it with `unzip -l` before extracting, never run anything inside it.
- The vendor's own guide (linked from the firmware section of <https://sonulab.com/stompstationpro/>) is the reference procedure for the user; read it first and note the steps (cable, power, wait times, how a failed update is recovered).

## Stage 0: baseline (read-only, pedal connected, app closed)
1. `stompctl info` and `stompctl tree root > traces/fw/before.txt` (firmware shown there is the starting version; never paste the device id or `key`/`pwd`/`wifi` values).
2. Download the zip for the version to be flashed, `sha256sum` it, `unzip -l` it. Record in the notes: file names, sizes, whether there is a manifest or checksum inside. Choose the same version as the pedal is on (a re-flash), so the capture is the least risky change possible.

## What the vendor's guide says (read 2026-12-08, paraphrased)
- Updates are done only inside VoidX-Control (latest version); USB, Wi-Fi and Bluetooth are all supported, USB on a desktop is recommended.
- **Update mode:** power the pedal off, wait ten seconds, power on, and when the Sonulab logo appears press and hold the UPD button for several seconds. In this mode VoidX shows a simplified screen (the pedal exposes no operating parameters) with a "Firmware Update" entry in the rightmost menu, where the user loads the update file.
- The downloaded zip contains a `.upd` file; that file is what VoidX loads. The new firmware becomes active after the next power-cycle (off, ten seconds, on).
- A normal-mode pedal, and so the fake pedal as built, never offers the update: **VoidX only offers it when the connected device is in update mode.** How VoidX tells (a different tree, a flag, a different `info`) is unknown.

## Stage 1a: what a pedal in update mode looks like (read-only, real pedal)
Put the pedal in update mode as above (the worst case of a mistake is a power-cycle). With VoidX and the app closed, run only reads over USB: `stompctl info`, `stompctl tree root > traces/fw/updatemode-tree.txt`, and `list`/`browse root`, noting any difference from normal mode (node count, a flag or mode node, version text, whether `token` or `write` still answer). Do not write. Then power-cycle back to normal mode and confirm with `stompctl info`. This shows what VoidX keys on.

**Result (2026-12-08, USB, pedal in update mode, read-only):** the pedal answers `info` and `browse root` normally, but the tree is tiny (about 20 nodes, no presets): `root\sys\_ver` reads `Update Mode` (a normal pedal shows its version, e.g. 2.5.3), a node `root\sys\_upd` ("Update", an item with value `upd`) is present, `root\app` is an empty container, and the usual `sys` nodes (name, arch, author, logo link, id, licence, key and password, Wi-Fi ssid, password and state) and a USB audio group (`mode`, `_status`, `_volume`) are there. `_upd` appears in none of the earlier normal-mode captures, so it is the likely marker VoidX uses to offer Firmware Update (unconfirmed: it could equally key on `_ver`). The `read` verb works in this mode; `write`, `supd` and `upd` were not tried. **The Wi-Fi password node is readable in this mode, so a capture of this tree holds it: keep `traces/fw/updatemode-tree.txt` local, never paste it.**

## Stage 1b result (2026-12-08, VoidX against `stompsim --update-mode`)
- VoidX asked only `read root\sys\_name`, `browse root`, then `read root` about every 10 ms; it never sent `token`, `info` or `list`. The update-mode tree above was enough for it to offer the update.
- Starting the update sent **`supd 5981560`**: the verb and one plain number, with no JSON, which matches the size in bytes of the `.upd` file (not recorded here beyond that). The fake did not answer; VoidX reported "error during update" (the user's words). No `upd` was sent.
- So the start request is `supd <file size in bytes>`; what the pedal answers, and the `upd` data request, are still unknown. `stompsim --supd-reply TEXT` (with `{}` for the number) answers a guess, to see how far VoidX goes against the fake; a guess proves nothing about the pedal.

- Guess tried: answering `supd 5981560 y` (the `token` pattern) did not make VoidX send any `upd`; it errored again. Further blind guesses have little value.

## Stage 1c: ask the real pedal only the start (`supd`), send no data
`stompsim --port 5557 --forward usb --supd-only --log traces/fw-stage1e.log`: VoidX's `supd <size>` goes to the pedal (already in update mode, nothing is erased by merely being asked to start) and the pedal's answer is logged; the first `upd` is not forwarded and ends the session. The pedal may then wait for data: power-cycle it (off, ten seconds, on) to return to normal mode. This is the smallest real-pedal step that shows the answer VoidX needs, and it needs the user's go-ahead.

## Stage 1c result (2026-12-08, real pedal in update mode over USB, `--supd-only` proxy)
- **`supd 5981560` was answered with the bare number `2048`**, no JSON and no `y`/`n`. It is almost certainly the chunk size in bytes the pedal wants (the next request matches it exactly).
- VoidX then sent its first **`upd` request: `upd ` followed by 4096 hex characters** (4100 characters in all), that is 2048 bytes of the file, lowercase hex, no separator, no JSON, no counter or offset in the line. The data begins with an ELF header, so the `.upd` file is an ELF image (a program for the pedal's CM4, not an archive).
- The proxy blocked that request, so the pedal never received any data. The pedal had been told `supd` and was waiting for data: power-cycle it (off, ten seconds, on) to return to normal mode.
- **Still unknown:** the pedal's answer to a chunk (an ack with the next index? the next size?), how the end is signalled, whether progress or a checksum is checked, and what the pedal does after the last chunk. These need the same-version re-flash through the proxy (stage 2).

## Stage 2 result (2026-12-08, same-version `.upd` through the recording proxy over USB, real pedal in update mode)
The whole transfer went through with no error and no dropped link, in about 3 minutes (178 s from `supd` to the last answer). Nothing but `read`/`browse` polling, one `supd` and 2921 `upd` requests crossed the proxy: **there is no end, commit, checksum or status verb.**
- `supd <N>` (N = the file's size in bytes, 5981560) is answered with the chunk size, `2048`.
- `upd <hex>`: the next chunk as lowercase hex, 4096 characters for 2048 bytes; the last chunk is shorter (1400 bytes here, 2800 characters; 2920 x 2048 + 1400 = N). Chunks are in file order with no counter, offset or checksum in the request.
- **Each chunk is answered with the running total of bytes received** (2048, 4096, 6144, ..., 5976064, 5978112, 5980160, 5981560), one answer per request, in order. Every step was +2048 except the last (+1400). The final answer equals N: that, not a separate verb, is how the sender knows the pedal has it all.
- VoidX sent the next chunk about 30 ms after each answer (roughly 60 ms per chunk).
- After the last answer VoidX sent nothing else the proxy logs (polling reads are not logged). Per the vendor guide the new firmware becomes active after a power-cycle; this was not yet seen in the log. **Afterwards (same day):** the user said VoidX reported it finished OK. Over USB the pedal then answered `info` as normal mode, firmware 2.5.3 (the version it was flashed with, so this proves a clean re-flash but not that a different version takes), and `stompctl presets` listed the presets; the user reported the pedal works fine. Two `info` reads right after the transfer failed with `node not found: root\sys\_name` (the pedal was probably still starting up; not examined further), and whether the pedal rebooted itself or the user power-cycled it was not recorded. **Still to confirm:** what the pedal does after the last chunk (does it reboot on its own, does it flash then or at the power-cycle), that the version afterwards is the one flashed, how a wrong size or a dropped chunk is answered, what VoidX does at the end (its own message), and whether Wi-Fi or Bluetooth carry the same requests.

## Stage 1b: the start of an update against the fake pedal (no hardware)
**Built:** `stompsim --update-mode` serves the tree read in 1a (`tests/fixtures/pro_update_mode_tree.txt`, identity, key and Wi-Fi values replaced with fake ones), so VoidX should offer Firmware Update against it (unconfirmed until tried). `stompsim --port 5557 --log traces/fw-stage1.log --update-mode`, announced as in capture.md.
`stompsim` answers unknown verbs with an empty frame and logs them (`!! UNHANDLED verb`), so VoidX shows the first request without any pedal being touched.
1. Run `stompsim` in update-mode form and announce it as in capture.md; pick it in VoidX and start its firmware update with the `.upd` file from the downloaded zip (extract into its own new directory under `traces/fw/`).
2. Read `traces/capture.log` for `supd`/`upd` lines. Record: the exact first line (JSON keys such as name, size, version, hash), whether VoidX sends more before it gives up, and what it expects back. Expect VoidX to fail at the fake's empty answer; that is the result.
3. If it needs a believable answer to go on, extend `stompsim` to answer it, still without a pedal, and repeat. Stop when the whole request grammar is known (start, data chunk shape and size, end or commit, status polling).

## Stage 2: through the recording proxy to the real pedal (only after stage 1 is understood)
Before this stage:
- **Done:** `stompsim` and the proxy log `supd`/`upd` lines as `FWUPDATE <verb>: N chars, starts …` (the first 200 characters and the full length), so a chunk is recorded as its shape, not its bytes. Count the chunks from the log. `stompsim` itself answers neither verb (`!! UNHANDLED FWUPDATE …`).
- Expect the pedal to **reboot during the update**: the proxy's link will drop and VoidX will lose its connection. Decide beforehand how the proxy is restarted and when to stop it.
- Pedal in update mode (guide above), on mains power (not USB power), a short known-good USB cable, laptop on charge and not sleeping, no other app talking to the pedal.
- Back up first: the app's whole-pedal backup, and the user's own notes of their Wi-Fi and controller setup (a firmware update may reset them; record what the vendor's guide says).
Then: `stompsim --forward usb` as in capture.md, VoidX to the proxy, flash the same version once, do nothing else, and keep the log. Record the verbs, order, chunk size and count, progress/status replies, the pause where the pedal reboots, and how VoidX decides it worked. Afterwards: `stompctl tree root > traces/fw/after.txt`, `diff` against before, confirm the version, a preset reads and plays, and presets, IRs and models are intact.

## Stage 3: build it (simulator only first) - built 2026-12-11, see issue #51
Built: the grammar in `crates/core/src/client/firmware_update.rs`, the update-mode simulator, `WriteKind::FirmwareUpdate` (refused on hardware), `stompctl firmware-update`, and the Development-features card. Not done: enabling it on a pedal, which waits for a controlled test of our sender (write-policy.md).
1. Document the grammar in protocol.md ("Firmware update"), with the dates and what was and was not seen.
2. Add a firmware-update write kind to `policy.rs` and `policy.ts` that is **refused on a real pedal**, and simulate the pedal's side in `stomp_core::sim` including faults (a dropped link mid-update, a bad checksum, a refused start, a reboot) so the app's handling is tested.
3. App flow: the user picks a file (or the app opens the vendor page and the user picks what they downloaded; the app must not redistribute or bundle firmware), the app accepts the `.upd` file (or the vendor zip containing it), checks the version is newer than or equal to the pedal's, shows what will happen and the vendor's warnings, requires an explicit confirm, then sends. Unsaved edits are saved or discarded first. Never send anything it could not verify against what stage 2 recorded.
4. Enable on hardware only after a controlled test on the user's pedal (same-version re-flash first), recorded in write-policy.md with the date, the transport used and what was not tried. Transport matters: expect USB first; Wi-Fi and Bluetooth stay refused until separately tried, because a dropped link mid-flash is the main risk.

## Open questions this capture must answer
- Is the update one payload (the zip's content) or several files, and is the zip unpacked by VoidX or by the pedal?
- Is there a checksum or signature the pedal checks, or only the app?
- Does `supd`/`upd` work over USB, Wi-Fi and Bluetooth, and which does VoidX use?
- What state is the pedal in during and after (status node, reboot, reconnect), and what happens to the stored presets, IRs, models and Wi-Fi settings?
- How does VoidX recover from an interrupted update, and what does the vendor's guide say to do?
