# Hardware write policy

Back to [development.md](development.md). One function decides what may be sent to a real pedal (USB, Bluetooth, Wi-Fi): `stomp_core::policy::hardware_write_allowed` (`crates/core/src/policy.rs`). The UI mirrors it in `app/src/lib/policy.ts` so it can explain refusals instead of failing; keep the two in step, with their tests.

## Allowed on the pedal
The Wi-Fi network name and password (`root\sys\wifi\ssid`, `root\sys\wifi\password`, nothing else under `root\sys`), enabled 2026-12-05 after capturing VoidX's join and a clean `CONNECTED` read; the app's own join on the pedal worked when the user tried it. Block parameters and on/off (`root\app\...`, including global volume and tempo), preset select, the tuner's power and reference, chain edits (move, remove, add, replace, parallel links) and saving the current preset.

Parallel routing (`"p"` links) was enabled on 2026-12-05 at the user's direction after one controlled test (a link between EQ and an empty slot: accepted, held 6 s, reverted). **Still unverified on the pedal:** real block pairs, groups of three or more, how a group sounds, and the app's own write path. A router write changes only the working preset; nothing is stored unless the preset is saved.

## Simulator only
Model select, preset reorder (`dmove`), Settings actions, writes under `root\sys` or `root\settings` (apart from the tuner), writing the router or preset node directly.

Joining a Wi-Fi network (Settings, Device) writes `root\sys\wifi\ssid` then `root\sys\wifi\password` (`Client::join_wifi`), the order VoidX uses. Allowed on the pedal since 2026-12-05. The app's own join was tried on the pedal on 2026-12-05 and the user reported it worked (the status row showed `CONNECTED` afterwards and the app then connected over Wi-Fi, per the user, also 2026-12-05). **Unverified:** the intermediate and failure `state` strings (only `DISCONNECTED` and `CONNECTED` are known). Writes under `root\sys` other than these two stay simulator only.

## Enabling a new capability
1. Capture it first, read-only: ask the user to make the change on the pedal, then diff `browse root` before and after (see [capture.md](capture.md)).
2. Do one reversible write, read the state back, and compare. A write's echo is not proof: the firmware accepts and then reverts writes it dislikes (fixed slots).
3. Only then allow it in both policy copies, update their tests and this page.

## Always
- Never print, log or snapshot the licence key, `key`, `pwd`, `wifi` values or the full device id.
- Anything that writes the pedal's stored presets needs the user's go-ahead first.
- Only one app can talk to the pedal at a time: quit the app before using `stompctl`, and the other way round.
