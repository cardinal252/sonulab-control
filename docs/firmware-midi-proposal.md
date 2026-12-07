# Proposal: the MIDI bridge inside the pedal firmware

A plan for moving what the app's MIDI bridge does onto the pedal itself, so a MIDI controller can drive any parameter with no computer in the loop. Written so this project can propose it to the vendor, and so the app can adopt each step as it appears. Nothing here exists today. It is our design, derived from the observations in [protocol.md](protocol.md); it uses no vendor code or material. Anything about the firmware's internals is a **hypothesis** (we only see the node tree and the wire), and is marked as such.

**Scope.** This is about *what the firmware does with MIDI it receives*, not how the bytes reach it. The pedal has a single 3.5 mm MIDI input and output, so the proposal assumes one MIDI byte stream arrives from somewhere and treats the physical side (connector wiring, adapters, USB or Bluetooth MIDI) as out of scope. Every behaviour below is defined on parsed MIDI messages, so it holds whichever way they arrive.

## Where MIDI stands today
- **Pedal: fixed maps and six controllers.** The tree has a CC map (`root\_ccN`: block on/off, volume, preset up/down), a per-preset program-change map (`root\cpst`), a clock control (`root\midi_tempo`), a channel (`root\settings\misc\midi_a`) and six controllers (`mctrl`). Each controller listens to one CC (32-127) and moves up to three parameters between a min and a max percent ([protocol.md](protocol.md), "Key facts"; [settings-midi.md](guide/settings-midi.md)).
- **App bridge: unlimited rules, but only with a computer.** The bridge ([`crates/core/src/bridge.rs`](../crates/core/src/bridge.rs)) holds a list of rules, each `{channel or any, CC, target path, min %, max %}`, listens on the computer's MIDI ports, and writes each match over the editing link. Measured costs and limits ([write-policy.md](write-policy.md)): a checked write takes about 21 ms over USB, and the bridge sends what has built up every 40 ms as one frame of up to 16 writes (a frame also took about 21 ms, over USB and Wi-Fi; Bluetooth is untested), but it works only while the app is open and connected, live-only (never saved), and two controllers on the same channel cannot be told apart because the app sees no port identity.
- **No MIDI out.** Nothing the pedal does comes back as MIDI.

The gap: the bridge is the useful behaviour (any CC to any parameter, ranges, inversion, learn, several controllers), and it is the part that cannot work at a gig without a laptop or iPad attached.

## Goals
1. **Run the bridge on the pedal.** Any CC to any mappable parameter, with a range, with no app and no computer.
2. **Stored with the preset** (and a global table), not live-only. Choosing a preset brings its mappings with it.
3. **Learn on the pedal**, so setup needs no app-side MIDI port.
4. **Fast.** MIDI is handled outside the node-tree write path; the 21 ms per write or frame is the editing link's round trip, not a known limit of the firmware (hypothesis).
5. **Everything lives in the existing node tree**, so the app and VoidX need no new protocol: new nodes, same `read` / `write` / `browse`.
6. **Nothing existing breaks.** Old firmware keeps working, old apps ignore the new nodes, the six `mctrl` controllers keep working as they do now.

Non-goals: SysEx patch dumps (the editing link does this), MPE, notes as control sources, audio over MIDI.

## Design

### A. The mapping table (the bridge, on the pedal)
A new list of **links**, in two scopes:
- **Preset links**, stored in the preset and recalled with it.
- **Global links**, stored with the settings and active in every preset.

Each link is the app's `BridgeRule` with a few additions:

| Field | Meaning | Same as the app bridge? |
|---|---|---|
| `channel` | 1-16, or `any` | yes |
| `cc` | 0-127 (not limited to 32-127 as `mctrl` is) | wider than `mctrl`, same as bridge |
| `target` | node path of a writable float or enum | yes |
| `min`, `max` | percent of the target's range; `min > max` inverts | yes |
| `mode` | `absolute` (default), `toggle`, `momentary`, `relative` | new; the bridge is absolute only |
| `curve` | `linear` (default), `log`, `exp` | new |
| `enable` | per-link on/off, so a table can be edited without deleting | new |

Value rules copy the bridge so behaviour on the pedal matches what users already tried in the app:
- **Float**: `min + (max - min) × (value / 127)` percent of the node's own range, then written.
- **ON/OFF switch**: on at half (value ≥ 64) or more, off below. `toggle` flips on each value ≥ 64 instead (for a footswitch that sends 127 on press and 0 on release); `momentary` follows the value.
- **Other enums**: spread evenly over the options. `relative` steps to the next or previous option instead (for an encoder).
- **Out of range data** is clamped; a value is never written outside the node's own min and max.

**Target validity** matches the app's `validate_rule`, enforced by the firmware rather than trusted from the sender:
- only writable floats and enums under `root\app` (the signal chain), plus the global tuner on/off (the app's bridge turns it on at CC 127 and off at 0);
- never the router, the preset node, a controller's own settings, or anything under `root\sys` (licence, keys, Wi-Fi, firmware); the app also refuses a CC above 127, a channel outside 1-16 and a range outside 0-100 percent;
- a link whose target no longer exists (an effect swapped out) is skipped, not an error.

**Size.** No fixed limit of three per CC. Many links may share one CC (one knob to several parameters, each with its own range). A hypothesis for the vendor to check: 64 preset links and 64 global links is enough; at roughly 70 bytes each that is a few KiB per preset (open question 3).

**Relation to `mctrl`.** The existing controllers stay and keep their behaviour. A link table is additive: on a pedal with both, a CC may be claimed by an `mctrl` and by a link, and both apply (the firmware documents the order; our suggestion is `mctrl` first, then links). The app can offer a one-time "convert my controllers to links" action once the table exists.

### B. Learn, on the pedal
- A node `root\settings\midi\learn` (a link index, or `off`). When armed, the next control change fills that link's `channel` and `cc` and the node resets to `off`. This replaces the app's Learn button, which today listens on the computer's port.
- Learn can arm for a *new* link (index `new`), so a user can learn then choose the target in the app, or from the unit's own menu if it has one.
- Learn never writes a CC that another armed link already holds without telling the user (the node reports `conflict` and leaves the link alone).

### C. Seeing what arrives
So an editor can show MIDI the pedal received without a computer port:
- A read-only `_last_in` (status, data1, data2) and a short ring of the last 16 messages, readable through the normal change feed.
- A read-only per-link `_hit` counter or last-value, so the app can show which link a movement reached.
- A `root\sys\_midi_caps` node: link table present, max links per scope, modes and curves supported, firmware MIDI-spec version. **The app gates its UI on this node, never on the firmware version string.**

### D. Timing and throughput
- MIDI input is handled at its own priority, **not through the node-tree write path.** Matched values are applied to the parameter directly and **coalesced to the audio-block rate**: if a controller sends 40 CC messages inside one block, only the last value for each target is applied. A target the vendor can pick: under 5 ms from the CC arriving to the value reaching the audio thread.
- Each applied change is reported through the existing change feed, so a connected editor displays the new value; no editor needs to be connected for the pedal to act.
- Live changes do not mark the preset as edited and are not saved (same as the bridge today); an explicit save stores them. A user can opt in to saving the table itself, since that is configuration and not live state.
- A rate limit on the input (generous, with no effect on normal use) protects the audio thread from a flood.

### E. Several controllers, and the identity gap
The app's bridge cannot tell two same-channel controllers apart because MIDI messages carry no source. The firmware has the same limit on a single input: **the table matches on channel and CC only**, and the documented answer stays "give each controller its own channel". Two things the firmware can add:
- **Per-link `source` filter** when the pedal has more than one input path (a hypothesis; one 3.5 mm input has just one source), with the value recorded in `_last_in` so the app can show it. It is optional and absent if there is a single input.
- **Pedal channel** (`midi_a`) is the default for links; a link with its own `channel` overrides it, so one pedal can answer on several channels at once.

### F. Program change and preset recall
The bridge handles only control change; the pedal also needs to follow program change so a table is useful at all:
- Keep the existing `root\cpst` map byte-identical.
- Add **bank select** (CC 0, with CC 32 for the low byte) so all 60 slots are reachable; the firmware owns how banks map to the pedal's bank-of-three layout.
- The link table is swapped when the preset changes, atomically with the preset load: no link from the old preset acts on the new preset's parameters (a half-loaded state is never visible).

### G. Compatibility and safety
- Every new setting defaults to **off or equal to today's behaviour** after an upgrade: a stock pedal behaves as before until a user adds a link.
- **No new verb.** New writes use plain `write` to new nodes, so the app's write policy ([write-policy.md](write-policy.md)) can allow each path after a controlled test, one at a time.
- **Never reachable from MIDI**: firmware update, factory reset, the licence or keys, Wi-Fi settings, anything under `root\sys`. Saving a preset from MIDI only through an explicit, documented message, if at all.
- **Presets stay portable.** A preset carrying a link table, loaded by firmware without the feature, must be accepted with the table ignored (open question 4).
- **Uninitialised state.** The firmware reports a sensible state for a link that was never set; today unused controllers hold leftover bytes ([protocol.md](protocol.md), 2026-12-06), which the table must not repeat.
- A 14-bit CC pair (if added later) never leaves a parameter half-updated.

## What the app does with it
| Firmware feature | App change | Verification |
|---|---|---|
| `_midi_caps` | Show only what the pedal supports; hide the MIDI bridge panel when the pedal does the job | Simulator with and without the node |
| Link table | Replace "Assign a CC to a parameter" (three links) with a table; the bridge's rules import into and export from it | Bridge rules to table and back; round trip through `stompctl` |
| Learn node | Learn button works with no app MIDI port | Simulator, then a real pedal driven by `stompmidi` |
| `_last_in`, `_hit` | A monitor view of what the pedal received and which link fired | Simulator; then a real pedal |
| Per-preset storage | Save and recall with a preset; shown in Whole setup backup | Preset round trip; downgrade test (question 4) |
| Bridge | Stays for pedals without the feature and for anything the pedal can't map | Existing tests |

## Plan
| Phase | Firmware | Our side | Exit test on a real pedal |
|---|---|---|---|
| 0. Talk | Vendor agrees scope; we send this document | Add a design-only entry to the simulator behind a feature flag | none |
| 1. Global links + caps | Global table, absolute mode, floats and switches; `_midi_caps` | Simulator models it; app gets the table UI; policy gates the new paths | A link set from the app, the pedal restarted, the same CC still moves the parameter, no app running |
| 2. Preset links | Table stored in and recalled with the preset | Save, recall and backup of the table | Two presets with different links; switching preset switches behaviour with no residue |
| 3. Learn and monitor | `learn`, `_last_in`, `_hit` | Learn button, monitor view | Learn fills channel and CC; the monitor shows a received CC |
| 4. Modes and curves | `toggle`, `momentary`, `relative`, curves, enum stepping | UI per mode | Footswitch toggles a block; an encoder steps an enum |
| 5. Extras | Bank select; on-load messages and MIDI out as a separate proposal | UI for each | Per feature |

Each phase is shippable on its own. The app adopts a feature only when `_midi_caps` says it is there, and allows its writes on a real pedal only after the controlled test in the last column ([write-policy.md](write-policy.md)).

## Out of scope here: MIDI out
Sending MIDI from the pedal (a preset change, a footswitch, a block bypass as messages; per-preset "on load" messages; thru) is a worthwhile second proposal, but it depends on the output wiring and is deliberately left out. If wanted, it reuses the same ideas: a table of events in the node tree, enabled per event, with echo suppression so thru and output can never form a loop.

## Risks and open questions (for the vendor)
1. **Real-time budget.** Can MIDI be handled outside the node-tree path and applied to the audio thread within a block? The 21 ms the bridge sees per write or frame is the editing link's round trip; what the firmware does after receiving it is unknown to us.
2. **Which nodes can be driven directly.** Is each float and enum safe to change from a non-UI context, or do some need the UI thread (for example a model swap that reloads a file)? We would start with floats and switches and let the vendor mark the rest.
3. **Where the table lives.** Inside the 32 KiB preset record (is there room, and does it fit the record's layout), or in a separate area?
4. **Compatibility with older firmware.** Presets with a link table must be ignored, not rejected, by firmware without the feature; and a preset saved from older firmware must load with an empty table.
5. **Priority against `mctrl`.** Which wins when both claim the same CC and target.
6. **How the app discovers support** (`_midi_caps`) on a firmware older than the node, which simply lacks it.
7. **How the byte stream is parsed**, including running status and a stream that mixes clock with control change. We assume the existing receive path already handles these; we have not seen it on the wire.

## Evidence we can offer the vendor
The app's bridge shows demand and a working reference: rules, learn, ranges and inversion are implemented and unit-tested host-side ([`crates/core/src/bridge.rs`](../crates/core/src/bridge.rs)); `stompmidi` (`crates/midi`) sends and monitors on any OS port; and the simulator can model each new node so a vendor can try the UI before building firmware. See [settings-midi.md](guide/settings-midi.md) for the user-facing behaviour this would replace on the pedal.
