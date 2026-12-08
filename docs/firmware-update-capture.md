# Capture plan: how VoidX updates the pedal's firmware

Back to [capture.md](capture.md). **Nothing here has been run.** The app can only *check* for firmware today (`crates/core/src/firmware.rs`); it cannot install it, and `supd`/`upd` (the update verbs, named in [protocol.md](protocol.md)) have never been seen on the wire. Do not guess them: a wrong or interrupted update can leave a pedal that does not boot. Follow the stages in order and stop at the first surprise.

Ground rules
- Real-pedal stages need the user's go-ahead and their hands on the pedal. One client at a time: quit the app and `stompctl` first.
- Firmware zips and captured payloads are vendor material: keep them under `traces/` (git-ignored), never commit, paste or publish them or their contents. Notes in this repo describe the verbs, sizes and order only.
- Treat the downloaded zip as untrusted data: save it into its own new empty directory under `traces/fw/`, list it with `unzip -l` before extracting, never run anything inside it.
- The vendor's own guide (linked from the firmware section of <https://sonulab.com/stompstationpro/>) is the reference procedure for the user; read it first and note the steps (cable, power, wait times, how a failed update is recovered).

## Stage 0: baseline (read-only, pedal connected, app closed)
1. `stompctl info` and `stompctl tree root > traces/fw/before.txt` (firmware shown there is the starting version; never paste the device id or `key`/`pwd`/`wifi` values).
2. Download the zip for the version to be flashed, `sha256sum` it, `unzip -l` it. Record in the notes: file names, sizes, whether there is a manifest or checksum inside. Choose the same version as the pedal is on (a re-flash), so the capture is the least risky change possible.

## Stage 1: the start of an update against the fake pedal (no hardware)
`stompsim` answers unknown verbs with an empty frame and logs them (`!! UNHANDLED verb`), so VoidX shows the first request without any pedal being touched.
1. Run `stompsim` and announce it as in capture.md; pick "Fake Stomp" in VoidX and start its firmware update with the downloaded file.
2. Read `traces/capture.log` for `supd`/`upd` lines. Record: the exact first line (JSON keys such as name, size, version, hash), whether VoidX sends more before it gives up, and what it expects back. Expect VoidX to fail at the fake's empty answer; that is the result.
3. If it needs a believable answer to go on, extend `stompsim` to answer it, still without a pedal, and repeat. Stop when the whole request grammar is known (start, data chunk shape and size, end or commit, status polling).

## Stage 2: through the recording proxy to the real pedal (only after stage 1 is understood)
Before this stage:
- The proxy clips logged lines at 4000 characters (`clip` in `crates/simserver/src/main.rs`). Change the log for `supd`/`upd` lines to keep the first 300 characters plus the full length and a running count, so a chunk is recorded as its shape, not its bytes.
- Expect the pedal to **reboot during the update**: the proxy's link will drop and VoidX will lose its connection. Decide beforehand how the proxy is restarted and when to stop it.
- Pedal on mains power (not USB power), a short known-good USB cable, laptop on charge and not sleeping, no other app talking to the pedal.
- Back up first: the app's whole-pedal backup, and the user's own notes of their Wi-Fi and controller setup (a firmware update may reset them; record what the vendor's guide says).
Then: `stompsim --forward usb` as in capture.md, VoidX to the proxy, flash the same version once, do nothing else, and keep the log. Record the verbs, order, chunk size and count, progress/status replies, the pause where the pedal reboots, and how VoidX decides it worked. Afterwards: `stompctl tree root > traces/fw/after.txt`, `diff` against before, confirm the version, a preset reads and plays, and presets, IRs and models are intact.

## Stage 3: build it (simulator only first)
1. Document the grammar in protocol.md ("Firmware update"), with the dates and what was and was not seen.
2. Add a firmware-update write kind to `policy.rs` and `policy.ts` that is **refused on a real pedal**, and simulate the pedal's side in `stomp_core::sim` including faults (a dropped link mid-update, a bad checksum, a refused start, a reboot) so the app's handling is tested.
3. App flow: the user picks a file (or the app opens the vendor page and the user picks what they downloaded; the app must not redistribute or bundle firmware), the app checks the name matches `s_pro_X_Y_Z.zip` and the version is newer than or equal to the pedal's, shows what will happen and the vendor's warnings, requires an explicit confirm, then sends. Unsaved edits are saved or discarded first. Never send anything it could not verify against what stage 2 recorded.
4. Enable on hardware only after a controlled test on the user's pedal (same-version re-flash first), recorded in write-policy.md with the date, the transport used and what was not tried. Transport matters: expect USB first; Wi-Fi and Bluetooth stay refused until separately tried, because a dropped link mid-flash is the main risk.

## Open questions this capture must answer
- Is the update one payload (the zip's content) or several files, and is the zip unpacked by VoidX or by the pedal?
- Is there a checksum or signature the pedal checks, or only the app?
- Does `supd`/`upd` work over USB, Wi-Fi and Bluetooth, and which does VoidX use?
- What state is the pedal in during and after (status node, reboot, reconnect), and what happens to the stored presets, IRs, models and Wi-Fi settings?
- How does VoidX recover from an interrupted update, and what does the vendor's guide say to do?
