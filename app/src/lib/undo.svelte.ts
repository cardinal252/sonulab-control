// Undo, redo, A/B compare and snapshot apply, split out of the main store. All of them write back through the store's
// normal checked writes ("replay") without recording those writes as new edits.
import * as api from "./api";
import { ROUTER, chainFromValue, type Chain } from "./chain";
import { EditHistory } from "./history";
import { currentPreset, presetList as presetListOf, presetSlots, type Tree } from "./model";
import { hardwareBlock } from "./policy";
import { planRecall, type TemplateEntry } from "./blockTemplate";
import { captureSnapshot, diffSnapshots, pathLabel, planApply, type ApplyPlan, type Snapshot, type SnapshotDiff } from "./snapshot";
import type { Source } from "./api";
import { t, tn } from "./i18n.svelte";

type Change = { path: string; value: unknown };

/** What undo/compare need from the store. */
export interface UndoHost {
  tree(): Tree | null;
  version(): string;
  source(): Source | null;
  /** A preset switch or chain write is in flight. */
  busy(): boolean;
  dirty(): boolean;
  setDirty(v: boolean): void;
  setNotice(text: string): void;
  notice(): string;
  writeError(): string;
  setWriteError(text: string): void;
  requireEditing(what: string): boolean;
  /** Apply a new chain through the checked write; resolves to whether it ran. */
  writeChain(build: (c: Chain, tree: Tree) => Chain | null): Promise<boolean>;
  selectModel(path: string, name: string): Promise<void>;
  setValue(path: string, value: unknown): void;
  /** Resolves once every queued parameter write has been confirmed or has failed. */
  idle(): Promise<void>;
  confirmDiscard(verb: "create"): Promise<boolean>;
  exclusive(fn: () => Promise<void>): Promise<boolean>;
  applyChanges(changes: Change[]): void;
  savePreset(): Promise<boolean>;
  /** The fresh preset was stored: edits are gone and the history starts again. */
  markStored(): void;
  /** Rev bump so derived views re-read the (mutable) tree. */
  rev(): number;
}

export class UndoCompare {
  readonly history = new EditHistory();
  /** Mirrors of the history for the UI (it is plain bookkeeping, not reactive). */
  canUndo = $state(false);
  canRedo = $state(false);
  undoLabel = $state("");
  redoLabel = $state("");
  /** A/B compare: null = not comparing; otherwise which side is showing on the pedal. */
  compare = $state<"saved" | "edited" | null>(null);
  /** What the last snapshot apply could not do, for the library sheet. */
  applyReport = $state<{ name: string; applied: number; chain: boolean; skipped: { label: string; why: string }[] } | null>(null);
  /** The preset as last loaded or saved (what A/B calls "saved"); captured on the way in, never written. */
  #baseline: Snapshot | null = null;
  #edited: Snapshot | null = null;
  /** True while undo, redo or A/B is writing, so those writes are not recorded as new edits. */
  #replaying = false;
  #host: UndoHost;
  constructor(host: UndoHost) { this.#host = host; }

  get replaying() { return this.#replaying; }

  #sync() {
    this.canUndo = this.history.canUndo;
    this.canRedo = this.history.canRedo;
    this.undoLabel = this.history.undoLabel;
    this.redoLabel = this.history.redoLabel;
  }
  reset() {
    this.history.reset();
    this.compare = null;
    this.#edited = null;
    this.#sync();
    this.captureBaseline();
  }
  /** On disconnect: forget everything, including the baseline. */
  clear() {
    this.history.reset();
    this.compare = null;
    this.#baseline = null;
    this.#edited = null;
    this.#sync();
  }
  captureBaseline() {
    const tree = this.#host.tree();
    this.#baseline = tree ? captureSnapshot(tree, { name: currentPreset(tree), firmware: this.#host.version() }) : null;
  }
  /** A real edit was made (not a replay): it ends any A/B comparison. */
  recorded() {
    this.compare = null;
    this.#edited = null;
    this.#sync();
  }
  /** Something other than a recorded edit changed the preset: undo can no longer reach the saved state. */
  unrecorded() {
    this.history.markUnrecorded();
    this.compare = null;
    this.#edited = null;
    this.#sync();
  }
  /** The preset was saved: this is now the baseline. */
  saved() {
    this.history.markClean();
    this.compare = null;
    this.#edited = null;
    this.captureBaseline();
    this.#sync();
  }
  /** Saving while A is showing would store the old sound: bring the edits back first. False when that failed. */
  async bringBackEdits(): Promise<boolean> {
    const tree = this.#host.tree();
    if (this.compare === "saved" && this.#edited && tree) {
      const plan = this.#allowedPlan(planApply(tree, this.#edited));
      if (!(await this.#replay(this.#planChanges(plan)))) { this.#host.setNotice(t("editor.undo.bringBackFail")); return false; }
      this.compare = "edited";
    }
    return true;
  }

  /**
   * Write `changes` back through the normal checked writes without recording them as new edits. Resolves to whether
   * they all went through. The router goes first so blocks exist before their parameters are set.
   */
  async #replay(changes: Change[]): Promise<boolean> {
    const tree = this.#host.tree();
    if (!tree) return false;
    const h = this.#host;
    this.#replaying = true;
    h.setWriteError("");
    try {
      const ordered = [...changes].sort((a, b) => Number(b.path === ROUTER) - Number(a.path === ROUTER));
      for (const c of ordered) {
        if (c.path === ROUTER) {
          const ran = await h.writeChain((cur) => chainFromValue(c.value, cur.fixed.flatMap((f, i) => (i ? [false, f] : [f]))));
          if (!ran) return false;
        } else if (tree.get(c.path)?.type === "plist") {
          await h.selectModel(c.path, String(c.value));
          if (tree.get(c.path)?.value !== c.value) return false;
        } else {
          h.setValue(c.path, c.value);
        }
        if (h.writeError()) return false;
      }
      await h.idle();
      return !h.writeError();
    } finally {
      this.#replaying = false;
    }
  }

  async #step(dir: "undo" | "redo") {
    const h = this.#host;
    if (!h.tree() || !h.requireEditing(dir === "undo" ? "undo" : "redo")) return;
    if (h.busy() || (dir === "undo" ? !this.history.canUndo : !this.history.canRedo)) return;
    const e = dir === "undo" ? this.history.undo() : this.history.redo();
    if (!e) return;
    const ok = await this.#replay(e.values.map((v) => ({ path: v.path, value: dir === "undo" ? v.before : v.after })));
    if (ok) {
      h.setDirty(!this.history.atClean);
      h.setNotice(t(dir === "undo" ? "editor.undo.undid" : "editor.undo.redid", { label: e.label }));
    } else {
      // Half-applied: the steps no longer describe the pedal, so start again from what is there now.
      this.history.reset();
      this.history.markUnrecorded();
      h.setDirty(true);
      h.setNotice(t(dir === "undo" ? "editor.undo.couldNotUndo" : "editor.undo.couldNotRedo", { label: e.label }));
    }
    this.compare = null;
    this.#edited = null;
    this.#sync();
  }
  undo() { return this.#step("undo"); }
  redo() { return this.#step("redo"); }

  /** The model/IR choices `plan` would make, minus any this connection may not write (listed as skipped instead). */
  #allowedPlan(plan: ApplyPlan): ApplyPlan {
    const models = plan.models.filter((m) => !hardwareBlock(this.#host.source(), "model", m.path));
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
    const h = this.#host;
    const tree = h.tree();
    if (!tree || !h.requireEditing("compare")) return;
    if (h.busy() || !this.#baseline) return;
    if (this.compare === null) {
      if (!h.dirty()) { h.setNotice(t("editor.undo.nothingToCompare")); return; }
      const edited = captureSnapshot(tree, { name: currentPreset(tree), firmware: h.version() });
      const plan = this.#allowedPlan(planApply(tree, this.#baseline));
      if (!(await this.#replay(this.#planChanges(plan)))) { h.setNotice(t("editor.undo.noSaved")); return; }
      this.#edited = edited;
      this.compare = "saved";
      h.setNotice(t("editor.undo.compareA"));
    } else {
      const target = this.compare === "saved" ? this.#edited : this.#baseline;
      if (!target) { this.compare = null; return; }
      const plan = this.#allowedPlan(planApply(tree, target));
      if (!(await this.#replay(this.#planChanges(plan)))) { h.setNotice(t("editor.undo.couldNotSwitch")); return; }
      this.compare = this.compare === "saved" ? "edited" : "saved";
      h.setNotice(this.compare === "saved" ? t("editor.undo.showA") : t("editor.undo.showB"));
    }
    h.setDirty(true);
  }

  /** The model a picker held when the preset was loaded or last saved here, or undefined if not known. */
  savedModel(path: string): string | undefined {
    void this.#host.rev();
    const v = this.#baseline?.models?.[path];
    return typeof v === "string" && v ? v : undefined;
  }

  /** What differs between the saved preset (as loaded or last saved here) and the sound on the pedal now. */
  diffFromSaved(): SnapshotDiff | null {
    void this.#host.rev();
    const tree = this.#host.tree();
    if (!tree || !this.#baseline) return null;
    const now = this.compare === "saved" && this.#edited ? this.#edited : captureSnapshot(tree, { name: currentPreset(tree), firmware: this.#host.version() });
    return diffSnapshots(this.#baseline, now, tree);
  }

  /** Capture the sound on the pedal now (unsaved edits included). */
  currentSnapshot(name?: string): Snapshot | null {
    const tree = this.#host.tree();
    return tree ? captureSnapshot(tree, { name: name ?? currentPreset(tree), firmware: this.#host.version() }) : null;
  }
  /** What differs between the sound now (a) and `snap` (b). */
  diffWithCurrent(snap: Snapshot): SnapshotDiff | null {
    void this.#host.rev();
    const cur = this.currentSnapshot();
    const tree = this.#host.tree();
    return cur && tree ? diffSnapshots(cur, snap, tree) : null;
  }

  /**
   * Make the current preset sound like `snap` (only what differs). Leaves the preset edited so it can be undone,
   * compared or saved. Simulator only until it has been tried on a pedal: see docs/write-policy.md.
   */
  async applySnapshot(snap: Snapshot): Promise<boolean> {
    const h = this.#host;
    const tree = h.tree();
    if (!tree || !h.requireEditing("apply a preset")) return false;
    const blocked = hardwareBlock(h.source(), "presetImport");
    if (blocked) { h.setNotice(blocked); return false; }
    if (h.busy()) return false;
    const plan = this.#allowedPlan(planApply(tree, snap));
    const changes = this.#planChanges(plan);
    const before = changes.map((c) => ({ path: c.path, before: structuredClone(tree.get(c.path)?.value) }));
    const ok = await this.#replay(changes);
    const after = before.map((b) => ({ ...b, after: structuredClone(tree.get(b.path)?.value) }));
    this.history.recordMany(after, t("editor.undo.apply", { name: snap.name }));
    h.setDirty(true);
    this.recorded();
    this.applyReport = { name: snap.name, applied: plan.writes.length + plan.models.length, chain: plan.router !== null, skipped: plan.skipped.map((k) => ({ label: pathLabel(tree, k.path), why: k.why })) };
    const chain = plan.router !== null, skipped = plan.skipped.length;
    const params = { name: snap.name, n: plan.writes.length + plan.models.length, skipped };
    h.setNotice(ok
      ? t(chain ? (skipped ? "editor.undo.appliedChainSkipped" : "editor.undo.appliedChain") : skipped ? "editor.undo.appliedSkipped" : "editor.undo.applied", params)
      : t("editor.undo.applyStopped", { name: snap.name }));
    return ok;
  }

  /**
   * Make the block at `target` sound like the template (only what differs). One undo step; leaves the preset edited.
   * Models are only chosen in the simulator (they are listed as skipped on a pedal). Simulator only until tried on a pedal.
   */
  async recallTemplate(entry: TemplateEntry, target: string): Promise<boolean> {
    const h = this.#host;
    const tree = h.tree();
    if (!tree || !h.requireEditing("recall effect templates")) return false;
    const blocked = hardwareBlock(h.source(), "blockTemplate");
    if (blocked) { h.setNotice(blocked); return false; }
    if (h.busy()) return false;
    let plan: ApplyPlan;
    try { plan = this.#allowedPlan(planRecall(tree, entry.template, target)); } catch (e) { h.setNotice(e instanceof Error ? e.message : String(e)); return false; }
    const changes = this.#planChanges(plan);
    const before = changes.map((c) => ({ path: c.path, before: structuredClone(tree.get(c.path)?.value) }));
    const ok = await this.#replay(changes);
    const after = before.map((b) => ({ ...b, after: structuredClone(tree.get(b.path)?.value) }));
    if (after.length) { this.history.recordMany(after, t("editor.undo.recall", { name: entry.template.name })); h.setDirty(true); this.recorded(); }
    const n = plan.writes.length + plan.models.length;
    const skipped = plan.skipped.length;
    const name = entry.template.name;
    h.setNotice(ok
      ? (n ? tn(skipped ? "editor.undo.recalledSkipped" : "editor.undo.recalled", n, { name, skipped }) : t(skipped ? "editor.undo.alreadyMatchesSkipped" : "editor.undo.alreadyMatches", { name, skipped }))
      : t("editor.undo.recallStopped", { name }));
    return ok;
  }

  /**
   * Write a group of values (an EQ band reset) through the checked writes. With `record` it is ONE undo step and
   * leaves the preset "Edited"; without it (the Global EQ is device-wide, not part of the preset) nothing is
   * recorded. Nothing is saved either way.
   */
  async applyGroup(label: string, changes: Change[], record: boolean): Promise<boolean> {
    const h = this.#host;
    const tree = h.tree();
    if (!tree || h.busy() || !changes.length) return false;
    const before = changes.map((c) => ({ path: c.path, before: structuredClone(tree.get(c.path)?.value) }));
    const ok = await this.#replay(changes);
    if (record) {
      const after = before.map((b) => ({ ...b, after: structuredClone(tree.get(b.path)?.value) }));
      this.history.recordMany(after, label);
      h.setDirty(true);
      this.recorded();
    }
    return ok;
  }

  /** Store `snap` as a new preset in the first empty slot (its own name, made unique), apply it, and save. */
  async importAsNew(snap: Snapshot): Promise<boolean> {
    const h = this.#host;
    const tree = h.tree();
    if (!tree || !h.requireEditing("create presets")) return false;
    const src = h.source();
    const blocked = hardwareBlock(src, "presetImport") ?? hardwareBlock(src, "presetNew") ?? hardwareBlock(src, "presetStore");
    if (blocked) { h.setNotice(blocked); return false; }
    const slot = presetSlots(tree).findIndex((p) => !p.name);
    if (slot < 0) { h.setNotice(t("editor.msg.slotsFull")); return false; }
    if (!(await h.confirmDiscard("create"))) return false;
    const taken = new Set(presetListOf(tree).map((p) => p.name.toLowerCase()));
    let name = snap.name;
    for (let n = 2; taken.has(name.toLowerCase()); n++) name = `${snap.name.slice(0, 32 - ` ${n}`.length).trimEnd()} ${n}`;
    let stored = false;
    await h.exclusive(async () => {
      try { h.applyChanges(await api.storePreset(name, slot, true)); h.markStored(); stored = true; } catch (e) { h.setWriteError(e instanceof Error ? e.message : String(e)); }
    });
    if (!stored) return false;
    const ok = await this.applySnapshot(snap);
    if (ok) await h.savePreset();
    h.setNotice(ok ? t(h.dirty() ? "editor.undo.createdFromSnapUnsaved" : "editor.undo.createdFromSnap", { name }) : h.notice());
    return ok;
  }
}
