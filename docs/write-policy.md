# Hardware write policy

Back to [development.md](development.md). One function decides what may be sent to a real pedal (USB, Bluetooth, Wi-Fi): `stomp_core::policy::hardware_write_allowed` (`crates/core/src/policy.rs`). The UI mirrors it in `app/src/lib/policy.ts` so it can explain refusals instead of failing; keep the two in step, with their tests.

## Allowed on the pedal
Block parameters and on/off (`root\app\...`, including global volume and tempo), preset select, the tuner's power and reference, series chain edits (move, remove, add, replace) and saving the current preset.

## Simulator only
Model select, preset reorder (`dmove`), Settings actions, writes under `root\sys` or `root\settings` (apart from the tuner), writing the router or preset node directly, and **parallel routing**: the Rust `set_chain` command refuses a router value containing the parallel token on hardware, because that token is unconfirmed.

## Enabling a new capability
1. Capture it first, read-only: ask the user to make the change on the pedal, then diff `browse root` before and after (see [capture.md](capture.md)).
2. Do one reversible write, read the state back, and compare. A write's echo is not proof: the firmware accepts and then reverts writes it dislikes (fixed slots).
3. Only then allow it in both policy copies, update their tests and this page.

## Always
- Never print, log or snapshot the licence key, `key`, `pwd`, `wifi` values or the full device id.
- Anything that writes the pedal's stored presets needs the user's go-ahead first.
- Only one app can talk to the pedal at a time: quit the app before using `stompctl`, and the other way round.
