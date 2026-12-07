# Proposal: first-class MIDI in the pedal firmware

A plan for what the pedal's firmware could do about MIDI if the vendor chose to, written so this project can propose it, and so the app can adopt each step as it appears. Nothing here exists today. It is our design, derived from the observations in [protocol.md](protocol.md); it uses no vendor code or material. Anything about the firmware's internals is a **hypothesis** (we only see the node tree and the wire), and is marked as such.

## Where MIDI stands today
- **Pedal, receive only.** The tree has a CC map (`root\_ccN`), a per-preset program-change map (`root\cpst`), a clock control (`root\midi_tempo`), a channel (`root\settings\misc\midi_a`) and six controllers (`mctrl`) that each listen to one CC (32-127) and move up to three parameters. There are no MIDI-out settings (protocol.md, "Key facts").
- **Editing is on a different channel from MIDI.** The pedal enumerates as one USB composite gadget (serial, USB audio). Whether it also exposes a USB-MIDI function, and whether its MIDI input is DIN, USB or Bluetooth, is not established by anything we have captured. [settings-midi.md](guide/settings-midi.md) says the same: untested.
- **The app's MIDI bridge is a workaround.** A controller plugged into the computer is read by the app, which writes each parameter over the editing link (USB serial, Bluetooth or Wi-Fi). Measured costs and limits ([write-policy.md](write-policy.md)): about 21 ms per checked write over USB (roughly 45 changes a second in total), more over Bluetooth, only while the app is open and connected, live-only (never saved), and a controller can't tell two same-channel sources apart because the app sees no port identity on the wire.
- **No MIDI out.** Nothing the pedal does comes back as MIDI: a footswitch press, a preset change or a knob turn on the unit is invisible to a DAW, a looper or a second pedal.

## Goals
1. A user can drive the pedal from any MIDI source **without the app running** and without the app in the signal path (a DAW, a hardware controller, a looper, a phone).
2. More than three parameters per CC, with a range and a curve, **stored in the preset**.
3. The pedal reports its own state as MIDI (preset changes, block on/off, tempo), so controllers with LEDs and DAWs follow the pedal.
4. Everything is **discoverable and configurable through the existing node tree**, so the app (and VoidX) need no new protocol: new nodes, same `read` / `write` / `browse`.
5. Nothing existing breaks: old firmware keeps working, old apps ignore the new nodes.

Non-goals: MIDI SysEx patch dumps (the editing link already does this), audio over MIDI, MPE.

## Design

### A. Transports
| Phase | Transport | Why | Notes (hypotheses about the firmware) |
|---|---|---|---|
| 1 | **USB-MIDI** as a class-compliant function in the existing composite gadget | One cable for audio, editing and MIDI. Works on every OS and iPadOS with no driver. | The gadget is a Linux one (vendor id 0x1D6B in `protocol.md`), so a USB-MIDI function (kernel `f_midi`, ALSA sequencer) is a configuration change plus a routing daemon, not new hardware. Needs a check that the Windows ASIO driver the vendor ships still enumerates with the extra interface. |
| 1 | **5-pin DIN in** (if the hardware has the jack; if not, skip) | Existing use: PC and CC from a switcher | Presumably already how the current receive-only MIDI works. Keep its behaviour byte-identical. |
| 2 | **BLE-MIDI** as a second GATT service next to the editing UART | Wireless footswitches, iPad, phone | Already one central at a time on the UART (protocol.md); BLE-MIDI must not evict it, which needs a check that the radio supports two connections or two services on one. Fallback: BLE-MIDI only when no editing client is connected. |
| 3 | **MIDI 2.0 / UMP** | Higher resolution CC | Only if the other transports go well; not needed for the rest. |

A single internal router (the **MIDI core**) takes input from every transport and fans out to every transport; each transport only translates framing.

### B. Receive: MIDI in, parameter control
1. **Direct parameter map in the preset.** Replace "six controllers × three links" with an unlimited table of links `{channel|omni, CC (0-127), target path, min, max, curve, mode}` per preset, plus a global table that is not part of the preset. `mode`: absolute, relative (for encoders), toggle, momentary. The existing `mctrl` nodes stay, so old assignments keep working; the new table is additive. *Why:* most of the app's bridge rules (arbitrary channel/CC → any float or switch) then run on the pedal.
2. **High-resolution CC** (14-bit, CC *n* paired with *n*+32) for smooth filter/delay time/volume sweeps, per link opt-in.
3. **Program change with bank select** (CC 0 and CC 32, or a bank-size setting) so all 60 slots are reachable (the 7-bit PC reaches 128 but the bank layout is presets in banks of three; the firmware owns how that maps).
4. **Preset-change and tempo messages**: MIDI clock (already there), tap tempo by CC, and start/stop.
5. **Latency and throughput.** Handle MIDI at its own priority, apply values locally and coalesce to the audio-block rate; do not go through the node-tree write path (our 21 ms per write is the tree's checked-write path, not an inherent limit). A target the vendor can pick: under 5 ms from a CC to the audio thread.
6. **Mid-session editing not required.** The pedal acts on MIDI whether or not an editor is connected; the editor sees the change through the existing container `read` (confirmed in protocol.md to be a change feed), so the app just displays it.

### C. Send: MIDI out
New node group **`root\settings\midi_out`** (names illustrative):
- `enable` (ON/OFF), `channel` (1-16), `usb`, `din`, `ble` (per-transport enables), `thru` (forward input to output).
- **Events** each with an on/off, a channel override and a CC or note number: *preset selected* (PC, optionally with bank select), *block bypass changed* (CC per block, 127/0), *footswitch pressed*, *tap tempo*, *tuner on/off*, *expression pedal position* (CC), *controller value changed* (the six controllers), *master volume*.
- **Per-preset "on load" messages**: up to N MIDI messages sent when the preset is selected (for switchers and external gear). Stored in the preset, edited as a list of `{status, data1, data2}` nodes.
- **Echo suppression.** Messages caused by an incoming MIDI must not be echoed back on the same port (avoid loops); expose `echo` (OFF default) per transport.

Because the editing link already reports changes made on the pedal, the app can show the same events whether or not MIDI out is on.

### D. Learn and discovery
- Keep `lrn` on a controller; add one **learn target** node (`root\settings\midi\learn`): when armed, the next incoming CC or note fills a chosen link's channel/CC and is reported back as a node value, so the app's Learn button works with no app-side MIDI input (today the app reads the computer's port).
- Expose the **last received message** as a read-only node (`_last_in`: status, data1, data2, transport) and a short **monitor ring** (the last 16), so an editor can show what arrives even when a controller is not plugged into the computer. Port identity (`transport`) lets the app tell apart two controllers on different transports.
- A read-only `root\sys\_midi_caps` node: transports present, max links, high-res supported, firmware MIDI-spec version. The app gates its UI on it, never on the firmware version string.

### E. Compatibility and safety
- All new settings default to **off or equal to today's behaviour** after an upgrade, so a stock pedal behaves as before until a user opts in.
- **No new verb.** New writes use plain `write` to new nodes, so the app's write policy ([write-policy.md](write-policy.md)) can allow each path after a controlled test, one at a time, with the existing "confirm the echo, then read back" rules.
- **No MIDI-triggered firmware update or factory reset.** SysEx is not accepted for anything under `root\sys`; saving a preset from MIDI is allowed only through an explicit, documented message.
- **Rate limits and loop guard.** Input is rate-limited before it reaches the audio thread; thru plus echo cannot form a loop on one port.
- **Undefined values.** Clamp out-of-range data; never leave a parameter at a partial state if a 14-bit pair arrives half.
- The firmware reports a sensible state for a controller that was never initialised (today, unused controllers hold leftover bytes: protocol.md, 2026-12-06).

## What the app does with it
| Firmware feature | App change | Verification |
|---|---|---|
| `_midi_caps` | Show only what the pedal supports; hide the MIDI bridge when the pedal does the job | Simulator with and without the node |
| Direct link table | Replace "Assign a CC to a parameter" (three links) with a table; the bridge's rule list imports into it | Bridge rules → table; round trip through `stompctl` |
| Learn, last-in, monitor | Learn works without an app MIDI port; the monitor view shows pedal-side input | Simulator, then a real pedal with `stompmidi` |
| MIDI out | Settings > MIDI gets an Out page; a Live view shows events | `stompmidi listen` on the pedal's MIDI port |
| USB-MIDI function | `stompmidi ports` lists the pedal; the bridge stops being needed for it | `stompmidi cc --port <pedal> …` moves a parameter, no app running |
| Bridge | Stays for pedals without the feature and for anything the pedal can't map (for example the tuner reference) | Existing tests |

## Plan (for the vendor, and what we do in each phase)
| Phase | Firmware | Our side | Exit test on a real pedal |
|---|---|---|---|
| 0. Talk | Vendor agrees scope; we send this document (without it, no work depends on them) | Add a design-only entry to the simulator behind a feature flag | none |
| 1. USB-MIDI in | USB-MIDI function; route CC, PC and clock to the existing receive paths; the existing maps keep working | `stompmidi` already sends; add a ports check and a test that a CC moves a parameter with no app | `stompmidi cc` over the pedal's own port changes reverb mix, measured end to end; the editing link and USB audio still work with it |
| 2. Link table + learn + monitor + caps | New nodes in B and D | Simulator models them; app UI and policy gates each new path after its own test | A link set from the app, a restart of the pedal, the same CC still works; learn fills the link |
| 3. MIDI out | Section C, USB first | Out page; `stompmidi listen` check | A preset change on the unit, a footswitch and a block bypass each emit the right message once |
| 4. BLE-MIDI, DIN thru | Second GATT service; thru and echo | Pairing notes in the guide; iPad check | A phone sends a CC with an editor connected at the same time |
| 5. Hi-res and extras | 14-bit CC, bank select, on-load messages | UI for each | Per-feature, as above |

Each phase is shippable on its own. The app adopts a feature only when `_midi_caps` says it is there, and allows its writes on a real pedal only after the controlled test in the last column ([write-policy.md](write-policy.md)).

## Risks and open questions (for the vendor)
1. Does the hardware have a DIN input and output, and how is today's MIDI input delivered (we've seen none of it on the wire)?
2. Is the USB gadget able to take a MIDI function alongside serial and audio without re-enumerating hosts that cache the device (Windows driver)?
3. Can the Bluetooth stack serve BLE-MIDI and the editing UART at once?
4. Where do preset-stored MIDI tables live: inside the 32 KiB preset record (is there room, and does a firmware downgrade keep working?), or elsewhere?
5. Real-time budget: can MIDI input be handled outside the node-tree path? The bridge's 21 ms per write is a tree-path cost.
6. Backward compatibility of presets with new link tables in older firmware (they must be ignored, not rejected).
7. Release process: how does the app discover support (`_midi_caps`) when a pedal runs a firmware older than the node?

## Evidence we can offer the vendor
The app's bridge shows demand and a working test rig: rules, learn and CC-to-parameter mapping are already implemented host-side; `stompmidi` (`crates/midi`) sends and monitors on any OS port; the simulator can model each new node so a vendor can try the UI before building firmware. See [settings-midi.md](guide/settings-midi.md) for the user-facing behaviour this would replace on the pedal.
