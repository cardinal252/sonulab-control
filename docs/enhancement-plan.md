# Enhancement plan (open issues audit, 2026-12-08)

Audit of the open GitHub issues against the code on branch `device-model` (HEAD `1b5ea0b`). "Built" means the code and tests exist; nothing here has been checked on a real pedal unless the issue says so. Design boards for the open items are in `design/` (listed on the canvas).

## 1. Audit

### Built, waiting for a real-pedal or user test (label `ready to test`)
| Issue | Evidence in the code | Gap |
|---|---|---|
| #8 iPhone MIDI bridge | bridge rules export/import and iPhone layout documented in `docs/guide/settings-midi.md` | not run on a physical iPhone |
| #9 Tuner as a bridge target | `crates/core/src/bridge.rs` allows `TUNER_ON` | not tried with a real controller |
| #10 Cmd+, opens Settings | `EditorDock.svelte:44` handles `,` with Cmd/Ctrl | Escape-to-close and macOS behaviour not re-checked here |
| #11 numeric entry, fine adjust, reset | `ValueEdit.svelte`, `lib/valueedit.ts` | none found |
| #12 USB/Wi-Fi/BLE availability and switch | `BottomBar.svelte` transport buttons with state and tooltip | no signal strength (see #34) |
| #13 export a selection of presets | `PresetList.svelte` checkboxes, `export-selected` | none found |
| #20 reset gain vs reset band | `EqBandMenu.svelte` (`eqmenu-gain`, `eqmenu-band`) | none found |
| #24 several MIDI inputs | bridge listens on all inputs (README 0.8.0) | two physical controllers untested |
| #26 portable backup with preview | `PortableBackup.svelte` preview | never restored to a real pedal |

These need a test pass, not more code. Close each once the test is recorded in `docs/guide/limits.md`.

### Implemented on a branch, not released
- #30 desktop update offered on the connection screen: commit `1b5ea0b` on `device-model` (issue comment says so). Remaining: merge and release.

### Not built
| Issue | State |
|---|---|
| #14 EQ band names and notes | no code. Editor metadata only (snapshots, exports). |
| #25 headphone routing and level | no UI beyond the generic Settings row. Depends on what the pedal exposes. |
| #27 signal and DSP diagnostics | only connection diagnostics exist (`Diagnostics.svelte`). Meters `_in0`/`_out0` appear in the protocol notes; no DSP load or latency source is known. |
| #29 chrono unmaintained | `chrono` is only a transitive dependency (via `serde_with`, `Cargo.lock`). Not fixable here directly; see plan. |
| #31 preset detail pane | no code. LED colour node not identified in `docs/protocol.md`. |
| #32 library storage meter | no code; no free-space source known (names only are compared today). |
| #33 command palette | no code. |
| #34 multi-device Devices screen | partly covered by the Device section and #12; no signal strength or list of several pedals. |
| #35 Live neighbours and block toggles | partly built: Live has prev/next steppers, footswitches and a chain row (`LiveView.svelte`); no neighbour tiles or block toggles. |
| #36 Settings sections | partly built: 8 sections exist (`SECTION_LABELS`); no group headings or descriptions. |
| #37 faceplate-first editor | partly built: Faces view and a faceplate control style exist (`prefs.ts` `ChainView`); not the editor default. |

## 2. Design boards
One board per item, in `design/`: `PresetDetail` (#31), `LibraryStorage` (#32), `CommandPalette` (#33), `Devices` (#34), `LiveStage` (#35), `SettingsSections` (#36), `BlockEditor` (#37), `EqBandNotes` (#14), `SignalDiagnostics` (#27, #25). They are static first drafts using tokens only (`pnpm design:check` passes). They are not yet published to the Design artifact (`design/README.md`: publishing overwrites edits made in the design page, so ask first), and nobody has reviewed them.

## 3. Order of work
1. **Test pass** for the nine `ready to test` issues, then update `limits.md` and close them. Needs the pedal.
2. **Release** #30 (merge `device-model`).
3. **Pure UI, no new writes** (simulator and demo are enough):
   1. #36 Settings headings and descriptions (small; touches `SettingsView.svelte` and all language files, so wait until the other session's uncommitted Settings edits are committed).
   2. #33 command palette.
   3. #35 Live neighbour tiles and block toggles (toggles use existing block writes).
   4. #37 faceplate-first editor default.
4. **Editor metadata** #14 EQ band notes (snapshot and export format change; migration for old snapshots).
5. **Needs protocol work first** (capture, then simulator, then one controlled hardware test per `write-policy.md`): #31 LED colour and saturation (read-only chain summary can ship first), #32 free space, #34 signal strength per link, #25 headphone, #27 DSP and latency.
6. **#29** dependency: check which crates pull `serde_with` with the `chrono` feature; try disabling the feature or updating; otherwise add a documented audit exception until upstream moves.

## 4. Risks
- The Settings and firmware files have uncommitted changes from another session; do not build on them until those land.
- Every new label needs all seven languages (`docs/i18n.md`).
- Boards describe behaviour that is a proposal, not a measured pedal capability.
