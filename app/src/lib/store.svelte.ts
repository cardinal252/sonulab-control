import * as api from "./api";
import { TunerSmoother, type TunerSample } from "./tuner";
import { Tree, chainSlots, currentPreset, isBlockOn, isEditable, validateWrite } from "./model";
import { LOCKED_NOTICE, parallelLane, ROUTER, chainToValue, inserted, insertedAt, moved, parseChain, removed, seriesGroup, swapped, withLink } from "./chain";
import { availability, effectiveBlock, freeInstance, type PickerEntry } from "./blocks";
import { applyAppearance, checkedAccent, loadAccent, loadControlStyle, loadDevMode, saveDevMode, loadSidebar, loadTheme, loadTunerStyle, saveAccent, saveControlStyle, saveSidebar, saveTheme, saveTunerStyle, type ControlStyle, type Theme, type TunerStyle } from "./prefs";
import { hardwareBlock } from "./policy";
import { liveParamPaths } from "./live";
export { hardwareWritable } from "./policy";
const POLL_MS = 1500;
/** Live mode re-reads its four dials this often (~5 Hz). */
export const LIVE_POLL_MS = 200;
/** Minimum gap between writes to one node while dragging (~25/s). */
export const WRITE_INTERVAL_MS = 40;

interface Pending {
  /** Latest wanted value (optimistic, already shown). */
  latest: unknown;
  /** Last value the device confirmed; restored on error. */
  confirmed: unknown;
  inflight: boolean;
  timer?: ReturnType<typeof setTimeout>;
}

/** Device-wide settings and the global Master volume/tempo are not part of the preset being edited. */
export const affectsPreset = (path: string) =>
  !path.startsWith("root\\settings\\") && path !== "root\\app\\output\\vol" && path !== "root\\app\\output\\tempo_bpm";

/**
 * The tuner's power and reference pitch are performance controls, like switching presets: they work
 * while the editing lock is on. Nothing else gets this exemption.
 */
export const LOCK_EXEMPT = new Set(["root\\settings\\tuner\\on_off", "root\\settings\\tuner\\tuner\\ref"]);
const TUNER_ON = "root\\settings\\tuner\\on_off";

export type DiscardVerb = "switch" | "disconnect" | "reorder" | "quit";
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
  /** Sidebar visibility on wide/medium screens; remembered per device. */
  sidebarOpen = $state(true);
  /** Sidebar drawer on narrow screens; never remembered. */
  drawerOpen = $state(false);
  /** A hint (not an error), e.g. "turn on editing"; dismissible. */
  notice = $state("");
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
  /** Main view or the full-screen Settings sheet, and which of its sections is open. */
  view = $state<"main" | "settings" | "tuner" | "live">("main");
  /** The padlock as the user had it when Live mode was entered (restored on leaving). */
  #editingBeforeLive = false;
  tunerStyle = $state<TunerStyle>(loadTunerStyle());
  settingsSection = $state(0);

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
    this.#stopTunerPoll();
    this.#stopLive();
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
  /** The tuner is reachable from Live mode too; closing it returns there. */
  #tunerFrom: "main" | "live" = "main";

  /** Opens with the tuner off, like the original app; its power button is explicit. */
  openTuner() {
    this.#tunerFrom = this.view === "live" ? "live" : "main";
    this.view = "tuner";
    this.tuner.reset();
    void api.startTuner((s) => this.tunerSample(s), (m) => { this.notice = `Tuner stopped: ${m}`; }).then((stop) => {
      if (this.view === "tuner") this.#stopTuner = stop;
      else stop();
    });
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

  dismissNotice() {
    this.notice = "";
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
          if (JSON.stringify(held) !== JSON.stringify(before)) this.dirty = true;
          return;
        }
        this.dirty = true;
        then?.();
      } catch (e) {
        this.#showValue(tree, ROUTER, before);
        this.writeError = e instanceof Error ? e.message : String(e);
      }
    });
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
    if (wire === from || wire === from + 1) return Promise.resolve(false); // already there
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
    let ok = false;
    await this.#exclusive(async () => {
      try {
        await api.savePreset();
        this.dirty = false;
        ok = true;
        this.notice = this.source === "sim" ? "Preset saved (simulator)." : "Preset saved on the pedal.";
      } catch (e) {
        this.writeError = e instanceof Error ? e.message : String(e);
      }
    });
    return ok;
  }

  /** Reorder presets; simulator only (the device's `dmove` reply is unconfirmed). */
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
      p = { latest: v, confirmed: node.value, inflight: false };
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
    } catch (e) {
      if (this.tree !== tree || this.#pending.get(path) !== p) return;
      if (p.timer) clearTimeout(p.timer);
      this.#pending.delete(path);
      this.#showValue(tree, path, p.confirmed);
      this.writeError = e instanceof Error ? e.message : String(e);
    }
  }

  /** Forget queued writes (on disconnect). */
  #clearPending() {
    for (const p of this.#pending.values()) if (p.timer) clearTimeout(p.timer);
    this.#pending.clear();
    this.#lastSent.clear();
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
