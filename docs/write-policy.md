# Hardware write policy

Back to [development.md](development.md). One function decides what may be sent to a real pedal (USB, Bluetooth, Wi-Fi): `stomp_core::policy::hardware_write_allowed` (`crates/core/src/policy.rs`). The UI mirrors it in `app/src/lib/policy.ts` so it can explain refusals instead of failing; keep the two in step, with their tests.

## Allowed on the pedal
The Wi-Fi network name and password (`root\sys\wifi\ssid`, `root\sys\wifi\password`, nothing else under `root\sys`), enabled 2026-12-05 after capturing VoidX's join and a clean `CONNECTED` read; the app's own join on the pedal worked when the user tried it. Block parameters and on/off (`root\app\...`, including global volume and tempo), preset select, the tuner's power and reference, chain edits (move, remove, add, replace, parallel links), saving the current preset, **reordering stored presets** (`PresetMove`: `dmove`, enabled 2026-12-05 after capturing VoidX and controlled `stompctl move-preset` tests over USB: an adjacent move, a three-place move and a swap, each put back; moves and swaps with empty slots too) , **deleting a preset** (`PresetDelete`: a blank-record `dwrite` to its slot; enabled 2026-12-05 after capturing VoidX and a controlled `stompctl delete-preset` on a throwaway preset over USB; later presets do not shift) and **a blank new preset** (`PresetNew`: clear the chain and reset what is left to defaults, then save as, the way VoidX's Clear Chain starts a sound; enabled 2026-12-05 after capturing VoidX and `stompctl new-preset "ZZ Blank Test" 45` over USB: the chain came back with only the fixed amp, delay and reverb, amp gain 0.0, and it was still blank after selecting another preset and back, while the preset it was made from kept its own sound), **save as into any empty slot** (`PresetStoreAt`: save as, then a swap with the chosen empty slot by two `dmove`s; confirmed 2026-12-05 with `stompctl save-as NAME 45`, which put the preset in slot 45, made it active and left the rest of the list alone) and **save as into the first empty slot** (`PresetStore`: `write root\app\preset:{"value":"<name>","save":"save"}`, `value` first; enabled 2026-12-05 after `stompctl save-as` stored a preset in slot 39 on a pedal over USB and VoidX did the same through the recording proxy; only that slot, and only tried over USB).

Parallel routing (`"p"` links) was enabled on 2026-12-05 at the user's direction after one controlled test (a link between EQ and an empty slot: accepted, held 6 s, reverted). **Still unverified on the pedal:** real block pairs, groups of three or more, how a group sounds, and the app's own write path. A router write changes only the working preset; nothing is stored unless the preset is saved.

## Simulator only
Model select, sending MIDI test messages (`midi`, a stand-in verb: a real pedal takes MIDI on its own input), assigning Live knobs F1-F4 (writes a controller's `lnk1..3`; storage is a guess, and these links are refused as plain values too), Settings actions, writes under `root\sys` or `root\settings` (apart from the tuner), writing the router or preset node directly.

Joining a Wi-Fi network (Settings, Device) writes `root\sys\wifi\ssid` then `root\sys\wifi\password` (`Client::join_wifi`), the order VoidX uses. Allowed on the pedal since 2026-12-05. The app's own join was tried on the pedal on 2026-12-05 and the user reported it worked (the status row showed `CONNECTED` afterwards and the app then connected over Wi-Fi, per the user, also 2026-12-05). **Unverified:** the intermediate and failure `state` strings (only `DISCONNECTED` and `CONNECTED` are known). Writes under `root\sys` other than these two stay simulator only.

## How save as was found to work (history)
`stompctl save-as NAME --allow-write --experimental` was the deliberate way past the gate while save as was being confirmed. Only run it with the user's go-ahead, on a preset they do not mind, with the app closed.

The first attempt (2026-12-05, USB) did not work: the write was accepted but the preset list was unchanged and `root\app\preset` read back empty. Recording VoidX through `stompsim --forward usb` showed its whole save as is ONE request, `write root\app\preset:{"value":"ZZ Test 2","save":"save"}`. Ours differed only in key order (`serde_json` sorts keys, so `save` came first); the pedal's parser needs `value` first. `save_line` in `crates/core/src/client.rs` builds VoidX's order and a test pins it. With `value` first the preset was stored in the first empty slot and became active. The pedal answers before it has finished storing, so `store_preset` polls `root\presets` for up to 5 s.

Save as, new, reorder and delete are all enabled now (see above); each was tried over USB only. The plain Save of the current preset uses the same request. **Confirmed 2026-12-05 (USB):** `stompctl save` on a throwaway blank preset after changing amp treble to 6.0 kept the value after selecting another preset and back; the throwaway was then deleted and the list matched the earlier note.

## Enabling a new capability
1. Capture it first, read-only: ask the user to make the change on the pedal, then diff `browse root` before and after (see [capture.md](capture.md)).
2. Do one reversible write, read the state back, and compare. A write's echo is not proof: the firmware accepts and then reverts writes it dislikes (fixed slots).
3. Only then allow it in both policy copies, update their tests and this page.

## Always
- Never print, log or snapshot the licence key, `key`, `pwd`, `wifi` values or the full device id.
- Anything that writes the pedal's stored presets needs the user's go-ahead first.
- Only one app can talk to the pedal at a time: quit the app before using `stompctl`, and the other way round.
