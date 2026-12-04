# StompStation Control — Plan

A lightweight, cross-platform (iPad, macOS, Windows, Linux), fully automation-tested replacement for VoidX-Control, for the Sonulab StompStation Pro.

## 1. What we learned about VoidX (read-only inspection of the installed v1.30.0 bundle)

| Finding | Implication |
|---|---|
| Built with **Flutter** (Dart AOT), by Celo S.r.l. | The UI is a normal app, not a native Apple one. The protocol is not hidden behind Apple frameworks. |
| **BLE** using the Nordic UART Service (`6E400001/2/3-B5A3-F393-E0A9-E50E24DCCA9E`) | Bluetooth LE is a command channel: write to `…0002` (RX), notify on `…0003` (TX). |
| **flutter_libserialport** | USB serial is also supported (desktop only). |
| **flutter_nsd** (mDNS/Bonjour discovery) and an `/api/v1/models` path | Network (Wi-Fi/Ethernet) control is supported, and the unit may expose an HTTP/TCP API. |
| Protobuf classes (`BleStatusInfo`, `NegotiateMtuInfo`…) | **Correction:** these belong to the BLE plugin, *not* the device protocol. The device protocol is a self-describing **node-tree** protocol (see `docs/protocol.md`): the unit sends its own parameter tree via `browse`, the app subscribes to nodes and gets notifications. Not MIDI SysEx. |
| Live device: USB `SONULAB StompStation PRO`, CDC serial `/dev/cu.usbmodem2101`, Linux-gadget USB IDs | The unit runs embedded Linux; USB serial is the transport VoidX is using right now. |
| Firebase Auth/Firestore bundles | Probably cloud preset sharing and licences. This is out of scope for v1, and the unit should work offline. |
| No public protocol docs (web search found none) | **Protocol discovery is the project's critical-path risk.** Do it first. |

Screenshot features to reach parity with: preset browser (banks 01A–…, rename, reorder by drag, import/export/delete), preset header (save, prev/next), signal-chain strip (13+ slots, bypass, lock icons), global/preset volume and level, global/preset tempo, per-block parameter pages (mode selector, sliders, sections such as "Tone and Character", sub-effects with their own bypass such as Tremolo), parameter lock and MIDI-assign dots, block add/delete/swap.

## 2. Recommended stack

**Rust core + Tauri 2 shell + TypeScript UI (Svelte).**

- **`core` (Rust crate)**: protocol codec (framing + node-tree messages; exact encoding TBD in Phase 0), device session/state machine, preset model, and a `Transport` trait with implementations for BLE (`btleplug`), USB serial (`serialport`) and TCP/WebSocket. The same crate also builds a **simulated device** that speaks the real protocol. This simulator is what makes everything testable.
- **Tauri 2 shell**: one codebase for macOS, Windows, Linux and iOS/iPadOS. Installers are about 5–15 MB (uses the system webview), idle RAM is low, and the app starts fast.
- **UI**: Svelte + TypeScript, with a custom design system (dark, touch-first, 44 px minimum targets, pointer + keyboard + Pencil). Talks to the core through typed commands and events only.
- **iPad caveat**: iPadOS apps cannot use generic USB serial. **iPad uses BLE and Wi-Fi only.** BLE on iOS goes through CoreBluetooth, either via btleplug or a small Swift Tauri plugin if btleplug's iOS support falls short.

**Alternative: Flutter** (same as VoidX). It has the most mature single-codebase story, with `flutter_blue_plus` and `flutter_libserialport` already proven against this device, plus integration_test and golden tests. Costs: a larger binary (~25–40 MB), Skia/Impeller rendering that feels non-native on desktop, and a Dart-only core that is harder to reuse in a CLI or headless tests. I would pick Flutter if you want the lowest delivery risk on iPad. I would pick Tauri if "lightweight" and a reusable, headless-testable core matter most.

Decision for you: Tauri/Rust (recommended) or Flutter.

## 3. Architecture

```
UI (Svelte)  ──typed commands/events──▶  Tauri shell
                                           │
                                  core (Rust, no UI deps)
                          ┌────────────────┼─────────────────┐
                    protocol codec     device model       transports
                    (protobuf)     (presets, chain,     BLE | USB serial |
                                    params, undo)       TCP/WS | Simulator
```

- The device state is a single observable store in `core`. The UI is a pure function of that state.
- Every parameter write is optimistic, then reconciled with the device echo. Edits are coalesced (slider drags) and rate-limited to what BLE can sustain.
- Undo/redo, offline preset library (files on disk) and import/export live in `core`.
- Effect/parameter metadata (names, ranges, units, sections) is **data-driven** (JSON generated from the protocol), so the UI renders any block without per-effect code.

## 4. Phases

### Phase 0 — Protocol discovery (gate; ~1–2 weeks)
Goal: a written spec and a replayable trace corpus. **Done**: the wire protocol is text (NUL-terminated frames, CRLF lines), not protobuf; see docs/protocol.md.
1. Ask Sonulab/Celo support for a protocol spec (cheap and may save weeks).
2. Capture traffic between VoidX and your own unit: BLE with Apple PacketLogger (Additional Tools for Xcode) or a nRF Sniffer; serial with a serial monitor; network with Wireshark/`tcpdump` and Bonjour browsing.
3. Decode the captured stream (likely text/line-based `browse`, subscribe, set and notification messages), then infer semantics by changing one control at a time and diffing. Note: Apple Silicon Macs expose no USB capture interface, so capture on Windows (USBPcap + Wireshark, VoidX has a Windows build), a Linux box with `usbmon`, or via BLE. Cross-check against names in the VoidX Dart snapshot (strings are readable; a Dart AOT decompiler such as blutter can recover class and field names).
4. Document: framing/chunking over BLE MTU, handshake, password/pairing, preset read/write, parameter set/get, chain edit, file transfer (NAM models/IRs, if any), firmware version negotiation.
5. Output: `docs/protocol.md`, `proto/*.proto`, `traces/*.jsonl` (sanitised). **This inspection is for interoperability with hardware you own; do not redistribute VoidX code or assets.**

Exit criteria: from a script, connect, list presets, load one, change one parameter, and see the unit respond.

### Phase 1 — Core + simulator (~2 weeks)
- Workspace, CI, codec with round-trip tests against recorded traces, `Transport` trait, session state machine.
- Simulated device replaying and generating protocol responses, with fault injection (drops, delays, disconnects, firmware mismatch).
- CLI (`stompctl`) for scripting and debugging: also a headless E2E harness.

### Phase 2 — Vertical-slice UI (~2–3 weeks)
Connect screen (transport picker, device discovery, pairing), preset list and loading, signal-chain strip, one generic parameter-panel renderer, volume/level/tempo. Runs on macOS, and in a browser against the simulator for fast iteration.

### Phase 3 — Feature parity (~4 weeks)
Preset rename/reorder/save/import/export/delete, chain edit (add/remove/move/bypass), all block types via metadata, locks/MIDI-assign, global settings, tempo/tap, firmware info, error and reconnect UX, keyboard shortcuts, iPad layout (split view, Pencil, landscape/portrait).

### Phase 4 — Platform builds and polish (~2 weeks)
Windows/Linux BLE and serial permissions (udev rules, Bluetooth stack differences), iOS CoreBluetooth background and permissions, code signing and notarisation, auto-update, accessibility pass, performance budget (cold start < 1 s, idle CPU ~0%).

### Phase 5 — Release
TestFlight, GitHub Releases (dmg, msi, AppImage/deb), docs, optional Homebrew/winget.

## 5. Test strategy (the "fully automation tested" requirement)

| Layer | Tooling | What it proves |
|---|---|---|
| Codec | Rust unit tests, `proptest` round-trips, golden traces from real hardware | Wire format is correct and stable |
| Session/state | Rust tests against the simulator, with fault injection | Reconnects, ordering, optimistic updates, no lost edits |
| UI components | Vitest + Testing Library | Controls, sliders, keyboard/touch behaviour |
| Visual regression | Playwright screenshots per component and screen, light/dark, iPad and desktop sizes | No UI drift |
| End-to-end | Playwright against the web build + simulator (fast, runs on every PR); `tauri-driver` (WebDriver) against the real desktop app on macOS/Windows/Linux CI | Whole app works on each OS |
| iPad | XCUITest (or Appium) smoke suite in the iOS Simulator with the simulator transport (the iOS Simulator has no BLE) | App launches, flows work |
| Hardware-in-loop | Opt-in nightly job on a self-hosted runner with a real StompStation | Simulator stays faithful to the real unit |
| Conformance | Run the identical scenarios against the simulator and the real device and diff the results | Catches simulator drift |

CI: GitHub Actions matrix (macOS, Windows, Ubuntu), required checks on every PR, coverage gates on `core`.

## 6. Risks

1. **Protocol discovery** (biggest): mitigated by Phase 0 as a hard gate, and by asking the vendor.
2. **BLE reliability across OSes**, especially Windows and Linux (BlueZ): keep USB and TCP as first-class alternatives on desktop.
3. **iPad has no USB serial**: BLE/Wi-Fi only; confirm the unit's Wi-Fi/network capability in Phase 0.
4. **Firmware changes** by the vendor: version negotiation, tolerate unknown fields, conformance suite.
5. **Tauri iOS maturity**: spike a BLE + UI "hello world" on a real iPad in Phase 0/1; fall back to Flutter if it fails.
6. **Licensing/trademark**: do not use Sonulab or VoidX branding or assets. Use a neutral name.

## 7. First concrete steps

1. Confirm the stack choice (Tauri/Rust vs Flutter).
2. Confirm which transports you actually use and which unit firmware version it runs.
3. Scaffold the repo (`core/`, `app/`, `proto/`, `docs/`, `traces/`, CI) and start Phase 0 captures.
