# Plan: drive the RigForge sound engine from this app's UI

Status: proposal, revision 3 (2026-12-07). Decisions recorded below. Nothing here is built. Based on reading both codebases; RigForge was not built or run for this plan.

## Progress (branch `device-model`)

- Done: neutral model and capability types, graph operations and fit checks (`app/src/lib/device/types.ts`, `graph.ts`), the pedal adapter over the existing tree (`pedal.ts`), a fake backend with arbitrary limits (`fake.ts`), conformance and limits tests, and `store.capabilities` / `store.deviceModel()` (read only). No behaviour change; all existing tests pass.
- Done (chain edits, first part): neutral edits by block id (`edit.ts`: remove, insert, move, parallel, series), a general graph implementation with capability checks (long branches and nesting on graph devices), the pedal translation (`pedalEdit`), and the store routing remove, parallel-lane and leave-parallel through it (`store.applyChainEdit` for new callers). Known difference: the pedal's slot shifting steps blocks over the locked amp slot (existing `chain.ts` behaviour), the general edit keeps their order; tests pin this.
- Not done: slot-gesture edits (slot-to-slot move, swap, drop on a wire, link toggles, add/replace from the picker) still use `chain.ts` directly; components still read `parseChain`; the rest of the store (blocks, params, assets, presets), the Rust `DeviceBackend`, and everything in Phases 0, 3 and 4 (RigForge spike, routing rework, engine backend, graph editor).

## Principle

Keep this app's **UI**. Do not keep the SSP's **protocol or node tree** as the contract. The UI should depend on a device-neutral model that says what a device *can do*, and every backend (the SSP, the simulator, the RigForge engine, anything later) adapts itself to that model. Where backends differ, the UI reads **capabilities** and adapts, instead of assuming SSP limits.

## Where the UI is coupled today

The UI is not transport-coupled, but it is **schema-coupled**. `connect` returns a `Snapshot` of raw nodes, `model.ts` wraps them in a `Tree`, and the logic reads SSP paths directly (`root\app\router`, `root\app\output\pst\ctl1`, `root\settings\tuner\…`): `store.svelte.ts`, `chain.ts`, `blocks.ts`, `blockTemplate.ts`, `faceplates.ts`, `midimap.ts`, `live.ts`, `globalEq.ts`, `settings.ts`, `bundle.ts`, `snapshot.ts`, `models.svelte.ts`, `policy.ts`. SSP facts are baked in: 14 slots, `s`/`p` link tokens, fixed Amp/Delay/Reverb, per-type instance limits, `plist` model lists, the preset-save verb, `ctl1..3` controllers. Making an engine pretend to be an SSP would hard-wire all of that into the engine. So the work is to put a neutral seam *between* the UI and the tree.

## Step 1: a device model with capabilities (the core of this plan)

Define one TypeScript interface (mirrored by Rust DTOs) that the store and components use, and nothing else:

- **Identity**: name, kind (`pedal`, `engine`, `sim`), firmware/engine version.
- **Block catalog**: every block type the device offers: id, display name, category, max instances, `fixed` (cannot move or remove), faceplate key, and its **parameters**: id, label, kind (knob, toggle, enum, asset), min/max/step/unit, default, enum labels, `readonly`.
- **Chain**: a routing graph. Nodes are block instances plus splitter/mixer nodes; edges carry signal; the graph has one input and one output. The SSP's ordered 14 slots with `s`/`p` links is a *subset* of this (a linear list where each link is series or parallel), and its adapter converts both ways. What a device allows (linear list or arbitrary graph) comes from capabilities (below).
- **Assets**: model and IR lists, with whether the device can upload, rename, delete or select them, size limits and accepted formats.
- **Presets/scenes**: list, current, dirty flag, and which of save, save as, reorder, delete, rename, copy exist.
- **Controllers/MIDI**: which mappings exist and how they are addressed.
- **Meters/tuner**: availability and update rate.
- **Operations**: write value(s), set chain, select preset/asset, save, plus a change feed of `(id, value)` pairs.

**Capabilities** (read once at connect, drive the UI):

| Capability | SSP | Engine (RigForge) | UI behaviour |
|---|---|---|---|
| `chain.maxSlots` | 14 | none (CPU budget only) | slot grid sized from this; a graph editor scrolls |
| `chain.topology` | `linked-slots` (linear, per-link series/parallel) | `graph` (unlimited splits, merges, branch depth, nesting) | linear devices get the slot strip; graph devices get the branching editor |
| `chain.maxBranches` / `chain.maxDepth` | derived from slots | CPU-budget soft limits, or none | editor refuses or warns past the limit |
| `chain.branchControls` | none | per-branch level, pan, polarity, mute | per-branch controls appear only when present |
| `chain.fixedSlots` | amp, delay, reverb | none | lock and hide drag only for blocks marked fixed |
| `block.instanceLimit` | per type | per type, soft (CPU) | "Available n of m" only when finite |
| `params.writeGranularity` | batch of 16 per frame | any | write coalescing rate comes from here (today `WRITE_INTERVAL_MS`) |
| `assets.upload` / `assets.select` | IR upload only; model select unconfirmed | both | show or hide the control; read-only when absent |
| `presets.*` | name, save, save as, move, delete | same plus scenes | per-operation flags |
| `controllers.slots` | 3 global + 3 per preset | open-ended | mapping UI sized from this |
| `latency` / `cpu` meter | no | yes | show a meter when present |
| `audioIO` | n/a | device, rate, block size | Settings audio section appears only when present |
| `writePolicy` | hardware gate | everything allowed | replaces `policy.ts` source checks (below) |

Write policy moves into the capability set: each adapter says which operations are allowed and why a blocked one is blocked. The existing gate (`stomp_core::policy::hardware_write_allowed`, mirrored in `policy.ts`) becomes the SSP adapter's implementation and stays authoritative for the pedal; the engine adapter allows everything it implements.

### Mapping to the code

- Rust: new trait `DeviceBackend` in `stomp-core` (or a new `stomp-device` crate), *above* `Transport`. `PedalBackend<T: Transport>` holds today's `Client` + `Tree` and translates to the neutral model (this is where the SSP-specific path knowledge ends up). The Tauri `Session` holds `Box<dyn DeviceBackend>` instead of `Client` + `Tree`.
- Tauri commands become neutral: `connect` returns `DeviceSnapshot {capabilities, catalog, state}`, writes address `(block_instance, param_id)` rather than node paths.
- TypeScript: replace `Tree`-based reads in the store with the neutral model. Faceplates and block templates key on the catalog's `faceplate` id, with a generic fallback (rows generated from param metadata) for blocks that have no designed faceplate.
- The simulator and browser demo keep working through `PedalBackend` over `SimDevice`, so all existing tests stay meaningful.

### Do it without a big bang

1. Write the model and capability types, and the SSP translation, **inside the existing code** (a TS adapter over the current `Tree`, no behaviour change). All current tests must still pass; this is a pure refactor.
2. Move one area at a time from raw paths to the model: chain, then blocks and params, then assets, then presets, then controllers, then settings. Each step ships green.
3. Move the adapter into Rust and make the Tauri commands neutral once the TS side no longer touches paths.
4. Only then add the engine backend. If steps 1-3 are done properly the engine backend never mentions `root\…`.

Cost: this is the bulk of the work, perhaps 2-3 weeks. It is also valuable on its own (it removes the SSP coupling and de-risks later hardware).

## Step 2: the engine backend

`EngineBackend` implements `DeviceBackend` directly: no frames, no tree.

- **Engine access**: a slim C ABI over the RigForge headless engine (`rf_dsp`, `rf_effects`, `rf_graph`, `rf_nam`, `rf_ir`, `rf_control`), not the whole `rf_core` umbrella (licence, update, footswitch and Daisy modules are not needed). Calls: create/destroy, `load_rig_json`, `set_param`, `set_bypass`, chain edit, `process(in, out, frames)`, `get_catalog_json`, `get_state_json`, `poll_changes`. RigForge's `ParameterCatalog` and `ParameterDescriptor` already carry most of the catalog metadata, so catalog generation is mostly serialisation.
- **Capabilities**: generated from the engine, not hard-coded. With the routing rework below, the engine reports `chain.topology = graph`.
- **Threading**: audio runs on its own thread; the backend talks to it through the engine's command queue and a lock-free change feed; no Tauri thread ever blocks audio.
- **Assets**: model and IR lists come from folders the user picks; loads happen off the audio thread with a hot swap.
- **Presets**: RigForge JSON in a user folder; scenes surface as a capability.
- **Audio I/O**: first desktop via RigForge's backends (CoreAudio, WASAPI, ALSA, PipeWire), later a pure `process()` driven by Rust (`cpal`, Oboe on Android) as the single cross-platform path.

## RigForge routing rework (prerequisite for Phase 3 and for the graph editor)

Decision: RigForge supports unlimited routing: any number of splits, parallel chains of any length, nested splits, branches that rejoin anywhere. Today it has one A/B split (`splitIndex`/`mergeIndex`/`splitMix`, `pathA_`/`pathB_` in `CompiledRig`). The work, in the RigForge repo:

- **Model**: replace the single split with a directed acyclic graph in `EditableRig` (nodes: block, splitter, mixer; edges). Linear chains remain a special case, and the old split fields migrate on load (preset schema version bump with a migration and tests).
- **Compiler**: `RigCompiler` topologically sorts the graph, rejects cycles and disconnected nodes, and produces a render schedule with pre-allocated buffers (no allocation on the audio thread; `prepare()` sizes everything).
- **Latency compensation**: branches with different latency (convolution, pitch shift, oversampling, NAM) are delayed so they sum in phase; the engine reports total latency.
- **Mixing**: each mixer input gets level, pan and polarity; mono/stereo channel counts (`channelCount()`) are resolved per edge.
- **Hot swap**: editing the graph while playing swaps the compiled schedule safely (the existing `RigRuntime` spillover mechanism extends to this); parameters and bypass of unchanged blocks keep their state.
- **Scenes** keep working on top: overrides refer to block ids, and branch controls become overridable too.
- **Limits**: a CPU estimate per block (RigForge already estimates Cortex-M7 cycles for Daisy) feeds a soft warning; there is no hard branch cap.
- **Daisy firmware** targets (`daisy_fw`, `DaisyBridge`) keep the old linear/single-split subset, flagged by their own capability set; the shared graph code must not break `effects_core`, which has to stay dependency-free.
- **Tests**: graph compile tests (shapes, nesting, cycles), a null test (a split into two identical branches then mix equals the dry signal), latency alignment tests, no-allocation tests on the audio path, and the existing audio-stability suite.

## Handling different hardware limits, concretely

- Limits come from the device, never from constants in the UI. Search the UI for `14`, `"s"`/`"p"`, `fixed` and `ctl1` after step 1 and each must be gone or read from capabilities.
- A feature a device lacks is **hidden or disabled with a reason**, per capability, using the existing "unconfirmed on hardware" pattern.
- Presets are device-specific (decision). Presets, bundles and setlists (`bundle.ts`, `setlists.svelte.ts`, `library.svelte.ts`) record the **device kind**; the library groups and filters by it, and a preset is only offered for loading on a matching device. There is no conversion or fit check between device kinds. A preset also records the device's capability version, so a preset from an older engine release is migrated by that engine, not by the UI.
- Add a **conformance test suite** run against every backend: the same operations (add, move, remove, parallel where allowed, write, save, select asset) must keep the UI-visible invariants. The SSP simulator and a fake engine (no audio) both run it in CI.
- A **limits test**: a fake backend with unusual capabilities (6 slots, no parallel, no assets, no presets) should render and not crash the UI. This is the cheapest guard against SSP assumptions creeping back.

## Phases

| Phase | Work | Rough size |
|---|---|---|
| 0 | Spike: headless RigForge in Rust (WAV through a preset with NAM and IR), measure build, size, CPU | 2-3 days |
| 1 | Device model and capabilities, SSP adapter in TS, one area at a time, all tests green | 2-3 weeks |
| 2 | Move the adapter to Rust (`DeviceBackend`, `PedalBackend`), neutral Tauri commands, conformance suite | 1 week |
| 3a | RigForge routing graph (model, compiler, latency compensation, migration, tests), in the RigForge repo; can start with Phase 0 | 2-3 weeks |
| 3b | `EngineBackend` with desktop audio, generic faceplate fallback, audio settings | 2 weeks |
| 4 | Graph routing editor in the UI (branching, nesting, per-branch controls; designed in `design/` first), engine-specific blocks and faceplates, scenes | 2-3 weeks, open-ended |
| 5 | iPad and Android: cross-compile, Rust-owned audio, real-time NAM go/no-go | 2-4+ weeks, uncertain |

Phase 0 and Phase 3a can run in parallel with Phase 1 because they touch different code (3a is in the RigForge repo). The UI chain model in Phase 1 must already be graph-shaped so Phase 4 needs no further refactor.

## Decisions (made)

1. **Engine code is separate.** It stays out of this public Apache-2.0 repo, enabled by an optional Cargo feature that points at a RigForge checkout, so public builds and CI are unaffected. The neutral device model lives here.
2. **RigForge gets unlimited routing**: arbitrary parallel chains and nesting, not a single split (see the routing rework above).
3. **Presets are device-specific.** No cross-device conversion or fit check.

Still open: the licence of the engine's own dependencies (JUCE is not needed headless; NAM core, Eigen and WDL are permissive but should be confirmed) and how RigForge itself will be distributed.

## Risks and unverified items

- Phase 1 touches a lot of UI logic (about 15 modules read SSP paths). The tests are good, but the pedal-specific write behaviour (`policy`, `ValueBatch`, router read-back after chain writes) must be preserved exactly in the SSP adapter; verify on the real pedal after the refactor, not just in the simulator.
- A neutral model can drift towards the lowest common denominator or towards the SSP's shape. Writing the limits test and the fake backend *first* keeps it honest.
- The graph editor is new UI with no existing design; routing UX (branch layout, nesting, rejoin points, mobile touch) is the largest design unknown.
- Unlimited routing makes CPU and latency user-controllable into trouble: the soft limits and meters above must ship with it.
- NAM and convolution CPU cost inside a webview app, mobile NAM feasibility, and Windows/Linux audio latency are all unverified.
- RigForge's block and preset formats are still moving; pin a commit and version the C ABI.
