# StompStation PRO protocol notes (work in progress)

## Key facts (start here; the sections below are the dated working notes)
- NUL-terminated text frames; verbs `read`, `write`, `browse`. There is no `list` verb. Knob changes only show up in a full `browse root`, not in partial `tree` reads.
- The pedal exposes a self-describing node tree (`root\app\...` blocks, `root\settings`, `root\sys`, `root\presets`). The UI is driven by it: names, ranges and options come from node metadata.
- Chain: `root\app\router` = `[[slot, link, slot, link, ... 14 slots]]`. The odd entries are link tokens, `"s"` is series and `"p"` is parallel. VoidX writes uppercase `"P"`; a real pedal accepted it (2026-12-05, one link, held 6 s) and stores lowercase `"p"`, so the app reads `"P"` as `"p"`. Amp, Delay, Reverb (and the Gate) are `fixed`: the firmware echoes a write that moves them, then reverts it, so always read the router back.
- Each block type has a limited number of instances ("Available n of m" in the picker). The Expression slot holds either the volume pedal or the wah.
- Preset save and save as: `write root\app\preset:{"value":"<name>","save":"save"}`, `value` first (captured from VoidX and confirmed on a pedal, 2026-12-05); read the preset back afterwards. Several `write` or `read` lines can share one frame (up to 16 in this app): one round trip, see "Several lines in one frame".
- Tuner: `root\settings\tuner\on_off`, `root\settings\tuner\tuner\ref` (an enum string "432".."448"); `_freq` and `lvl` are read-only. F1-F4 default to amp Low/Mid/Treble/Gain; per-preset assignments are made on the pedal (storage not found yet).
- MIDI is receive-only in the tree: CC map `root\_ccN`, PC map `root\cpst` (per preset), clock `root\midi_tempo`, channel `root\settings\misc\midi_a`, global controllers `root\settings\misc\ctl3..5`. There are no MIDI-out settings in the tree. The unit has one 3.5 mm MIDI input and one 3.5 mm MIDI output jack (stated by the project owner 2026-12-07; the jack wiring, and what the output sends, are not recorded here). What firmware could do about it: [firmware-midi-proposal.md](firmware-midi-proposal.md).
- Hardware: Raspberry Pi CM4, firmware 2.2.4 (first captures) and 2.5.3 (user log 2026-12-06; the 2026-12-07 batching tests over USB ran on 2.5.3, see "Token line" below); 3.5 mm MIDI in and out; USB serial shows up as `/dev/cu.usbmodem*`.

Status: the protocol is **verified on hardware** (USB and Bluetooth); see "CONFIRMED" sections near the end and the "Tuner" and "Router" notes below. The first sections are the original static-inspection notes and are **superseded** where later sections disagree.

## Device (observed via `ioreg`, 2026-12-04)
- USB product "StompStation PRO", vendor "SONULAB", serial `STOMPPRO-…`
- idVendor 0x1D6B (Linux Foundation), idProduct 0x0104 (multifunction composite gadget) → embedded Linux; may expose more than one USB function (serial, possibly network).
- Serial node on macOS: `/dev/cu.usbmodemNNNN` (CDC-ACM). VoidX holds it open while running; do not open it concurrently.

## Hints from the VoidX binary (strings only; Flutter package `dsp_nodes`)
- Transports: USB serial (libserialport, baud rate is set but irrelevant for CDC), BLE (Nordic UART service `6E400001-B5A3-F393-E0A9-E50E24DCCA9E`, RX `…0002`, TX `…0003`, MTU negotiation), network (mDNS discovery, possible TLS socket).
- Model: the device exposes a **node tree** ("NodesSystem"). Messages mentioned: `browse` (`browse root`), `browse_response`, per-node notification subscribe/unsubscribe, "SENDING: …" debug, "Unknown command '…'", a `DATA` command, `UPD` packets for firmware update, "Unsupported protocol version" (a version handshake exists).
- The app builds the system "from string" → the tree description is probably text (JSON-like or custom) and the UI is generated from it, matching the data-driven UI design in PLAN.md.
- Presets are exported as "preset bundles" (files with names and content, per preset list/slot).
- Cloud (Firebase) features are separate from device control.

## Open questions (to answer by capture)
1. Framing on serial (newline, length prefix, COBS, SLIP?).
2. Exact grammar of `browse`, `get`, `set`, subscribe and notifications.
3. Version handshake and auth ("set password" exists in the UI).
4. Preset bundle file format and the transfer (`DATA`) command.
5. Whether the unit also offers a network API.

## How to capture (Apple Silicon cannot sniff USB)
- Windows: install VoidX for Windows + USBPcap + Wireshark; capture the StompStation USB device while changing one control at a time.
- Linux host with the unit attached and VoidX in a Windows VM using USB passthrough, with `modprobe usbmon` + Wireshark on `usbmonN`.
- BLE: Apple PacketLogger (Additional Tools for Xcode) with VoidX connected over Bluetooth.

---
## Update 2026-12-04: findings from the vendor's public repo
Source: https://github.com/voidxdevteam/voidx-public-app (GPL-3.0; firmware for the sibling "Mini Stomp-X", ESP32). The engine (`libvoidx.a`) is closed, but headers are public. The same VoidX app drives these devices, so the node protocol is shared. (Also public: `stomp_pro_usb_win_driver` — the PRO's Windows USB audio driver, C++.)

**Confirmed from headers (`Node.hpp` and friends)**
- The device exposes a tree of `Node`s. Node types: `float`, `enum`, `item`, `action`, `list`, `plist` (parameter list / preset), `ctrl`, `array`. Item sub-types: `string`, `system`, `color`, `hfolder`, `sfolder`, `vfolder`, `vfolder_tc`, `module`. Action types: `smp`, `smp_cfm`; status `idle`/`run`.
- Nodes serialise to **JSON** (`getJSON(description, recursive)`, incremental `getJSON_after(…, after, older, time, include_leaf)`) → the app can poll/subscribe for changes since a timestamp. Observed JSON keys: `value`, `action_type`, `style`, `type`, `desc`, `item_type`, `def`, `enc`, `unit`, `ref`, `src`, `options`, `index`, `save`, `shape`, `decimals`, `inverted`, `children`, `visible`, `parameter`, `display_name`.
- Float nodes: `min`, `max`, `default`, `unit`, `shape` (0.49–0.51 linear, else log/antilog curve), `inverted`, `decimals`. Enum nodes: `options` + `value`. OnOff is an enum `ON`/`OFF`.
- Lists (`NodeList`) = preset storage: fixed element count/size, 32-byte names, chunked read/write (`parseReadJSON`, `parseWriteJSON`, `writeStatusJSON`).
- Request entry point: `ComInterface::processRequest(std::string) -> std::string` (so strictly request/response strings); packet size 10000, poll interval 10 ms. Same handler is used for UART (`Serial`), BLE (Nordic UART) and Wi-Fi (TCP/UDP on a port, mDNS). Keys seen near the parser: `path`, `recursive`, `after`, `older`, `time`, `hash`, `token`, `password`, `read`, `write`, `data`, `index`, `size`, `status`, `info`, `error`, `update`, `start`.
- Auth: `Security` has `generateToken()`, `checkToken(token, hash)`, a default password and `hasPassword()` → a token handshake probably gates requests.
- Firmware update: `Update::update_start(json)`, `Update::update_data(json)`.

**Probing log (VoidX closed, port `/dev/cu.usbmodem2101`)**
- Listening 5 s: nothing sent unsolicited.
- Sent `\n`, `\r\n`, `browse root\n`, `browse\n`, `help\n`, `{}\n`, `{"cmd":"browse"}\n`: **no reply to any**. Likely the real request needs a specific JSON shape and/or a token/login first, or the control channel isn't this port's raw stream. Stop guessing; capture the real exchange.

**Licensing note**: headers are GPL-3.0. Re-implement the protocol from observed behaviour; do not copy their code into a non-GPL project.

**Next best options**
1. Windows capture (USBPcap + Wireshark) of VoidX's real exchange: fastest path to exact request grammar and the token handshake.
2. Disassemble `ComInterface::processRequest` in `libvoidx.a` (ELF objects with symbols; needs an Xtensa/RISC-V-capable tool such as Ghidra). Slower, but works offline with no hardware.

---
## Update 2026-12-04 (later): request grammar from `libvoidx.a` literals
`llvm-ar x libvoidx.a` → `ComInterface.cpp.obj` (Xtensa ELF, ESP32). The `.rodata` string table of `ComInterface::processRequest(std::string)` (in order of appearance) is:

`"\r\n"`, `"token "`, `" n\r\n"`, `" y\r\n"`, `"browse "`, `"dwrite "`, `"dread "`, `"list"`, `"read "`, `"write "`, `"supd "`, `"upd "`

Interpretation (hypothesis, not yet confirmed on the wire):
- **Framing: text lines terminated by CRLF** (not JSON-RPC, not binary).
- **Verbs** (each followed by a space and arguments): `token <t>`, `browse <path>`, `read <path>`, `write <path> <value>`, `dread` / `dwrite` (data/chunked read & write, used for preset lists and files), `list`, `upd` / `supd` (firmware update start/data).
- **Replies**: JSON bodies from `Node::getJSON` for browse/read; short acknowledgements ending ` y\r\n` (ok) or ` n\r\n` (rejected).
- `token <t>` establishes a session token checked by `Security::checkToken(token, hash)`; the Dart side's `last_token`/`read_time` fields suggest a per-connection token and a timeout.

**Probing on the PRO's CDC port after this (VoidX closed, DTR/RTS asserted, 115200 8N1)**: sent `token test\r\n`, `token \r\n`, `browse root\r\n`, `browse \r\n`, `list\r\n` → **still no bytes back**. So either (a) the PRO firmware differs from the Mini Stomp-X (the PRO's USB IDs are a Linux gadget, not ESP-IDF), (b) a handshake/token or different path syntax is required before it answers, or (c) VoidX uses another USB function/interface. Not resolved without seeing VoidX's real session.

Xtensa disassembly of `processRequest` was not possible with the installed LLVM 22 (no Xtensa disassembler) and capstone 5 (no Xtensa). Options: `pip install capstone>=6` in a venv, or Ghidra (Xtensa module).

---
## Update 2026-12-04 (disassembly of `ComInterface::processRequest`, Mini Stomp-X / ESP32 build)
Method: capstone 6.0 (Xtensa) + pyelftools on `ComInterface.cpp.obj` extracted from `libvoidx.a`. Decode is partly desynchronised on density instructions, so the following comes from the ordered call/relocation list, not full instruction-level reading. Treat as strong hypothesis.

**Flow of `processRequest(request)`**
1. `Security::hasPassword()` first → authentication gate.
2. `memchr` for `\r\n` → the input may contain several CRLF-terminated lines; each is handled in turn.
3. Dispatch by prefix (`strncmp`), in this order:
   - `token ` → `Security::checkToken(token, hash)`; on success the reply ends ` y\r\n`, otherwise ` n\r\n` (reply = request echoed + ` y`/` n`, via `basic_string::append`). `Security::generateToken()` produces a **16-hex-digit random token** (`%02X`×8, `esp_fill_random`) — the device-issued challenge/nonce.
   - `browse <path>` → `Node::pathToNode(path)` → `Node::getJSON(description, recursive)` → JSON reply.
   - `dwrite <path> …` → `NodeList::parseWriteJSON` → `NodeList::writeStatusJSON` (chunked write into a preset list).
   - `dread <path> …` → `NodeList::parseReadJSON` (chunked read from a list).
   - `list` → `Node::getJSON_after(…, time)` using `esp_timer_get_time` — **changes since last poll** (the app's subscription mechanism).
   - `read <path>` / `write <path> <json>` → `Node::parseJSON` (set node values).
   - `supd ` → `Update::update_start`; `upd ` → `Update::update_data` (OTA).
4. `Security::generateHash` mixes the password with the constant `voidxdevteam` (hash scheme TBD); the stored value is a node `Password` (`pwd`) in the tree.

**Reality check on the PRO.** This library is the *Mini Stomp-X* (ESP32). The StompStation PRO enumerates as a Linux-gadget USB device, so its server is likely a different implementation of the same text protocol, and possibly a different transport/port. Sending the above (with CRLF, DTR/RTS asserted) to `/dev/cu.usbmodem2101` produced no reply, including a bare `token \r\n`. Unresolved.

**Next cheap experiments (before resorting to a Windows VM)**
1. BLE: connect to the PRO's Nordic UART service (6E400001…) and send `token \r\n`; BLE is the same handler on the Mini X and is documented in VoidX strings. Needs a BLE client (e.g. `bleak` in a venv) and the unit advertising.
2. Network: check whether the PRO advertises mDNS (Wi-Fi/Ethernet) and speaks the same lines over TCP.
3. If neither answers: Windows VM (Parallels/QEMU) + USBPcap + VoidX for Windows.

---
## CONFIRMED 2026-12-04: USB works. Protocol verified on the wire and against the official spec
Official spec: https://www.voidxdevteam.com/voidx-control/voidx-protocol/ (linked from /voidx-control/getting-started/). Our observations match it.

**Why earlier probes failed:** requests are terminated by a **NUL byte (0x00)**, not CRLF. CRLF only separates multiple commands/response lines *inside* one frame.

**Framing**
- Frame = one or more lines separated by `\r\n`, ended by a single `\0`. Both sides wait for `\0` before processing. Client sends a request, then waits for the response (resend only after a timeout; value unspecified).
- USB: `/dev/cu.usbmodem*` (CDC-ACM), 115200 8N1 (baud irrelevant), assert DTR/RTS. VoidX does NOT hold the port exclusively while idle, but do not run both at once.
- Same framing for BLE (Nordic UART) and Wi-Fi (TCP; mDNS `_http._tcp`, instance `voidx…`, TXT `id=voidx`, `name`, `MAC`). VoidX probes discovered TCP devices every 5 s and sends `read root\sys\_name\0` on connect. (Verified with a local fake device.)

**Several lines in one frame (confirmed on the PRO over USB and Wi-Fi 2026-12-07):** a frame of `write` lines is answered with one `path:{"value":...}` line per write, in order, CRLF-separated. A frame of `read` lines is answered with the records run together with NO separator (`...}root\\app\\b:{...}`); cut them at `}root\` (see `frame::split_records`). A frame costs one round trip (about 21 ms) however many lines it holds, so 16 writes or reads take about as long as one. The echo of a write is not proof it was accepted. Details and timings in [write-policy.md](write-policy.md).

**Grammar**
```
<verb> <path>[:<json>]\r\n ... <verb> <path>[:<json>]\0
```
- Paths: backslash-separated from `root`, e.g. `root\app\preset`. Names have no whitespace/slashes; a leading `_` means read-only.
- `browse <path>` → every node (recursively) as `<path>:{desc,value,type,…meta}` lines. `read <path>` → `<path>:{"value":…}` lines (recursive). `write <path>:{"value":…}` → echo of the new value after constraint checking.
- Verified: `read root\sys\_name\0` → `root\sys\_name:{"value":"StompStation PRO"}\0`; `_ver` → `2.2.4`; `browse root\0` → 612 nodes, ~96 KB.
- Still undocumented officially (needs more probing or Dart analysis): list chunk transfer (`dread`/`dwrite`; `dwrite` and `dmove` have since been captured and used for presets and IRs, see below), `list` change polling (it answers blank on the PRO, see "Faster connects"), firmware update (`supd`/`upd`, never sent), token/password gate (`root\sys\key` empty = security off; firmware 2.2.4 answered without a token, 2.5.3 prefixes replies with a token line, see below), error responses, timeouts.

**Node types seen in the PRO tree (612 nodes on the first capture; a later full `browse root` was 694 nodes, see "Faster connects"):** float 306, item 133, enum 130, ctrl 27, plist 6, action 5, list 4, router 1. Top-level: `root\app` (477, the signal chain/effects), `root\settings`, `root\sys`, `root\usb`, `root\presets` (list: 60 slots, `"size":32768,"chunk":128,"item_type":"pst_pst"`), `root\app\preset` (plist referencing `root\presets`), `root\app\router` (signal-chain order as `[path,"s",path,"s",…]`), IR/NAM lists (`root\nam_amp`, `root\nam_drive`, `root\ir_list`), MIDI assigns/CCs, actions such as `root\pst_up`.
- float: `min,max,def,unit,shape,inv,decimals?`; enum: `options,def`; action: `value:"idle"`, `action_type`; ctrl: `ref` (target node), `src`.

**Tooling:** `tools/usb_client.py` (request/response over USB), `tools/fake_device.py` (logging fake TCP device). `traces/browse_root.txt` is a full tree dump and contains the device's unique ID and MAC → keep out of any public repo.

---
## Writes supported by this project (safety rules)
Only `write <path>:{"value":X}` is used, and only for float, enum and simple item nodes. The reply echoes the value the device actually holds (it may differ if the device clamps or refuses), and the client trusts that echo; a reply with an `error` key is treated as a failure. Before anything is sent, `stomp_core::Tree::validate_write` rejects: unknown nodes, read-only nodes (name starts with `_`), anything under `root\sys` (password, key, wifi, licence…) or `root\presets`, list/plist/action/router/ctrl/array nodes, non-finite or out-of-`min..max` floats, enum values outside `options`. The project's own `dwrite` and `dmove` writes (preset delete and reorder, IR upload) go through separate checked functions (see below). It never sends `supd` or `upd`. This section is the original 2026-12-04 rule set; what is allowed on a real pedal today, and what has been tried on one, is in [write-policy.md](write-policy.md) (`policy.rs` is the authority).

## Phase 2 writes (observed from VoidX against a fake pedal)
- **Chain**: `write root\app\router:{"value":[[p0,"s",p1,"s",…,p13]]}`: 27 entries, slot `i` is entry `2*i`, "" is empty. The node also carries `def` and `fixed` (amp, delay, reverb slots). Move/add/remove are each ONE write of the full list; a block instance may appear once; fixed slots never change. `stomp_core::Chain` validates this (`Tree::validate_router_write`), and the replay of VoidX moving EQ from slot 8 to 4 is a unit test.
- **Preset switch**: `write root\app\preset:{"value":"<name>"}` (by name). Many values change; re-read `root\app`. **Save**: same node with `{"value":"","save":"save"}` (the app's save uses the current name instead, see "Save as" below; saving works on a pedal, write-policy.md).
- **Save as, first attempt (superseded by the next entry; write seen from VoidX against the fake pedal; REAL PEDAL REFUSED IT 2026-12-05)**: sent to the real pedal over USB, `write root\app\preset:{"value":"<unused name>","save":"save"}` stored nothing (list unchanged) and left `root\app\preset` reading as `""`. The real save-as is something else (maybe a rename of the slot first, or a different node); capture what VoidX does on the real pedal. Earlier note on the same write follows.
- **Save as, recorded from VoidX against the real pedal (2026-12-05)**: exactly one request, `write root\app\preset:{"value":"<new name>","save":"save"}` (key order `value`, then `save`), no preceding write; the pedal echoed it, stored the preset in the first empty slot and made it the active preset. Our first attempt sent the keys in the opposite order and was ignored, so key order matters on the wire. Confirmed 2026-12-05 with the corrected order (`stompctl save-as`): stored in the first empty slot, active preset, but the list only shows it a moment after the pedal answers (poll for it).
- **Save as, what the app does with it**: the app writes it, then reads `root\presets` and `root\app\preset` back and requires the new name in both (the real pedal uses the first empty slot, see the entry above; `PresetStoreAt` then moves it with two `dmove`s). **Copy and paste do not exist on the pedal**: the app builds paste as select the copied preset, save as a new name, select the preset you were on. **New**: on a real pedal the app clears the chain and resets what is left, then saves as (see "Clear Chain" below; `PresetNew`). The simulator's own guessed `dstore root\presets:{"index":i,"name":n,"from":"blank"}` is a simulator-only stand-in, never sent to a pedal; no "load default" write is used by the app.
- **Model and footswitches**: `root\sys\_name` is `StompStation PRO` (three footswitches, presets in banks of three). A Core (one footswitch) is assumed to say "Core" there; capture its tree to confirm and to see whether its preset list or `cpst` differ.
- **MIDI test (PC/CC)**: simulator only. `midi root:{"status":<0xCn|0xBn>,"data1":n,"data2":v}` is a stand-in verb answering `root\midi:{"value":"<what happened>"}`; the simulator applies the pedal's own maps (`root\_ccN` targets, `root\cpst` per preset, channel `root\settings\misc\midi_a` shown 1-16). A real pedal receives MIDI on its 3.5 mm MIDI input jack, which this app has no transport for (the editing link is USB serial, Bluetooth or Wi-Fi, not MIDI); reaching it takes a computer MIDI interface and a cable or adapter that suits the jack, and a controlled test.
- **CC to any parameter (reverb, delay, EQ bands…)**: the `root\_ccN` map is only the fixed switches (block on/off, global volume, preset up/down). Parameters are reached through the six `mctrl` controllers: global `root\settings\misc\ctl3..5` ("Global Controller 1-3") and per preset `root\app\output\pst\ctl1..3` ("Controller 1-3"; they are part of the preset). Each has `src` (`Ctrl` or `MIDI CC`), `opt1_address` (the CC, 32-127, one per controller), `lrn` (learn), a read-only `_st`, and `lnk1..3`, each with `lnk` (the target), `min` and `max` (percent of its range).
  - **Captured on a pedal 2026-12-06 (read-only, USB, `tools/ctl-snapshot.sh`; the settings were made in VoidX):** Global Controller 1 = source `MIDI CC`, address `40.0`, `lnk1\lnk` = `"root\\app\\reverb\\mix"` (the target's full path as a string, JSON-escaped backslashes), `min` 0.0, `max` 100.0. A preset controller held links to `root\app\eq2\eq_nbands\level` (a float) and `root\app\gate\on_off` (an ON/OFF switch), so targets are floats or on/off switches. `opt1_address` is a float: a preset controller read `39.600002` for what VoidX shows as 40, so round it. VoidX counts a link as set if its string is non-empty (leftover bytes show as "3" links).
  - **Unused global controllers 2 and 3 were uninitialised** on this pedal until VoidX set them: `src` and `lnk` held leftover bytes (sometimes breaking the line's JSON, even a node path), address 0, max 0. `Tree::from_browse` skips such a line and records its path (`Tree::skipped`); `stompctl tree` prints a note.
  - **Reads are flaky:** a `browse`/`read` reply is sometimes just the live level meters (`_in0`, `_out0`) or cut short, so compare only complete snapshots.
  - The simulator models this: `Client::assign_controller` writes `src`, `opt1_address`, `lnkN\lnk`, `min`, `max` (and refuses a second CC while another link is in use); a CC on a controller whose `src` is `MIDI CC` and whose rounded address matches drives each link over its min..max percent. **Still unconfirmed:** that a CC from a MIDI source then moves the parameter, the MIDI learn flow, and that an on/off link switches at 50 percent (a guess). Writes to `src`-valid controllers were confirmed over USB 2026-12-06 and are allowed (write-policy.md); a controller whose `src` is leftover bytes is refused.
- **Live knob (F1-F4) assignment**: GUESS. The app reads a parameter path from `lnk1..3` of `root\app\output\pst\ctl1..3` (and `root\settings\misc\ctl3` for the fourth), falling back to amp Low/Mid/Treble/Gain, and the simulator-only picker (Settings > MIDI, Development features) writes `lnk1` and clears `lnk2..3`. Four knobs against three per-preset controllers shows the mapping is not right yet; capture first (docs/capture.md).
- **Clear Chain / Load Default Chain** (captured from VoidX through the proxy 2026-12-05): there is no request for them, VoidX does them from its side with ordinary writes. Clear Chain is one `write root\app\router` with every slot that is not `fixed` emptied (the fixed ones are amp, delay and reverb), then a `write` of every parameter of the blocks that remain to its `def`. Load Default Chain writes the router's `def` value, then every parameter of every block to its `def`. The app does the first for a new preset (`Client::blank_chain`, writing only the values that differ). Opening an empty slot in VoidX is just `write root\app\preset:{"value":""}`: the pedal then shows an unnamed preset but keeps the loaded sound, so VoidX's own "new" is a copy of the current sound.
- **Preset reorder** (captured from VoidX and confirmed with the app's own write on a pedal over USB, 2026-12-05): `dmove root\presets:{"index":i,"index2":j}` takes the preset out of slot `i` and puts it in slot `j`; the ones between close up (a move of 32 to 35 shifted 33-35 down by one). The pedal just echoes the request, so the list is read back. A swap is two moves (`lo`→`hi`, then `hi-1`→`lo`). Moving into and out of EMPTY slots works the same way (an empty slot is just `""` in the list), and a swap with an empty slot is a clean swap; both tried on 2026-12-05.
- Still never sent to a pedal: `supd`, `upd`, anything under `root\sys` except the Wi-Fi name and password, model uploads (`dwrite` into `nam_amp`/`nam_drive`). Sent and confirmed on a pedal over USB: `dwrite` for preset delete and IR upload, `dmove`. Clear Chain's parameter resets are ordinary writes and are sent (`PresetNew`).

---
## CONFIRMED 2026-12-04: Bluetooth LE works
- The PRO advertises as `StompStation PRO` but does **not** list the UART service in its advertisement: find it by name, then discover services.
- Nordic UART Service `6E400001-…` (write `…0002`, notify `…0003`), MTU 515, no pairing or token. Same NUL-terminated frames as USB; replies (e.g. `browse root`, ~88 KB) arrive as many notifications and are reassembled until the NUL.
- One central at a time. After a disconnect the pedal takes ~10–25 s to advertise again, so reconnect scans need a ~30 s timeout. Disconnect cleanly before exiting.
- macOS: the process needs Bluetooth permission (a shell without it aborts with SIGABRT); the Tauri app declares `NSBluetoothAlwaysUsageDescription` in `app/src-tauri/Info.plist`.
- Implementation: `crates/core/src/ble.rs` (`stompctl --ble`, app source `ble`). Probe: `tools/ble_probe.py`.
- Wi-Fi provisioning (captured 2026-12-05 from VoidX against `stompsim`, not the pedal): two plain writes, each sent when its field is committed, about 1.4 s apart: `write root\sys\wifi\ssid:{"value":"<name>"}` then `write root\sys\wifi\password:{"value":"<password>"}`. No join button, no third request and no write to `state`; VoidX read nothing back in that window. On the real pedal, after VoidX joined a network: `read root\sys\wifi\state` returned `CONNECTED` on three clean reads (`DISCONNECTED` before). Intermediate and failure values are still unknown (no wrong-password attempt yet). VoidX accepted a 5-character password (the app requires 8 to 63).
- Still untested on hardware: Windows/Linux/iPad BLE. Wi-Fi has been used on a real pedal (the user connected through the app after joining, 2026-12-05; batched writes timed over Wi-Fi 2026-12-07, see write-policy.md), but not on Windows, Linux or iPad. The app's Wi-Fi transport (`stomp_core::net`: TCP with the same frames, mDNS `_http._tcp` discovery filtered on instance `voidx…`/TXT `id=voidx`, port from the announcement) is also covered by loopback tests against the simulator.


## Faster connects: what reads and `list` return (probed 2026-12-06, real pedal, USB and Bluetooth)
- `browse root` is ~117 KB / 694 nodes: 113 ms over USB, **~4.7 s over Bluetooth** (each round trip costs ~60-70 ms there). About 80% of the bytes are metadata, ~30% values.
- **`read` of a container returns (almost) nothing:** `read root` was 121 bytes, `read root\app`, `root\app\amp`, `root\settings` and `root\settings\tuner` were blank (2 bytes), `read root\sys` returned only the level meters (`_meters\_in0`, `_in1`). A single leaf (`root\app\preset`) and the small top-level lists (`presets`, `ir_list`, `nam_amp`...) read fine. So values can only be had in bulk with `browse`, and a saved-metadata connect does not work (an attempt was removed; `stompctl timing` still prints whether it would). Unverified guess: container reads return only values that changed since the last read; a knob-turn test came back blank, so this is not confirmed. **Checked on hardware (USB, 2026-12-06):** the app's preset-select refresh (`read root\app` right after the select) does work: switching Brit Lead - HP42 to Blues Club - CR and back, the read returned 44 changed values each time and a full browse afterwards found 0 values under `root\app` still different (`stompctl --allow-write select NAME` prints both numbers). So a container read does return data after a preset change but was blank when nothing had changed, which fits the guess above (only values that changed since the last read); the knob-turn variant of that test was never confirmed.
- **Any read takes the pending changes (USB, 2026-12-08, pedal on `/dev/cu.usbmodem2101`, one nudge of the volume knob per round):** after a nudge, `read root\\sys\\_meters` returned nothing for the knob and the `read root\\app` right after it returned nothing either; with `read root\\app` first the change came back. So the change feed is not per path: whichever read comes first gets every pending change, and a read of another path discards the ones it does not return. Anything that reads a different path on a timer (the app's level meters, every 150 ms over USB) hides changes from the main refresh. The app now reads `root\\app` first in the same frame as the meters and applies what that returns. With the fix, the app followed the volume knob, a block switched on and off and other parameters on the pedal over USB (user check, 0.9.6). Not yet checked over Bluetooth or Wi-Fi, or with two apps connected at once.
- **CONFIRMED on hardware (USB, 2026-12-06, `stompctl watch 'root\\app' 30`): a container `read` is a change feed.** With knobs being turned on the pedal, `read root\\app` once a second returned only the paths being moved (amp `low`/`mid`/`treble`/`gain`, `output\\vol`), 36-76 bytes per poll, repeated while a knob kept moving, and was blank when nothing moved (4 blank polls of 30). So the pedal reports each changed value to the next `read` of an ancestor; nothing is returned for an unchanged tree. Not yet checked: whether a block on/off or a footswitch preset change also shows up, whether the app's own writes echo back, and Bluetooth (each poll should cost one ~60-70 ms round trip).
- `list`, `list 0` and `list 1` answer in 10-60 ms with a blank 2-byte reply (not a usable change feed).
- Tools: `stompctl timing`, `read-sizes PATH...` and `probe-list` (all read-only, print sizes and paths, never values).

## Token line on replies (firmware 2.5.3, from a user diagnostics log 2026-12-06)
- On macOS a pedal on firmware 2.5.3 began every reply (USB and Bluetooth) with a line `token <16 hex digits> n`, the same value for a whole connection, then the usual lines: `read root\sys\_name` came back as `token A07F… n\r\nroot\sys\_name:{"value":"StompStation PRO"}`. Reads and `browse` carry the data after it; the line broke `Tree::from_browse`. `FrameReader` drops a leading token line when data follows (`frame::strip_token_line`); a reply that is only a token line is kept. On firmware 2.5.3 over USB consecutive `read` answers also arrive run together on one line; `frame::split_records` splits them (0.9.0). **Unverified:** why the pedal sends the token line (the `n` suggests a token check that failed), and whether writes are accepted while it says `n` (the 2026-12-07 USB batching tests ran on 2.5.3 and values wrote and read back, but whether a token line was present in those replies was not recorded). The run-together split (0.9.0) was not tried over Wi-Fi or Bluetooth.

## Tuner (verified on the pedal)
- `root\settings\tuner\on_off` (`ON`/`OFF`) switches the tuner; `…\tuner\ref` is the reference pitch (an enum of strings such as `"440"`).
- One batched `read root\settings\tuner` returns `…\tuner\_freq` (Hz), `…\tuner\lvl` (input level, dB, read-only) and the two values above; the app polls this about 30 times a second. `_freq` and `lvl` are never written.
- The app writes `on_off` OFF when the tuner view closes, the session ends or the window closes, so the pedal is never left in tuner mode.

## Router read-back (verified)
- `root\app\router` is one list of 27 entries: 14 slot entries and 13 link tokens between them. Only the token `"s"` has been seen on a real pedal. VoidX writes `"P"` for a parallel link (captured against the fake pedal, 2026-12-05) and it can be set on any link, including links beside empty slots. On a real pedal a write of `"P"` to the link between EQ and an empty slot was echoed as `"P"`, read back as `"p"` for 6 s, and reverted cleanly. The user reported on 2026-12-06 that parallel "seems to work so far" (details not recorded). Not recorded as tested: specific real block pairs, a run of three or more, how a group sounds.
- Slots marked `fixed` (Amp, Delay, Reverb) cannot be moved. The pedal **echoes** a write that moves one and then **reverts** it, so the echo is not proof; the app reads `root\app\router` back after every chain write and shows what the pedal holds.

## Preset delete and model/IR upload (delete and IR confirmed on a pedal; models simulator only)
Model select (`write <plist path>:{"value":"<name>"}`) and the Settings actions are modelled on guesses and are never sent to a real pedal. Preset save and delete are confirmed (below and write-policy.md).
- **Delete a preset** (captured from VoidX through the proxy, and confirmed with the app's own write on a pedal over USB, 2026-12-05): `dwrite root\presets:{"index":i,"chunk":-1,"value":"<256 hex zeros>"}`, i.e. a blank 128-byte record for slot `i`, keys in that order. The pedal echoes `dwrite root\presets:{"index":i,"chunk":-1}` (no list) and then shows slot `i` as `""` in `root\presets`, possibly a moment later (read back until it does). It does NOT shift later presets up: deleting 37 left 38 where it was. VoidX selects another preset first when the deleted one is active (`Client::delete_preset` does the same). There is no "New" or paste write either: the app creates a preset by saving the current sound into an Empty slot (VoidX lists all 60 slots, Empty ones with a pencil); on a pedal that is `PresetNew`, `PresetStore` and `PresetStoreAt` (write-policy.md).
- **Adding a model or IR** (captured from VoidX against `stompsim` 2026-12-06, NOT yet against a real pedal, so the pedal's own answers and any limits are unknown): one `dwrite <list>:{"index":i,"chunk":c,"value":"<hex>"}` per chunk, about 20 ms apart, each acknowledged by the fake with `dwrite <list>:{"index":i,"chunk":c}` (the form the real pedal uses for preset writes). `<list>` is `root\nam_amp`, `root\nam_drive` or `root\ir_list`; `index` is the slot.
  - **Chunk 0** is a 128-byte header: the display name, NUL padded, nothing else non-zero (names seen were 23-28 characters; the 32-byte limit is assumed from the preset list, not seen).
  - **NAM** (slot 1 MiB, chunk 1024, `gzip:true`), verified against the source files (two BadCat `.nam`, 295,006 and 294,007 bytes; one was a `SlimmableContainer`): chunks 1..N are a gzip stream of **the original `.nam` file byte for byte, followed by zero bytes** (236,845 and 562,957 of them), so VoidX does not convert or re-serialise the model. The gzip header is `1f8b0800 00000000 0013` (no flags, mtime 0, OS byte 0x13). The deflate data is not what zlib produces at any level (first bytes differ; sizes are within a few tens of bytes), so VoidX uses another encoder. The padded stream is cut after a whole number of chunks (129 and 130) with `0x11` bytes to fill the last one, and it never ends cleanly (no final block, no CRC trailer). Both models went the same way, so VoidX does not filter by architecture; **whether the pedal runs A2 / `SlimmableContainer` models is not known**.
  - **NAM footer**: one more 1024-byte chunk follows (130 and 131): 1000 bytes of `0x11` and a 24-character footer whose characters are not all hex (`91ffeff8df13a69e5d00001000gz` + zeros for the first model, `91ffdff8df2053161100001000gz` + zeros for the second; the `gz` and the odd length suggest numbers pushed through a hex encoder with no bound on a nibble). It differs per file and is **not decoded**: it is not a CRC-32, Adler-32, CRC-16 or byte sum, and not a length (source, padded or compressed), of any buffer I tried. A faithful NAM upload cannot be built until it is. Next: upload the SAME model twice (identical footer means it depends only on the content) and a tiny hand-made `.nam`.
  - **IR** (slot 8192 bytes, chunk 128, item type `wav_48000`), verified against the source files (York Audio FDMN 412, 48 kHz, 24-bit, mono, 24,050 frames): chunk 0 the header, then exactly 64 chunks of 128 bytes = **the first 2048 samples of the file, scaled to unit energy (sum of squares 1.0), as mono float32 little-endian**, not gzipped, no footer chunk. Matches to 4e-8 (float32 rounding) with no offset and no fade. **Not yet seen:** how VoidX treats a 44.1 or 96 kHz file (resample?), a stereo file (mix or left channel?), or one shorter than 2048 samples (zero-padded?). Upload one of each, keeping the files.
  - **Confirmed against the real pedal 2026-12-06 (VoidX through the recording proxy, USB):** an IR (slot 22) and a model (`nam_amp` slot 10) were each uploaded to an empty slot. The pedal answered every chunk with the next chunk number and the last with `-1`, exactly as the fake does (the pace was the same, about 20 ms), and afterwards both names were in the lists (`count` unchanged, the slot filled). No end-of-upload message; the pedal needed no pause. Our own writer, `Client::upload_ir`, matches VoidX's capture byte for byte in a test and put a 48 kHz IR in an empty slot over USB (`stompctl send-ir`, 2026-12-06, write-policy.md).
  - **No end-of-upload message** was seen, on the fake or the real pedal: the last chunk is the last request. The fake puts the name in the list at chunk 0; when the real pedal lists the slot (chunk 0 or after the last chunk) was not recorded, and what it does with a name that already exists, a full slot, a second upload of the same model, or a rename, delete or reorder of a model or IR is unknown (docs/capture.md). `Client::upload_ir` has been used on a pedal (`stompctl send-ir`, write-policy.md); model upload is still simulator only.

## Firmware releases (vendor page, checked 2026-12-08)
Firmware is published on https://sonulab.com/stompstationpro/ as one `s_pro_X_Y_Z.zip` download per version (latest then 2.5.3, back to 1.2.0), with no dates, checksums or signatures on the page; some versions say PRE RELEASE or beta in their text and link titles can name the wrong file, so the version comes from the file name (`crates/core/src/firmware.rs`, `app/src-tauri/src/firmware.rs`). The app only reads that page. Flashing (`supd`/`upd`) is still never sent: it needs a VoidX capture of an update and a controlled test before any write is added (write-policy.md).
