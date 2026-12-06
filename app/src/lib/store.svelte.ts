import * as api from "./api";
import { TunerSmoother, type TunerSample } from "./tuner";
import { GLOBAL_EQ } from "./globalEq";
import { Tree, chainSlots, footswitchCount, currentPreset, presetList as presetListOf, presetSlots, isBlockOn, isEditable, validateWrite } from "./model";
import { LOCKED_NOTICE, chainFromValue, inParallel, leftParallel, parallelLane, ROUTER, chainToValue, inserted, insertedAt, moved, parseChain, removed, seriesGroup, swapped, withLink } from "./chain";
import { PICKER, availability, blockName, effectiveBlock, freeInstance, type PickerEntry } from "./blocks";
import { addTemplate, blockKind, captureTemplate, loadTemplates, planRecall, saveTemplates, serializeTemplate, templateFileName, uniqueTemplateName, MAX_TEMPLATES, type BlockTemplate, type TemplateEntry } from "./blockTemplate";
import { applyAppearance, checkedAccent, loadAccent, loadControlStyle, loadBridge, saveBridge, loadDevMode, saveDevMode, loadChainView, saveChainView, type ChainView, type BridgeRule, loadSidebar, loadTheme, loadTunerStyle, saveAccent, saveControlStyle, saveSidebar, saveTheme, saveTunerStyle, type ControlStyle, type Theme, type TunerStyle } from "./prefs";
import { hardwareBlock } from "./policy";
import { EditHistory } from "./history";
import { captureSnapshot, diffSnapshots, pathLabel, planApply, serializeSnapshot, snapshotFileName, type ApplyPlan, type Snapshot, type SnapshotDiff } from "./snapshot";
import { MAX_ENTRIES, SONG_NOTE_MAX, addToLibrary, parseImport, loadLibrary, loadSetlists, newSetlist, saveLibrary, saveSetlists, serializeBackup, setlistStep, type Backup, type LibraryEntry, type Setlist, type SetlistState } from "./library";
import { KNOB_CONTROLLERS, liveParamPaths } from "./live";
export { hardwareWritable } from "./policy";
const POLL_MS = 1500;
/** How long a notice stays on screen. */
export const NOTICE_MS = 3000;
/** At most this many notices show at once; the oldest goes first. */
export const MAX_NOTICES = 4;
/** Live mode re-reads its four dials this often (~5 Hz). */
export const LIVE_POLL_MS = 200;
/** Minimum gap between writes to one node while dragging (~25/s). */
export const WRITE_INTERVAL_MS = 40;

interface Pending {
  /** Latest wanted value (optimistic, already shown). */
  latest: unknown;
  /** Last value the device confirmed; restored on error. */
  confirmed: unknown;
  /** The value before the first edit of this burst (what undo goes back to). */
  origin: unknown;
  inflight: boolean;
  timer?: ReturnType<typeof setTimeout>;
}

/** Device-wide settings and the global Master volume/tempo/EQ are not part of the preset being edited. */
export const affectsPreset = (path: string) =>
  !path.startsWith("root\\settings\\") && path !== "root\\app\\output\\vol" && path !== "root\\app\\output\\tempo_bpm"
  && !path.startsWith(GLOBAL_EQ + "\\");

/**
 * The tuner's power and reference pitch are performance controls, like switching presets: they work
 * while the editing lock is on. Nothing else gets this exemption.
 */
export const LOCK_EXEMPT = new Set(["root\\settings\\tuner\\on_off", "root\\settings\\tuner\\tuner\\ref"]);
const TUNER_ON = "root\\settings\\tuner\\on_off";

export type DiscardVerb = "switch" | "disconnect" | "reorder" | "create" | "quit";
export interface DiscardPrompt {
  preset: string;
  verb: DiscardVerb;
  /** The preset being switched to, for the "switch" message. */
  target?: string;
  /** Asked from Live mode: a plain "edits will be lost" warning with Discard / Cancel (never Save). */
  live?: boolean;
  /** Whether the Save option is offered (see `canSave`). */
  canSave: boolean;
}

class AppStore {
  status = $state<"idle" | "connecting" | "connected">("idle");
  error = $state("");
  source = $state<api.Source | null>(null);
  name = $state("");
  version = $state("");
  tree = $state.raw<Tree | null>(null);
  /** Bumped whenever values change so derived views re-read the (mutable) tree. */
  rev = $state(0);
  selected = $state<string | null>(null);
  /** The padlock: unlocked (true) at the start of every connection, never persisted; lock it for live use. */
  editing = $state(false);
  /** Sliders or dials; remembered across sessions. */
  controlStyle = $state<ControlStyle>(loadControlStyle());
  /** Appearance: remembered on this computer, applied to the page straight away. */
  theme = $state<Theme>(loadTheme());
  accent = $state<string>(loadAccent());
  /** Development features (e.g. editing MIDI assignments); off by default and remembered. */
  devMode = $state<boolean>(loadDevMode());
  setDevMode(on: boolean) { this.devMode = on; saveDevMode(on); }
  /** How the chain is shown: tile grid (default) or scrolling faceplates; remembered. */
  chainView = $state<ChainView>(loadChainView());
  setChainView(v: ChainView) { this.chainView = v; saveChainView(v); }
  get facesView(): boolean { return this.chainView === "faces"; }

  /**
   * MIDI bridge (desktop app): CCs arriving on a computer MIDI port move parameters live. Changes are applied to the tree
   * but never mark the preset as edited and are never saved: choosing a preset brings back what is stored.
   */
  bridgePort = $state(loadBridge().port);
  bridgeRules = $state<BridgeRule[]>(loadBridge().rules);
  bridgeOn = $state(false);
  bridgeError = $state("");
  bridgeSeen = $state<api.MidiSeen | null>(null);
  /** The rule being learned: the next CC seen on the port fills in its channel and CC. */
  bridgeLearn = $state<number | null>(null);
  #bridgeOff: (() => void) | null = null;
  #saveBridge() { saveBridge({ port: this.bridgePort, rules: this.bridgeRules.map((r) => ({ ...r })) }); }
  #bridgeDto() { return this.bridgeRules.filter((r) => r.target).map((r) => ({ ...r })); }
  async setBridgeRules(rules: BridgeRule[]) {
    this.bridgeRules = rules;
    this.#saveBridge();
    if (!this.bridgeOn) return;
    try { await api.bridgeSetRules(this.#bridgeDto()); this.bridgeError = ""; } catch (e) { this.bridgeError = e instanceof Error ? e.message : String(e); }
  }
  setBridgePort(port: string) { this.bridgePort = port; this.#saveBridge(); }
  async startBridge() {
    if (!this.tree || this.bridgeOn) return;
    this.bridgeError = "";
    try {
      this.#bridgeOff = await api.bridgeStart(this.bridgePort, this.#bridgeDto(), {
        change: (c) => this.#applyChanges(c), // not `dirty`: a live change is not an edit of the preset
        seen: (s) => {
          this.bridgeSeen = s;
          if (this.bridgeLearn !== null && this.bridgeRules[this.bridgeLearn]) {
            const rules = this.bridgeRules.map((r, i) => (i === this.bridgeLearn ? { ...r, channel: s.channel, cc: s.cc } : r));
            this.bridgeLearn = null;
            void this.setBridgeRules(rules);
          }
        },
        error: (m) => (this.bridgeError = m),
      });
      this.bridgeOn = true;
    } catch (e) {
      this.bridgeError = e instanceof Error ? e.message : String(e);
    }
  }
  async stopBridge() {
    this.#bridgeOff?.(); this.#bridgeOff = null;
    this.bridgeOn = false; this.bridgeLearn = null;
    try { await api.bridgeStop(); } catch (e) { this.bridgeError = e instanceof Error ? e.message : String(e); }
  }
  /**
   * Whether to show features that are not confirmed on a real pedal yet (model select, Settings actions, the MIDI test,
   * knob assignment). They work in the simulator and the demo, so they show there; on a pedal they stay hidden until
   * "Development features" is on, and `hardwareBlock` still refuses what the pedal has not been shown to take.
   */
  get unconfirmedUi(): boolean { return this.devMode || this.source === "sim"; }
  /** Sidebar visibility on wide/medium screens; remembered per device. */
  sidebarOpen = $state(true);
  /** Sidebar drawer on narrow screens; never remembered. */
  drawerOpen = $state(false);
  /**
   * Hints (not errors), e.g. "turn on editing", "Undid: ...". They stack, newest last, and each hides itself after
   * `NOTICE_MS`; saying the same thing again restarts that one's clock instead of adding a copy. Errors (`writeError`)
   * stay until dismissed.
   */
  notices = $state<{ id: number; text: string }[]>([]);
  #noticeId = 0;
  #noticeTimers = new Map<number, ReturnType<typeof setTimeout>>();
  /** The newest notice's text ("" when none). Assigning adds a notice; assigning "" clears them all. */
  get notice() { return this.notices[this.notices.length - 1]?.text ?? ""; }
  set notice(v: string) {
    if (!v) { this.dismissNotice(); return; }
    const same = this.notices.find((n) => n.text === v);
    const id = same?.id ?? ++this.#noticeId;
    clearTimeout(this.#noticeTimers.get(id));
    const rest = this.notices.filter((n) => n.id !== id);
    this.notices = [...rest, { id, text: v }].slice(-MAX_NOTICES);
    this.#noticeTimers.set(id, setTimeout(() => this.dismissNotice(id), NOTICE_MS));
  }

  /** True while a preset switch or chain write is in flight; only one runs at a time. */
  busy = $state(false);
  /** Last failed write, shown dismissibly. */
  writeError = $state("");
  /**
   * Unsaved edits on the current preset. The pedal has no dirty flag, so this is tracked here:
   * set by any successful parameter, chain or model write; cleared by a preset load, a save or (dis)connecting.
   */
  dirty = $state(false);
  /** The "Save changes?" question while one is open. */
  prompt = $state<DiscardPrompt | null>(null);
  /** The name box for creating a preset in an empty slot while one is open. */
  /** `copyOf` set: Save as (a copy of that preset, with any unsaved edits if it is the active one); otherwise a blank new preset. */
  nameDialog = $state<{ slot: number; value: string; copyOf?: string } | null>(null);
  /** The "Delete this preset?" question while one is open. */
  deleteDialog = $state<{ slot: number; name: string } | null>(null);
  /** Main view or the full-screen Settings sheet, and which of its sections is open. */
  view = $state<"main" | "settings" | "tuner" | "live">("main");
  /** The padlock as the user had it when Live mode was entered (restored on leaving). */
  #editingBeforeLive = false;
  tunerStyle = $state<TunerStyle>(loadTunerStyle());
  settingsSection = $state(0);

  // ---- Undo, redo and A/B compare ----
  readonly history = new EditHistory();
  /** Mirrors of the history for the UI (it is plain bookkeeping, not reactive). */
  canUndo = $state(false);
  canRedo = $state(false);
  undoLabel = $state("");
  redoLabel = $state("");
  /** A/B compare: null = not comparing; otherwise which side is showing on the pedal. */
  compare = $state<"saved" | "edited" | null>(null);
  /** The preset as last loaded or saved (what A/B calls "saved"); captured on the way in, never written. */
  #baseline: Snapshot | null = null;
  #edited: Snapshot | null = null;
  /** True while undo, redo or A/B is writing, so those writes are not recorded as new edits. */
  #replaying = false;
  #idleWaiters: (() => void)[] = [];

  #syncHistory() {
    this.canUndo = this.history.canUndo;
    this.canRedo = this.history.canRedo;
    this.undoLabel = this.history.undoLabel;
    this.redoLabel = this.history.redoLabel;
  }
  #resetHistory() {
    this.history.reset();
    this.compare = null;
    this.#edited = null;
    this.#syncHistory();
    this.#captureBaseline();
  }
  #captureBaseline() {
    this.#baseline = this.tree ? captureSnapshot(this.tree, { name: currentPreset(this.tree), firmware: this.version }) : null;
  }
  /** A real edit was made (not a replay): it ends any A/B comparison. */
  #recorded() {
    this.compare = null;
    this.#edited = null;
    this.#syncHistory();
  }
  /** Something other than a recorded edit changed the preset: undo can no longer reach the saved state. */
  #unrecorded() {
    this.history.markUnrecorded();
    this.compare = null;
    this.#edited = null;
    this.#syncHistory();
  }
  #notifyIdle() {
    if (this.#pending.size) return;
    const w = this.#idleWaiters.splice(0);
    for (const f of w) f();
  }
  /** Resolves once every queued parameter write has been confirmed or has failed. */
  #idle(): Promise<void> {
    if (!this.#pending.size) return Promise.resolve();
    return new Promise((r) => this.#idleWaiters.push(r));
  }

  /** Docked editor height in px once dragged (null = fill the space). Session-only. */
  editorHeight = $state<number | null>(null);
  
  #lock: Promise<void> = Promise.resolve();
  #pending = new Map<string, Pending>();
  /** When each node was last written, kept after confirmation so throttling spans drags. */
  #lastSent = new Map<string, number>();
  #timer: ReturnType<typeof setInterval> | undefined;
  #busy = false;
  /** When the last preset/chain/model operation finished; a poll that started earlier may be stale. */
  #lastExclusiveEnd = 0;

  /** Which kind of connection is being made, for the progress indicator. */
  connectingSource = $state<api.Source | null>(null);

  async connect(source: api.Source, address?: string) {
    this.status = "connecting";
    this.connectingSource = source;
    this.error = "";
    try {
      const snap = await api.connect(source, address);
      const tree = new Tree(snap.nodes);
      this.source = snap.source;
      this.name = snap.name;
      this.version = snap.version;
      this.tree = tree;
      this.sidebarOpen = loadSidebar(snap.name);
      this.drawerOpen = false;
      this.selected = null; // nothing selected: the chain fills the screen until a block is clicked
      this.dirty = false;
      this.#resetHistory();
      this.setlists = loadSetlists(snap.name);
      this.editing = true;
      this.status = "connected";
      this.#startPolling();
    } catch (e) {
      this.status = "idle";
      this.error = e instanceof Error ? e.message : String(e);
    } finally {
      this.connectingSource = null;
    }
  }

  async disconnect() {
    this.#stopPolling();
    this.#clearPending();
    this.editing = false;
    this.writeError = "";
    this.notice = "";
    this.busy = false;
    this.dirty = false;
    this.history.reset();
    this.compare = null;
    this.#baseline = null;
    this.#edited = null;
    this.#syncHistory();
    this.backup = null;
    this.midiLog = [];
    this.nameDialog = null;
    this.deleteDialog = null;
    this.#stopTunerPoll();
    this.#stopLive();
    if (this.bridgeOn) await this.stopBridge();
    this.view = "main";
    this.settingsSection = 0;
    this.editorHeight = null;
    this.#answer("cancel");
    await api.disconnect().catch(() => {});
    this.status = "idle";
    this.tree = null;
    this.selected = null;
  }

  /** Saving writes the current preset slot; allowed on every connection (the pedal is read back after). */
  /** Footswitches on the connected unit (3 on the PRO: banks of A, B, C; 1 on the Core: no banks). */
  get footswitches(): 1 | 3 {
    void this.rev;
    return footswitchCount(this.tree);
  }

  get canSave() {
    return this.source !== null;
  }

  /**
   * Call before anything that would throw away unsaved edits. Resolves true when it is fine to go on
   * (nothing to lose, or the user saved / chose to discard), false when they cancelled or saving failed.
   */
  async confirmDiscard(verb: DiscardVerb, target?: string): Promise<boolean> {
    if (!this.dirty || !this.tree) return true;
    if (this.prompt) return false;
    this.prompt = { preset: currentPreset(this.tree), verb, target, canSave: this.canSave && this.view !== "live", live: this.view === "live" };
    const choice = await new Promise<"save" | "discard" | "cancel">((r) => (this.#resolvePrompt = r));
    this.prompt = null;
    if (choice === "cancel") return false;
    if (choice === "save") return this.savePreset();
    return true;
  }
  #resolvePrompt: ((c: "save" | "discard" | "cancel") => void) | null = null;
  #answer(c: "save" | "discard" | "cancel") {
    const r = this.#resolvePrompt;
    this.#resolvePrompt = null;
    r?.(c);
  }
  answerPrompt(c: "save" | "discard" | "cancel") {
    if (c === "save" && !this.prompt?.canSave) return;
    this.#answer(c);
  }

  /** Smooths the tuner readout; the view draws from it every animation frame. */
  readonly tuner = new TunerSmoother();
  #stopTuner: (() => void) | undefined;
  /** Counts tuner opens so a slow start that was superseded cleans up after itself. */
  #tunerOpen = 0;
  /** The tuner is reachable from Live mode too; closing it returns there. */
  #tunerFrom: "main" | "live" = "main";

  /** Opens with the tuner off, like the original app; its power button is explicit. */
  openTuner() {
    this.#tunerFrom = this.view === "live" ? "live" : "main";
    this.view = "tuner";
    this.tuner.reset();
    const open = ++this.#tunerOpen;
    this.#stopTunerPoll(); // never leave an earlier subscription running
    void api.startTuner((s) => this.tunerSample(s), (m) => { this.notice = `Tuner stopped: ${m}`; }).then((stop) => {
      // Stale when the tuner was closed, or closed and reopened, while this was starting.
      if (this.view === "tuner" && this.#tunerOpen === open) this.#stopTuner = stop;
      else stop();
    }, (e) => { if (this.#tunerOpen === open) this.notice = `Tuner stopped: ${e instanceof Error ? e.message : e}`; });
  }
  /** Feed one reading (from the Rust poll; tests call it directly). */
  tunerSample(s: TunerSample, now = performance.now()) {
    this.tuner.push(s, now);
  }
  #stopTunerPoll() {
    this.#stopTuner?.();
    this.#stopTuner = undefined;
  }
  setTunerStyle(v: TunerStyle) { this.tunerStyle = v; saveTunerStyle(v); }
  /** Live mode: performance screen. Editing is locked while it is open and restored on leaving. */
  enterLive() {
    if (this.view === "live" || this.status !== "connected") return;
    this.#editingBeforeLive = this.editing;
    this.setEditing(false);
    this.view = "live";
    this.#startLive();
  }
  exitLive() {
    if (this.view !== "live") return;
    this.#stopLive();
    this.view = "main";
    this.setEditing(this.#editingBeforeLive);
  }
  /** While Live is open: re-read just the four knob parameters ~5 times a second so the dials follow the pedal's knobs. */
  #liveTimer: ReturnType<typeof setInterval> | undefined;
  #startLive() {
    this.#stopLive();
    const tick = async () => {
      const tree = this.tree;
      if (!tree || this.view !== "live" || this.#busy || this.busy) return;
      this.#busy = true;
      try {
        const changes = await api.refreshPaths(liveParamPaths(tree));
        if (this.tree === tree && this.view === "live" && tree.apply(changes)) this.rev++;
      } catch { /* a missed tick is fine; the main poll reports a dead link */ } finally { this.#busy = false; }
    };
    this.#liveTimer = setInterval(() => void tick(), LIVE_POLL_MS);
  }
  #stopLive() {
    if (this.#liveTimer) clearInterval(this.#liveTimer);
    this.#liveTimer = undefined;
  }
  openSettings() { this.view = "settings"; }
  closeSettings() { this.view = "main"; }
  /** Closing writes OFF if the tuner is on, so the pedal is never left in tuner mode. */
  closeTuner() {
    this.#stopTunerPoll();
    this.view = this.#tunerFrom;
    this.#tunerFrom = "main";
    if (this.tree?.get(TUNER_ON)?.value === "ON") this.setValue(TUNER_ON, "OFF");
  }

  /**
   * Device actions (Clear Chain, Load Default Chain, Factory reset). Not enabled yet in the simulator
   * or on hardware: the real action protocol is unconfirmed, so nothing is written.
   */
  runAction(_path: string): boolean {
    if (!this.requireEditing("run device actions")) return false;
    const why = hardwareBlock(this.source, "action");
    this.notice = why ?? "Not enabled yet.";
    return false;
  }

  /** Disconnect from the title bar; asks first if there are unsaved edits. */
  async requestDisconnect() {
    if (await this.confirmDiscard("disconnect")) await this.disconnect();
  }

  select(path: string) {
    this.selected = path;
  }

  /** Close the editor pane: nothing stays selected and the chain takes the whole screen again. */
  closeEditor() {
    this.selected = null;
  }

  setTheme(v: Theme) {
    this.theme = v;
    saveTheme(v);
    applyAppearance(this.theme, this.accent);
  }

  /** The design's swatches apply as they are; any other colour white text cannot be read on is darkened (or replaced by the default). */
  setAccent(hex: string) {
    this.accent = checkedAccent(hex);
    saveAccent(this.accent);
    applyAppearance(this.theme, this.accent);
  }

  setControlStyle(v: ControlStyle) {
    this.controlStyle = v;
    saveControlStyle(v);
  }

  toggleSidebar(narrow: boolean) {
    if (narrow) { this.drawerOpen = !this.drawerOpen; return; }
    this.sidebarOpen = !this.sidebarOpen;
    saveSidebar(this.name, this.sidebarOpen);
  }

  setEditing(on: boolean) {
    // Turning editing off leaves queued writes to finish; their final values are still sent.
    this.editing = on && this.status === "connected";
    if (this.status !== "connected") return;
    // The backend keeps its own lock; writes wait for it to be in step with the UI.
    this.#lock = api.setEditing(this.editing).catch((e) => {
      this.editing = false;
      this.writeError = e instanceof Error ? e.message : String(e);
    });
  }

  /** Hide one notice, or all of them without an id. */
  dismissNotice(id?: number) {
    for (const [k, t] of this.#noticeTimers) if (id === undefined || k === id) { clearTimeout(t); this.#noticeTimers.delete(k); }
    this.notices = id === undefined ? [] : this.notices.filter((n) => n.id !== id);
  }

  /** Tell the user why something is locked; returns true if editing is on. */
  requireEditing(what: string): boolean {
    if (this.editing) return true;
    this.notice = `Turn on “Enable editing” to ${what}.`;
    return false;
  }

  /** Run one preset/chain operation at a time; extra requests while busy are ignored. */
  async #exclusive(fn: () => Promise<void>): Promise<boolean> {
    if (this.busy) return false;
    this.busy = true;
    try {
      await this.#lock;
      await fn();
    } finally {
      this.busy = false;
      this.#lastExclusiveEnd = Date.now();
    }
    return true;
  }

  /** Apply device-reported changes to the tree. */
  #applyChanges(changes: { path: string; value: unknown }[]) {
    if (this.tree?.apply(changes)) this.rev++;
  }

  async selectPreset(name: string) {
    const tree = this.tree;
    if (!tree || tree.get("root\\app\\preset")?.value === name) return;
    if (!(await this.confirmDiscard("switch", name))) return;
    await this.#exclusive(async () => {
      const previous = tree.get("root\\app\\preset")?.value;
      this.#showValue(tree, "root\\app\\preset", name);
      try {
        this.#clearPending();
        this.#applyChanges(await api.selectPreset(name));
        this.dirty = false;
        this.#resetHistory();
      } catch (e) {
        this.#showValue(tree, "root\\app\\preset", previous);
        this.writeError = e instanceof Error ? e.message : String(e);
      }
    });
  }

  /** Choose a model/IR by name. Simulator only until the write is confirmed on hardware. */
  async selectModel(path: string, name: string) {
    if (!this.requireEditing("change models")) return;
    const blocked = hardwareBlock(this.source, "model", path);
    if (blocked) { this.notice = blocked; return; }
    const tree = this.tree;
    const previous = tree?.get(path)?.value;
    if (!tree || previous === name) return;
    await this.#exclusive(async () => {
      this.#showValue(tree, path, name);
      try {
        this.#applyChanges(await api.selectModel(path, name));
        this.dirty = true;
        if (!this.#replaying) { this.history.record(path, previous, name, pathLabel(tree, path)); this.#recorded(); }
      } catch (e) {
        this.#showValue(tree, path, previous);
        this.writeError = e instanceof Error ? e.message : String(e);
      }
    });
  }

  /** Step to the previous/next stored preset (title-bar arrows). */
  async stepPreset(dir: -1 | 1) {
    const tree = this.tree;
    if (!tree) return;
    const names = (Array.isArray(tree.get("root\\presets")?.value) ? (tree.get("root\\presets")!.value as string[]) : []).filter(Boolean);
    const i = names.indexOf(String(tree.get("root\\app\\preset")?.value));
    const next = names[i + dir];
    if (next) await this.selectPreset(next);
  }

  /** Apply a new chain optimistically; roll back if the device refuses it. */
  async #writeChain(build: (c: NonNullable<ReturnType<typeof parseChain>>, tree: Tree) => ReturnType<typeof parseChain>, then?: () => void) {
    const tree = this.tree;
    if (!tree) return false;
    const blocked = hardwareBlock(this.source, "chain");
    if (blocked) { this.notice = blocked; return false; }
    const current = parseChain(tree);
    if (!current) return false;
    let next;
    try {
      next = build(current, tree);
    } catch (e) {
      this.writeError = e instanceof Error ? e.message : String(e);
      return false;
    }
    if (!next) return false;
    const value = chainToValue(next);
    const before = tree.get(ROUTER)!.value;
    return this.#exclusive(async () => {
      this.#showValue(tree, ROUTER, value);
      try {
        const changes = await api.setChain(value);
        this.#applyChanges(changes);
        // The echo is not proof: the firmware enforces fixed slots and reverts such writes.
        // The backend reads the router back, so what it reports is what the pedal holds.
        const held = changes.find((c) => c.path === ROUTER)?.value;
        if (held !== undefined && JSON.stringify(held) !== JSON.stringify(value)) {
          this.notice = "Pedal kept this slot fixed.";
          if (JSON.stringify(held) !== JSON.stringify(before)) { this.dirty = true; this.#recordChain(before, held); }
          return;
        }
        this.dirty = true;
        this.#recordChain(before, value);
        then?.();
      } catch (e) {
        this.#showValue(tree, ROUTER, before);
        this.writeError = e instanceof Error ? e.message : String(e);
      }
    });
  }

  #recordChain(before: unknown, after: unknown) {
    if (this.#replaying) return;
    this.history.recordMany([{ path: ROUTER, before, after }], "Signal chain");
    this.#recorded();
  }

  moveBlock(from: number, to: number) {
    if (!this.requireEditing("rearrange effects")) return Promise.resolve(false);
    return this.#writeChain((c) => (from === to ? null : moved(c, from, to)), () => {
      const p = this.#chainPath(to);
      if (p && this.selected !== null) this.selected = p;
    });
  }

  removeBlock(slot: number) {
    if (!this.requireEditing("remove effects")) return Promise.resolve(false);
    const gone = this.tree && parseChain(this.tree)?.slots[slot];
    return this.#writeChain((c) => removed(c, slot), () => {
      if (gone && this.selected === gone) this.selected = null; // its editor goes with it
    });
  }

  /** Run the block in `slot` in parallel with the next block, or put that link back to Series. */
  setLink(slot: number, parallel: boolean) {
    if (!this.requireEditing("change the routing")) return Promise.resolve(false);
    return this.#writeChain((c) => withLink(c, slot, parallel));
  }

  /** Drop a block onto another: they trade places (the routing stays as it is). */
  swapBlocks(a: number, b: number) {
    if (!this.requireEditing("rearrange effects")) return Promise.resolve(false);
    return this.#writeChain((c) => swapped(c, a, b));
  }

  /** Open a new lane after the group that ends at `last` and put the block from `from` in it (parallel). */
  parallelLane(from: number, last: number) {
    if (!this.requireEditing("change the routing")) return Promise.resolve(false);
    return this.#writeChain((c, t) => parallelLane(c, from, last, t));
  }

  /** Every link inside a parallel group back to Series. */
  splitGroup(group: number[]) {
    if (!this.requireEditing("change the routing")) return Promise.resolve(false);
    return this.#writeChain((c) => seriesGroup(c, group));
  }

  /** Drop a block on a wire: take it out of its slot and insert it there (blocks shift, locked ones stay). */
  moveToWire(from: number, wire: number) {
    if (!this.requireEditing("rearrange effects")) return Promise.resolve(false);
    const tree = this.tree, chain = tree && parseChain(tree);
    const path = chain?.slots[from];
    if (!tree || !chain || !path) return Promise.resolve(false);
    if (chain.fixed[from]) { this.notice = LOCKED_NOTICE; return Promise.resolve(false); }
    if (wire === from || wire === from + 1) {
      // Already in that place: a block of a parallel group dropped beside its own group leaves the group (it stays here, in series).
      return inParallel(chain, from) ? this.#writeChain((c) => leftParallel(c, from)) : Promise.resolve(false);
    }
    try { insertedAt(removed(chain, from), wire, path, tree); } catch (e) {
      this.notice = e instanceof Error ? e.message : String(e);
      return Promise.resolve(false);
    }
    return this.#writeChain((c, t) => insertedAt(removed(c, from), wire, path, t), () => { if (this.selected !== null) this.selected = path; });
  }

  /**
   * Insert a picker entry into an empty slot (or, with `wire`, on that wire: later blocks shift along),
   * then apply its settings (mode, folder on/off).
   */
  async addBlock(slot: number, entry: PickerEntry, wire?: number, replace = false) {
    if (!this.requireEditing(replace ? "replace effects" : "add effects")) return false;
    const tree = this.tree;
    const chain = tree && parseChain(tree);
    if (!tree || !chain) return false;
    if (replace && chain.fixed[slot]) { this.notice = LOCKED_NOTICE; return false; }
    // Replacing swaps in one write: the old block's instance counts as free for the new one.
    const placed = replace ? chain.slots.map((p, i) => (i === slot ? "" : p)) : chain.slots;
    const av = availability(tree, placed, entry);
    if (!av.enabled) return false;
    if (wire !== undefined) {
      // Refuse politely (a notice, not a write error) when the wire cannot take a block.
      const candidate = freeInstance(tree, entry, placed);
      try { if (candidate) insertedAt(chain, wire, candidate, tree); } catch (e) {
        this.notice = e instanceof Error ? e.message : String(e);
        return false;
      }
    }
    let path: string | null = null;
    const ok = await this.#writeChain((c, t) => {
      const base = replace ? removed(c, slot) : c;
      path = freeInstance(t, entry, base.slots);
      if (!path) throw new Error(`${entry.label} is already in the chain`);
      return wire === undefined ? inserted(base, slot, path, t) : insertedAt(base, wire, path, t);
    });
    if (ok && path) {
      this.selected = path;
      if (entry.simOnly && this.source !== "sim") {
        this.notice = `${entry.label} was placed; switching its folder on/off is only done in the simulator for now.`;
        return ok;
      }
      for (const [rel, v] of entry.sets ?? []) this.setValue(`${path}\\${rel}`, v);
    }
    return ok;
  }

  #chainPath(slot: number): string | null {
    const c = this.tree && parseChain(this.tree);
    return c?.slots[slot] || null;
  }

  #taps: number[] = [];
  /**
   * Tap tempo: the average of the last few tap intervals becomes the global tempo (a tap after >2 s starts over).
   * The pedal has no tap action in its tree, so this just writes `tempo_bpm` like any slider (editing lock applies).
   */
  /**
   * Turn a chain block on or off, the same write as the editor's power switch (so the same editing
   * gate and hardware rules). Fixed slots can be toggled: only their position is fixed.
   */
  toggleBlock(path: string) {
    const tree = this.tree;
    if (!tree) return;
    const target = effectiveBlock(tree, path);
    const on = isBlockOn(tree, target);
    if (on === null || !this.requireEditing("turn effects on or off")) return;
    this.setValue(`${target}\\on_off`, on ? "OFF" : "ON");
  }

  tapTempo(now = Date.now()) {
    if (!this.requireEditing("tap the tempo")) return;
    if (this.#taps.length && now - this.#taps[this.#taps.length - 1] > 2000) this.#taps = [];
    this.#taps.push(now);
    this.#taps = this.#taps.slice(-5);
    if (this.#taps.length < 2) return;
    const span = this.#taps[this.#taps.length - 1] - this.#taps[0];
    const bpm = 60000 / (span / (this.#taps.length - 1));
    const node = this.tree?.get("root\\app\\output\\tempo_bpm");
    if (!node) return;
    const lo = Number(node.meta.min ?? 30), hi = Number(node.meta.max ?? 240);
    this.setValue(node.path, Math.round(Math.min(hi, Math.max(lo, bpm)) * 10) / 10);
  }

  async savePreset(): Promise<boolean> {
    if (!this.requireEditing("save presets")) return false;
    if (!this.canSave) {
      this.notice = hardwareBlock(this.source, "presetSave") ?? "Nothing to save.";
      return false;
    }
    if (this.compare === "saved" && this.#edited && this.tree) {
      // Saving while A is showing would store the old sound: bring the edits back first.
      const plan = this.#allowedPlan(planApply(this.tree, this.#edited));
      if (!(await this.#replay(this.#planChanges(plan)))) { this.notice = "Could not bring your edits back to save them."; return false; }
      this.compare = "edited";
    }
    let ok = false;
    await this.#exclusive(async () => {
      try {
        await api.savePreset();
        this.dirty = false;
        this.history.markClean();
        this.compare = null;
        this.#edited = null;
        this.#captureBaseline();
        this.#syncHistory();
        ok = true;
        this.notice = this.source === "sim" ? "Preset saved (simulator)." : "Preset saved on the pedal.";
      } catch (e) {
        this.writeError = e instanceof Error ? e.message : String(e);
      }
    });
    return ok;
  }

  /** A free name based on `base` ("X copy", "X copy 2", ...), at most 32 characters. */
  uniquePresetName(base: string): string {
    const taken = new Set((this.tree ? presetListOf(this.tree) : []).map((p) => p.name.toLowerCase()));
    for (let n = 1; ; n++) {
      const sfx = n === 1 ? " copy" : ` copy ${n}`;
      const name = base.slice(0, 32 - sfx.length).trimEnd() + sfx;
      if (!taken.has(name.toLowerCase())) return name;
    }
  }

  /** Open the name box for an empty slot: the name comes first, and the new preset starts blank (not as a copy of the current sound). */
  beginStore(slot: number) {
    if (!this.tree || !this.requireEditing("create presets")) return;
    const list = presetSlots(this.tree).map((p) => p.name);
    if (list[slot] !== "") return; // not an empty slot
    const blocked = hardwareBlock(this.source, "presetNew")
      ?? hardwareBlock(this.source, slot === list.indexOf("") ? "presetStore" : "presetStoreAt");
    if (blocked) { this.notice = blocked; return; }
    this.nameDialog = { slot, value: "" };
  }
  /** Save as: open the name box to store a copy of the preset `name` in the first empty slot. */
  beginSaveAs(name: string) {
    if (!this.tree || !this.requireEditing("save presets")) return;
    const list = presetSlots(this.tree).map((p) => p.name);
    if (!list.includes(name)) return;
    const slot = list.indexOf("");
    if (slot < 0) { this.notice = "Every preset slot is in use."; return; }
    const blocked = hardwareBlock(this.source, "presetStore");
    if (blocked) { this.notice = blocked; return; }
    this.nameDialog = { slot, value: this.uniquePresetName(name), copyOf: name };
  }
  cancelStore() { this.nameDialog = null; }

  /** Create a blank preset called `name` in the chosen empty slot and make it the active preset. The current sound's unsaved edits are not carried over, so they are asked about first. */
  async confirmStore(name: string): Promise<boolean> {
    const d = this.nameDialog;
    const tree = this.tree;
    if (!d || !tree) return false;
    const clean = name.trim();
    const taken = presetListOf(tree).some((p) => p.name.toLowerCase() === clean.toLowerCase());
    if (!clean || clean.length > 32) { this.writeError = "A preset name must be 1 to 32 characters."; return false; }
    if (taken) { this.writeError = `A preset called “${clean}” already exists.`; return false; }
    if (d.copyOf) {
      // Save as: the copy is the sound of that preset, so load it first (asking about edits to another one).
      if (currentPreset(tree) !== d.copyOf) {
        this.nameDialog = null;
        await this.selectPreset(d.copyOf);
        if (currentPreset(this.tree ?? tree) !== d.copyOf) return false;
      } else this.nameDialog = null;
    } else {
      if (!(await this.confirmDiscard("create"))) return false;
      this.nameDialog = null;
    }
    let ok = false;
    await this.#exclusive(async () => {
      try {
        this.#applyChanges(await api.storePreset(clean, d.slot, !d.copyOf));
        this.dirty = false;
        this.#resetHistory();
        ok = true;
        this.notice = d.copyOf ? `Saved “${d.copyOf}” as “${clean}”.` : `Created “${clean}”.`;
      } catch (e) {
        this.writeError = e instanceof Error ? e.message : String(e);
      }
    });
    return ok;
  }

  /** Ask before deleting the preset in `slot`. The last preset is never deleted. */
  beginDelete(slot: number) {
    if (!this.tree || !this.requireEditing("delete presets")) return;
    const blocked = hardwareBlock(this.source, "presetDelete");
    if (blocked) { this.notice = blocked; return; }
    const names = presetSlots(this.tree).map((p) => p.name);
    if (!names[slot]) return;
    if (names.filter(Boolean).length < 2) { this.notice = "The last preset cannot be deleted."; return; }
    this.deleteDialog = { slot, name: names[slot] };
  }
  cancelDelete() { this.deleteDialog = null; }

  /** Delete it. If it was the active preset, the next one (else the previous one) is selected instead. */
  /** Send a library IR to an empty IR slot (confirmed on a pedal over USB 2026-12-06; see docs/tone3000.md). Resolves to an error message, or null when it worked. */
  async uploadIr(slot: number, name: string, id: string): Promise<string | null> {
    if (!this.tree) return "Not connected.";
    const block = hardwareBlock(this.source, "irUpload");
    if (block) return block;
    let err: string | null = null;
    const ran = await this.#exclusive(async () => {
      try {
        this.#applyChanges(await api.uploadIr(slot, name, id));
        this.notice = `Sent “${name}” to the pedal.`;
      } catch (e) {
        err = e instanceof Error ? e.message : String(e);
      }
    });
    return ran ? err : "The pedal is busy; try again in a moment.";
  }

  async confirmDelete(): Promise<boolean> {
    const d = this.deleteDialog;
    const tree = this.tree;
    this.deleteDialog = null;
    if (!d || !tree) return false;
    const wasActive = currentPreset(tree) === d.name;
    const names = presetSlots(tree).map((p) => p.name);
    const neighbour = wasActive
      ? (names.slice(d.slot + 1).find(Boolean) ?? [...names.slice(0, d.slot)].reverse().find(Boolean))
      : undefined;
    let ok = false;
    await this.#exclusive(async () => {
      try {
        this.#applyChanges(await api.deletePreset(d.slot));
        ok = true;
        this.notice = `Deleted “${d.name}”.`;
      } catch (e) {
        this.writeError = e instanceof Error ? e.message : String(e);
      }
    });
    if (ok && neighbour) {
      this.dirty = false; // the edits belonged to the preset that was just deleted
      this.#resetHistory();
      await this.selectPreset(neighbour);
    }
    return ok;
  }

  /** Point Live knob `n` (1-4) at a parameter ("" resets it to the default mapping). Simulator only: the storage is a guess. */
  async assignKnob(n: number, target: string) {
    if (!this.requireEditing("assign knobs")) return;
    const ctl = KNOB_CONTROLLERS[n - 1];
    const blocked = hardwareBlock(this.source, "knobAssign", ctl);
    if (blocked) { this.notice = blocked; return; }
    if (!ctl || !this.tree) return;
    await this.#exclusive(async () => {
      try {
        this.#applyChanges(await api.assignKnob(ctl, target));
        this.dirty = true;
        this.#unrecorded();
      } catch (e) {
        this.writeError = e instanceof Error ? e.message : String(e);
      }
    });
  }

  /** Point a controller's link at a parameter so MIDI CC `link.cc` drives it ("" target clears the link). Simulator only: no write to the pedal's controllers has been tried. */
  async assignController(ctl: string, link: api.ControllerLink) {
    if (!this.requireEditing("assign controllers")) return;
    const blocked = hardwareBlock(this.source, "controllerAssign", ctl);
    if (blocked) { this.notice = blocked; return; }
    if (!this.tree) return;
    await this.#exclusive(async () => {
      try {
        this.#applyChanges(await api.assignController(ctl, link));
        this.dirty = true;
        this.#unrecorded();
      } catch (e) {
        this.writeError = e instanceof Error ? e.message : String(e);
      }
    });
  }

  /** Swap two presets' slots (two moves); an Empty slot may be one of them. */
  async swapPreset(a: number, b: number) {
    if (!this.requireEditing("reorder presets")) return;
    if (!this.tree || a === b) return;
    const blocked = hardwareBlock(this.source, "presetMove");
    if (blocked) { this.notice = blocked; return; }
    if (!(await this.confirmDiscard("reorder"))) return;
    await this.#exclusive(async () => {
      try {
        this.#applyChanges(await api.swapPresets(a, b));
        this.dirty = false;
      } catch (e) {
        this.writeError = e instanceof Error ? e.message : String(e);
      }
    });
  }

  /** What the MIDI test screen sent and what the pedal did, newest first. Not remembered. */
  midiLog = $state<{ sent: string; note: string }[]>([]);

  /** Send a MIDI test message (channel 1-16). Simulator only; changes are applied like any other. */
  async sendMidi(kind: "pc" | "cc", channel: number, number: number, value = 0) {
    if (!this.requireEditing("send MIDI")) return;
    const blocked = hardwareBlock(this.source, "midiSend");
    if (blocked) { this.notice = blocked; return; }
    const sent = kind === "pc" ? `PC ${number} on channel ${channel}` : `CC ${number} = ${value} on channel ${channel}`;
    await this.#exclusive(async () => {
      try {
        const r = await api.sendMidi(kind, channel, number, value);
        this.#applyChanges(r.changes);
        if (r.changes.some((c) => affectsPreset(c.path))) {
          const switched = r.changes.some((c) => c.path === "root\\app\\preset");
          this.dirty = !switched;
          if (switched) this.#resetHistory(); else this.#unrecorded();
        }
        this.midiLog = [{ sent, note: r.note }, ...this.midiLog].slice(0, 20);
      } catch (e) {
        this.writeError = e instanceof Error ? e.message : String(e);
      }
    });
  }

  /** Reorder presets (confirmed on a pedal, including into an Empty slot). */
  async movePreset(from: number, to: number) {
    if (!this.requireEditing("reorder presets")) return;
    const tree = this.tree;
    if (!tree || from === to) return;
    const blocked = hardwareBlock(this.source, "presetMove");
    if (blocked) { this.notice = blocked; return; }
    if (!(await this.confirmDiscard("reorder"))) return;
    await this.#exclusive(async () => {
      try {
        this.#applyChanges(await api.movePreset(from, to));
        this.dirty = false;
      } catch (e) {
        this.writeError = e instanceof Error ? e.message : String(e);
      }
    });
  }

  // ---- Undo, redo, A/B compare, snapshots ----

  /**
   * Write `changes` back through the normal checked writes without recording them as new edits. Resolves to whether
   * they all went through. The router goes first so blocks exist before their parameters are set.
   */
  async #replay(changes: { path: string; value: unknown }[]): Promise<boolean> {
    const tree = this.tree;
    if (!tree) return false;
    this.#replaying = true;
    this.writeError = "";
    try {
      const ordered = [...changes].sort((a, b) => Number(b.path === ROUTER) - Number(a.path === ROUTER));
      for (const c of ordered) {
        if (c.path === ROUTER) {
          const ran = await this.#writeChain((cur) => chainFromValue(c.value, cur.fixed.flatMap((f, i) => (i ? [false, f] : [f]))));
          if (!ran) return false;
        } else if (tree.get(c.path)?.type === "plist") {
          await this.selectModel(c.path, String(c.value));
          if (tree.get(c.path)?.value !== c.value) return false;
        } else {
          this.setValue(c.path, c.value);
        }
        if (this.writeError) return false;
      }
      await this.#idle();
      return !this.writeError;
    } finally {
      this.#replaying = false;
    }
  }

  async #step(dir: "undo" | "redo") {
    if (!this.tree || !this.requireEditing(dir === "undo" ? "undo" : "redo")) return;
    if (this.busy || (dir === "undo" ? !this.history.canUndo : !this.history.canRedo)) return;
    const e = dir === "undo" ? this.history.undo() : this.history.redo();
    if (!e) return;
    const ok = await this.#replay(e.values.map((v) => ({ path: v.path, value: dir === "undo" ? v.before : v.after })));
    if (ok) {
      this.dirty = !this.history.atClean;
      this.notice = `${dir === "undo" ? "Undid" : "Redid"}: ${e.label}`;
    } else {
      // Half-applied: the steps no longer describe the pedal, so start again from what is there now.
      this.history.reset();
      this.history.markUnrecorded();
      this.dirty = true;
      this.notice = `Could not ${dir} “${e.label}”; undo history cleared.`;
    }
    this.compare = null;
    this.#edited = null;
    this.#syncHistory();
  }
  undo() { return this.#step("undo"); }
  redo() { return this.#step("redo"); }

  /** Run a keyboard shortcut chosen by `shortcutFor`; true when it did something that should stop the key's default. */
  runShortcut(a: "undo" | "redo" | "save" | "compare"): boolean {
    if (this.status !== "connected" || this.view !== "main" || this.prompt || this.nameDialog || this.deleteDialog) return false;
    if (a === "undo") void this.undo();
    else if (a === "redo") void this.redo();
    else if (a === "save") void this.savePreset();
    else void this.toggleCompare();
    return true;
  }

  /** The model/IR choices `plan` would make, minus any this connection may not write (listed as skipped instead). */
  #allowedPlan(plan: ApplyPlan): ApplyPlan {
    const models = plan.models.filter((m) => !hardwareBlock(this.source, "model", m.path));
    const dropped = plan.models.filter((m) => !models.includes(m)).map((m) => ({ path: m.path, why: "models can only be changed in the simulator for now" }));
    return { ...plan, models, skipped: [...plan.skipped, ...dropped] };
  }
  #planChanges(plan: ApplyPlan) {
    return [
      ...(plan.router !== null ? [{ path: ROUTER, value: plan.router }] : []),
      ...plan.models,
      ...plan.writes,
    ];
  }

  /** A/B: flip the pedal between the preset as saved (A) and your unsaved edits (B). Nothing is stored either way. */
  async toggleCompare() {
    const tree = this.tree;
    if (!tree || !this.requireEditing("compare")) return;
    if (this.busy || !this.#baseline) return;
    if (this.compare === null) {
      if (!this.dirty) { this.notice = "Nothing to compare: this preset has no unsaved edits."; return; }
      const edited = captureSnapshot(tree, { name: currentPreset(tree), firmware: this.version });
      const plan = this.#allowedPlan(planApply(tree, this.#baseline));
      if (!(await this.#replay(this.#planChanges(plan)))) { this.notice = "Could not show the saved sound."; return; }
      this.#edited = edited;
      this.compare = "saved";
      this.notice = "A: the saved preset. Your edits are kept; press A/B again to bring them back.";
    } else {
      const target = this.compare === "saved" ? this.#edited : this.#baseline;
      if (!target) { this.compare = null; return; }
      const plan = this.#allowedPlan(planApply(tree, target));
      if (!(await this.#replay(this.#planChanges(plan)))) { this.notice = "Could not switch."; return; }
      this.compare = this.compare === "saved" ? "edited" : "saved";
      this.notice = this.compare === "saved" ? "A: the saved preset." : "B: your edits.";
    }
    this.dirty = true;
  }

  /** What differs between the saved preset (as loaded or last saved here) and the sound on the pedal now. */
  diffFromSaved(): SnapshotDiff | null {
    void this.rev;
    const tree = this.tree;
    if (!tree || !this.#baseline) return null;
    const now = this.compare === "saved" && this.#edited ? this.#edited : captureSnapshot(tree, { name: currentPreset(tree), firmware: this.version });
    return diffSnapshots(this.#baseline, now, tree);
  }

  /** Capture the sound on the pedal now (unsaved edits included). */
  currentSnapshot(name?: string): Snapshot | null {
    return this.tree ? captureSnapshot(this.tree, { name: name ?? currentPreset(this.tree), firmware: this.version }) : null;
  }
  /** What differs between the sound now (a) and `snap` (b). */
  diffWithCurrent(snap: Snapshot): SnapshotDiff | null {
    void this.rev;
    const cur = this.currentSnapshot();
    return cur && this.tree ? diffSnapshots(cur, snap, this.tree) : null;
  }

  /** What the last snapshot apply could not do, for the library sheet. */
  applyReport = $state<{ name: string; applied: number; chain: boolean; skipped: { label: string; why: string }[] } | null>(null);

  /**
   * Make the current preset sound like `snap` (only what differs). Leaves the preset edited so it can be undone,
   * compared or saved. Simulator only until it has been tried on a pedal: see docs/write-policy.md.
   */
  async applySnapshot(snap: Snapshot): Promise<boolean> {
    const tree = this.tree;
    if (!tree || !this.requireEditing("apply a preset")) return false;
    const blocked = hardwareBlock(this.source, "presetImport");
    if (blocked) { this.notice = blocked; return false; }
    if (this.busy) return false;
    const plan = this.#allowedPlan(planApply(tree, snap));
    const changes = this.#planChanges(plan);
    const before = changes.map((c) => ({ path: c.path, before: structuredClone(tree.get(c.path)?.value) }));
    const ok = await this.#replay(changes);
    const after = before.map((b) => ({ ...b, after: structuredClone(tree.get(b.path)?.value) }));
    this.history.recordMany(after, `Apply “${snap.name}”`);
    this.dirty = true;
    this.#recorded();
    this.applyReport = { name: snap.name, applied: plan.writes.length + plan.models.length, chain: plan.router !== null, skipped: plan.skipped.map((k) => ({ label: pathLabel(tree, k.path), why: k.why })) };
    this.notice = ok
      ? `Applied “${snap.name}”: ${plan.writes.length + plan.models.length} values${plan.router !== null ? " and the chain" : ""}${plan.skipped.length ? `, ${plan.skipped.length} skipped` : ""}. Save to keep it.`
      : `Applying “${snap.name}” stopped early; undo puts back what was changed.`;
    return ok;
  }

  /** Store `snap` as a new preset in the first empty slot (its own name, made unique), apply it, and save. */
  async importAsNew(snap: Snapshot): Promise<boolean> {
    const tree = this.tree;
    if (!tree || !this.requireEditing("create presets")) return false;
    const blocked = hardwareBlock(this.source, "presetImport") ?? hardwareBlock(this.source, "presetNew") ?? hardwareBlock(this.source, "presetStore");
    if (blocked) { this.notice = blocked; return false; }
    const slot = presetSlots(tree).findIndex((p) => !p.name);
    if (slot < 0) { this.notice = "Every preset slot is in use."; return false; }
    if (!(await this.confirmDiscard("create"))) return false;
    const taken = new Set(presetListOf(tree).map((p) => p.name.toLowerCase()));
    let name = snap.name;
    for (let n = 2; taken.has(name.toLowerCase()); n++) name = `${snap.name.slice(0, 32 - ` ${n}`.length).trimEnd()} ${n}`;
    let stored = false;
    await this.#exclusive(async () => {
      try { this.#applyChanges(await api.storePreset(name, slot, true)); this.dirty = false; this.#resetHistory(); stored = true; } catch (e) { this.writeError = e instanceof Error ? e.message : String(e); }
    });
    if (!stored) return false;
    const ok = await this.applySnapshot(snap);
    if (ok) await this.savePreset();
    this.notice = ok ? `Created “${name}” from the snapshot${this.dirty ? "; it is not saved yet." : "."}` : this.notice;
    return ok;
  }

  // ---- Effect templates: one block's settings, recalled onto the same kind of block or placed as a new one ----
  templates = $state<TemplateEntry[]>(loadTemplates());
  templateError = $state("");
  readonly templateLimit = MAX_TEMPLATES;

  #persistTemplates(): boolean {
    const ok = saveTemplates(this.templates);
    this.templateError = ok ? "" : "The browser could not store the templates (storage is full). Export some to files and delete them here.";
    return ok;
  }
  /** Keep the settings of the block at `path` (power switch left out unless `includePower`). Resolves to the entry, or null with `templateError` set. */
  saveTemplate(path: string, name: string, includePower = false): TemplateEntry | null {
    const tree = this.tree;
    this.templateError = "";
    if (!tree) return null;
    try {
      const kind = blockKind(tree, path);
      if (!kind) throw new Error("That is not an effect block.");
      const t = captureTemplate(tree, path, { name: uniqueTemplateName(this.templates, kind, name || blockName(tree, path)), includePower, firmware: this.version });
      const r = addTemplate(this.templates, t);
      const prev = this.templates;
      this.templates = r.items;
      if (!this.#persistTemplates()) { this.templates = prev; return null; }
      this.notice = `Saved effect template “${t.name}”.`;
      return r.entry;
    } catch (e) {
      this.templateError = e instanceof Error ? e.message : String(e);
      return null;
    }
  }
  /** Add templates read from files; returns how many were added (a full store stops with `templateError`). */
  addTemplates(items: BlockTemplate[]): number {
    this.templateError = "";
    let list = this.templates, n = 0;
    try {
      for (const t of items) { list = addTemplate(list, { ...t, name: uniqueTemplateName(list, t.kind, t.name) }).items; n++; }
    } catch (e) { this.templateError = e instanceof Error ? e.message : String(e); }
    const err = this.templateError;
    if (n) {
      const prev = this.templates;
      this.templates = list;
      if (!this.#persistTemplates()) { this.templates = prev; return 0; }
    }
    this.templateError = err;
    return n;
  }
  deleteTemplate(id: string) {
    this.templates = this.templates.filter((e) => e.id !== id);
    this.#persistTemplates();
  }
  renameTemplate(id: string, name: string) {
    const n = name.trim().slice(0, 32);
    if (!n) return;
    this.templates = this.templates.map((e) => (e.id === id ? { ...e, template: { ...e.template, name: n } } : e));
    this.#persistTemplates();
  }
  async exportTemplate(t: BlockTemplate): Promise<string | null> {
    const where = await api.saveTextFile(templateFileName(t.name), serializeTemplate(t));
    if (where) this.notice = `Saved ${where}`;
    return where;
  }
  /** Why a template cannot be recalled right now (hardware rules, editing lock), or null. */
  templateBlocked(): string | null {
    return hardwareBlock(this.source, "blockTemplate") ?? (this.editing ? null : "Turn editing on (unlock) first.");
  }

  /**
   * Make the block at `target` sound like the template (only what differs). One undo step; leaves the preset edited.
   * Models are only chosen in the simulator (they are listed as skipped on a pedal). Simulator only until tried on a pedal.
   */
  async recallTemplate(entry: TemplateEntry, target: string): Promise<boolean> {
    const tree = this.tree;
    if (!tree || !this.requireEditing("recall effect templates")) return false;
    const blocked = hardwareBlock(this.source, "blockTemplate");
    if (blocked) { this.notice = blocked; return false; }
    if (this.busy) return false;
    let plan: ApplyPlan;
    try { plan = this.#allowedPlan(planRecall(tree, entry.template, target)); } catch (e) { this.notice = e instanceof Error ? e.message : String(e); return false; }
    const changes = this.#planChanges(plan);
    const before = changes.map((c) => ({ path: c.path, before: structuredClone(tree.get(c.path)?.value) }));
    const ok = await this.#replay(changes);
    const after = before.map((b) => ({ ...b, after: structuredClone(tree.get(b.path)?.value) }));
    if (after.length) { this.history.recordMany(after, `Recall “${entry.template.name}”`); this.dirty = true; this.#recorded(); }
    const n = plan.writes.length + plan.models.length;
    const skipped = plan.skipped.length ? `, ${plan.skipped.length} skipped` : "";
    this.notice = ok
      ? (n ? `Recalled “${entry.template.name}”: ${n} value${n === 1 ? "" : "s"}${skipped}. Save to keep it.` : `“${entry.template.name}” already matches${skipped}.`)
      : `Recalling “${entry.template.name}” stopped early; undo puts back what was changed.`;
    return ok;
  }

  /**
   * Place a new block of the template's kind in the chain (an empty `slot`, or on `wire` with later blocks shifting) and
   * recall the template onto it. Two undo steps: the chain edit, then the settings.
   */
  async placeTemplate(entry: TemplateEntry, slot: number, wire?: number): Promise<boolean> {
    const tree = this.tree;
    if (!tree || !this.requireEditing("add effects")) return false;
    const blocked = hardwareBlock(this.source, "blockTemplate");
    if (blocked) { this.notice = blocked; return false; }
    const pe = PICKER.find((p) => p.desc === entry.template.kind);
    if (!pe) { this.notice = `This app cannot place a ${entry.template.label}.`; return false; }
    const had = new Set(parseChain(tree)?.slots ?? []);
    // The picker entry's own settings (mode, folder switches) are part of the template, so they are not applied twice.
    if (!(await this.addBlock(slot, { ...pe, sets: undefined, simOnly: false }, wire))) return false;
    const added = (this.tree ? parseChain(this.tree)?.slots ?? [] : []).find((p) => p && !had.has(p));
    if (!added) return false;
    return this.recallTemplate(entry, added);
  }

  // ---- Library of snapshots ----
  library = $state<LibraryEntry[]>(loadLibrary());
  libraryError = $state("");

  #persistLibrary(): boolean {
    const ok = saveLibrary(this.library);
    this.libraryError = ok ? "" : "The browser could not store the library (storage is full). Export snapshots to files and delete some.";
    return ok;
  }
  /** Keep the sound on the pedal now (edits included) in the library. */
  saveToLibrary(name?: string): LibraryEntry | null {
    const snap = this.currentSnapshot(name);
    return snap ? this.addToLibrary([snap])[0] ?? null : null;
  }
  /** Add snapshots (from a file or a backup) to the library; returns the entries added. A full library stops with a message. */
  addToLibrary(snaps: Snapshot[]): LibraryEntry[] {
    const added: LibraryEntry[] = [];
    let items = this.library;
    this.libraryError = "";
    try {
      for (const s of snaps) { const r = addToLibrary(items, s); items = r.items; added.push(r.entry); }
    } catch (e) {
      this.libraryError = e instanceof Error ? e.message : String(e);
    }
    const full = this.libraryError;
    if (added.length) {
      const prev = this.library;
      this.library = items;
      if (!this.#persistLibrary()) { this.library = prev; return []; }
    }
    this.libraryError = full; // a full library is reported even when some snapshots were added
    return added;
  }
  removeFromLibrary(id: string) {
    this.library = this.library.filter((e) => e.id !== id);
    this.#persistLibrary();
  }
  setLibraryNote(id: string, note: string) {
    this.library = this.library.map((e) => (e.id === id ? { ...e, note: note.slice(0, 500) } : e));
    this.#persistLibrary();
  }
  readonly libraryLimit = MAX_ENTRIES;

  /** Write a snapshot to a file the user chooses (the system Save dialog); resolves to where it went, or null if they cancelled. */
  async exportSnapshot(snap: Snapshot): Promise<string | null> {
    const where = await api.saveTextFile(snapshotFileName(snap.name), serializeSnapshot(snap));
    if (where) this.notice = `Saved ${where}`;
    return where;
  }

  /**
   * Export the preset called `name` as a file. A preset that is not the active one is loaded first (asking about unsaved
   * edits), because the pedal only gives up a preset's sound when it is selected. The sound exported is what is on the pedal
   * now, unsaved edits included.
   */
  async exportPreset(name: string): Promise<string | null> {
    const tree = this.tree;
    if (!tree) return null;
    if (currentPreset(tree) !== name) {
      await this.selectPreset(name);
      if (!this.tree || currentPreset(this.tree) !== name) return null;
    }
    const snap = this.currentSnapshot(name);
    return snap ? this.exportSnapshot(snap).catch((e) => { this.writeError = e instanceof Error ? e.message : String(e); return null; }) : null;
  }

  /**
   * Import preset files. One preset file becomes a new preset in the first empty slot (refused on a real pedal until it has
   * been tried there); a backup file, or several files, go to the Library as snapshots to pick from. Resolves to a message
   * when something was wrong with a file, else null.
   */
  async importPresetFiles(files: { name: string; text: () => Promise<string> }[]): Promise<string | null> {
    const snaps = [];
    for (const f of files) {
      try { snaps.push(...parseImport(await f.text())); } catch (e) { return `${f.name}: ${e instanceof Error ? e.message : e}`; }
    }
    if (!snaps.length) return null;
    if (snaps.length === 1 && files.length === 1) { await this.importAsNew(snaps[0]); return null; }
    const added = this.addToLibrary(snaps);
    this.notice = `Added ${added.length} of ${snaps.length} presets to the Library. Apply one there to use it.`;
    return this.libraryError || null;
  }

  /** Progress of a whole-pedal backup while one runs. */
  backup = $state<{ done: number; total: number; name: string } | null>(null);
  #cancelBackup = false;
  cancelBackup() { this.#cancelBackup = true; }

  /**
   * Read every stored preset into one backup file by selecting each in turn (read only: nothing is written but the
   * preset selection), then go back to the preset that was active. Needs no unsaved edits.
   */
  async backupAll(): Promise<Backup | null> {
    const tree = this.tree;
    if (!tree || this.backup) return null;
    if (this.dirty) { this.notice = "Save or discard your edits before backing up."; return null; }
    const names = presetListOf(tree).map((p) => p.name);
    const original = currentPreset(tree);
    const out: Snapshot[] = [];
    this.#cancelBackup = false;
    let failed = "";
    const ran = await this.#exclusive(async () => {
      try {
        for (const [i, name] of names.entries()) {
          if (this.#cancelBackup) break;
          this.backup = { done: i, total: names.length, name };
          if (currentPreset(tree) !== name) this.#applyChanges(await api.selectPreset(name));
          out.push(captureSnapshot(tree, { name, firmware: this.version }));
        }
      } catch (e) {
        failed = e instanceof Error ? e.message : String(e);
      } finally {
        try { if (currentPreset(tree) !== original) this.#applyChanges(await api.selectPreset(original)); } catch (e) { failed ||= `could not return to “${original}”: ${e instanceof Error ? e.message : e}`; }
        this.dirty = false;
        this.#resetHistory();
        this.backup = null;
      }
    });
    if (!ran) { this.notice = "The pedal is busy; try again in a moment."; return null; }
    if (failed) { this.writeError = `Backup stopped: ${failed}`; return null; }
    if (this.#cancelBackup) { this.notice = "Backup cancelled."; return null; }
    return { format: "stompstation-backup", version: 1, created: new Date().toISOString(), device: this.name, firmware: this.version, presets: out };
  }
  async exportBackup(): Promise<string | null> {
    const b = await this.backupAll();
    if (!b) return null;
    const stamp = b.created.slice(0, 10);
    const where = await api.saveTextFile(`StompStation backup ${stamp}.stompbackup.json`, serializeBackup(b));
    if (where) this.notice = `Backed up ${b.presets.length} presets: ${where}`;
    return where;
  }

  // ---- Setlists ----
  setlists = $state<SetlistState>({ lists: [], active: null });
  get activeSetlist(): Setlist | null {
    return this.setlists.lists.find((l) => l.id === this.setlists.active) ?? null;
  }
  #saveSetlists() {
    if (!saveSetlists(this.name, this.setlists)) this.notice = "Could not remember the setlists (browser storage is full).";
  }
  #editSetlists(f: (s: SetlistState) => SetlistState) {
    this.setlists = f(this.setlists);
    this.#saveSetlists();
  }
  createSetlist(name: string): string {
    const l = newSetlist(name);
    this.#editSetlists((s) => ({ lists: [...s.lists, l], active: s.active ?? l.id }));
    return l.id;
  }
  deleteSetlist(id: string) {
    this.#editSetlists((s) => ({ lists: s.lists.filter((l) => l.id !== id), active: s.active === id ? null : s.active }));
  }
  renameSetlist(id: string, name: string) {
    this.#editSetlists((s) => ({ ...s, lists: s.lists.map((l) => (l.id === id ? { ...l, name: name.trim().slice(0, 60) || l.name } : l)) }));
  }
  setActiveSetlist(id: string | null) {
    this.#editSetlists((s) => ({ ...s, active: id === null || s.lists.some((l) => l.id === id) ? id : s.active }));
  }
  #editItems(id: string, f: (items: Setlist["items"]) => Setlist["items"]) {
    this.#editSetlists((s) => ({ ...s, lists: s.lists.map((l) => (l.id === id ? { ...l, items: f(l.items).slice(0, 200) } : l)) }));
  }
  addToSetlist(id: string, preset: string, song = "") { this.#editItems(id, (it) => [...it, { preset, note: "", song: song.slice(0, 60) }]); }
  setSetlistSong(id: string, index: number, song: string) {
    this.#editItems(id, (it) => it.map((x, i) => (i === index ? { ...x, song: song.trim().slice(0, 60) } : x)));
  }
  removeFromSetlist(id: string, index: number) { this.#editItems(id, (it) => it.filter((_, i) => i !== index)); }
  moveInSetlist(id: string, from: number, to: number) {
    this.#editItems(id, (it) => {
      if (from < 0 || to < 0 || from >= it.length || to >= it.length) return it;
      const c = [...it];
      c.splice(to, 0, ...c.splice(from, 1));
      return c;
    });
  }
  setSetlistNote(id: string, index: number, note: string) {
    this.#editItems(id, (it) => it.map((x, i) => (i === index ? { ...x, note: note.slice(0, SONG_NOTE_MAX) } : x)));
  }
  /** Go to the next/previous song of the active setlist (skipping presets the pedal no longer has). */
  async stepSetlist(dir: -1 | 1) {
    const list = this.activeSetlist, tree = this.tree;
    if (!list || !tree) return;
    const names = new Set(presetListOf(tree).map((p) => p.name));
    const next = setlistStep(list, currentPreset(tree), dir, (n) => names.has(n));
    if (next) await this.selectPreset(next);
    else this.notice = dir === 1 ? "That is the end of the setlist." : "That is the start of the setlist.";
  }

  dismissWriteError() {
    this.writeError = "";
  }

  /** Is a write for this path still unconfirmed? */
  isPending(path: string) {
    return this.#pending.has(path);
  }

  /**
   * Optimistically set a parameter and send it to the device, coalescing rapid calls
   * (at most one write per WRITE_INTERVAL_MS per node; the final value is always sent).
   */
  setValue(path: string, value: unknown) {
    const tree = this.tree;
    const node = tree?.get(path);
    if (!tree || !node || !isEditable(node) || !(this.editing || LOCK_EXEMPT.has(path))) return;
    const blocked = hardwareBlock(this.source, "value", path);
    if (blocked) { this.notice = blocked; return; }
    let v: unknown;
    try {
      v = validateWrite(tree, path, value);
    } catch (e) {
      this.writeError = e instanceof Error ? e.message : String(e);
      return;
    }
    let p = this.#pending.get(path);
    if (!p) {
      p = { latest: v, confirmed: node.value, origin: node.value, inflight: false };
      this.#pending.set(path, p);
    }
    p.latest = v;
    this.#showValue(tree, path, v);
    this.#schedule(tree, path, p);
  }

  #showValue(tree: Tree, path: string, v: unknown) {
    if (tree.apply([{ path, value: v }])) this.rev++;
  }

  #schedule(tree: Tree, path: string, p: Pending) {
    if (p.inflight || p.timer) return;
    const wait = Math.max(0, (this.#lastSent.get(path) ?? 0) + WRITE_INTERVAL_MS - Date.now());
    if (wait === 0) void this.#send(tree, path, p);
    else p.timer = setTimeout(() => { p.timer = undefined; void this.#send(tree, path, p); }, wait);
  }

  async #send(tree: Tree, path: string, p: Pending) {
    const sent = p.latest;
    p.inflight = true;
    await this.#lock;
    this.#lastSent.set(path, Date.now());
    try {
      const reply = await api.writeValue(path, sent);
      if (this.tree !== tree || this.#pending.get(path) !== p) return; // disconnected or reset
      p.inflight = false;
      p.confirmed = reply.value;
      if (affectsPreset(path)) this.dirty = true;
      if (JSON.stringify(p.latest) !== JSON.stringify(sent)) return this.#schedule(tree, path, p);
      this.#pending.delete(path);
      this.#showValue(tree, path, reply.value); // the device's answer wins
      if (affectsPreset(path) && !this.#replaying) { this.history.record(path, p.origin, reply.value, pathLabel(tree, path)); this.#recorded(); }
      this.#notifyIdle();
    } catch (e) {
      if (this.tree !== tree || this.#pending.get(path) !== p) return;
      if (p.timer) clearTimeout(p.timer);
      this.#pending.delete(path);
      this.#showValue(tree, path, p.confirmed);
      this.writeError = e instanceof Error ? e.message : String(e);
      this.#notifyIdle();
    }
  }

  /** Forget queued writes (on disconnect). */
  #clearPending() {
    for (const p of this.#pending.values()) if (p.timer) clearTimeout(p.timer);
    this.#pending.clear();
    this.#lastSent.clear();
    this.#notifyIdle();
  }

  #startPolling() {
    this.#stopPolling();
    this.#timer = setInterval(() => void this.#poll(), POLL_MS);
  }
  #stopPolling() {
    if (this.#timer) clearInterval(this.#timer);
    this.#timer = undefined;
  }
  async #poll() {
    // The tuner view polls the pedal itself; skip the big `root\\app` read so it can't delay it.
    if (this.#busy || !this.tree || this.view === "tuner" || this.view === "live") return;
    this.#busy = true;
    const started = Date.now();
    try {
      const fetched = await api.refresh();
      // The reply describes the device as of the request. Drop values for anything written since
      // (they would roll a fresh edit back), and the whole batch if a preset/chain operation ran.
      if (this.busy || this.#lastExclusiveEnd >= started) return;
      const changes = fetched.filter((c) => !this.#pending.has(c.path) && (this.#lastSent.get(c.path) ?? 0) < started);
      if (this.tree?.apply(changes)) this.rev++;
    } catch (e) {
      this.error = `Lost connection: ${e instanceof Error ? e.message : e}`;
      await this.disconnect();
    } finally {
      this.#busy = false;
    }
  }
}

export const store = new AppStore();
