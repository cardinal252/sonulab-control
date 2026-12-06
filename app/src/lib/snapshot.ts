// Preset snapshots: a plain-data copy of one preset's sound (every editable parameter under `root\app`, the
// signal chain and the chosen models), used for the offline library, file export/import, diffing and A/B.
// Pure functions over the node tree: nothing here talks to the pedal. Applying a snapshot is planned here
// (`planApply`) and carried out by the store through the same checked writes as any other edit.
import { Tree, isEditable, isModelPicker, modelOptions, validateWrite, type Node } from "./model";
import { ROUTER, validateRouter } from "./chain";
import { blockName } from "./blocks";

export const SNAPSHOT_FORMAT = "stompstation-preset";
export const SNAPSHOT_VERSION = 1;
/** A file larger than this is refused before it is parsed (a real snapshot is a few tens of KB). */
export const MAX_SNAPSHOT_BYTES = 1_000_000;

export interface Snapshot {
  format: typeof SNAPSHOT_FORMAT;
  version: typeof SNAPSHOT_VERSION;
  /** The preset's name when captured. */
  name: string;
  /** ISO time of capture. */
  created: string;
  /** Firmware version it was captured on (information only). */
  firmware: string;
  /** `root\app\router` as the pedal holds it. */
  router: unknown;
  /** Float and enum parameters by path. */
  values: Record<string, number | string>;
  /** Model/IR pickers by path (the chosen name; "" for none). */
  models: Record<string, string>;
}

const APP = "root\\app\\";
/** The preset slot, the chain and the controllers are handled separately or never written as plain values. */
const skipPath = (path: string) => path === "root\\app\\preset" || path === ROUTER || /\\ctl\d+\\/i.test(path) || /\\ctl\d+$/i.test(path);
/** Not part of a preset's sound: global volume and tempo live under `root\app\output` but belong to the device. */
const globalPath = (path: string) => path === "root\\app\\output\\vol" || path === "root\\app\\output\\tempo_bpm";

/** Whether a node's value belongs in a snapshot as a plain value. */
export const isSnapshotValue = (n: Node) => n.path.startsWith(APP) && isEditable(n) && !skipPath(n.path) && !globalPath(n.path);

export function captureSnapshot(tree: Tree, opts: { name: string; firmware?: string; now?: Date }): Snapshot {
  const values: Record<string, number | string> = {};
  const models: Record<string, string> = {};
  for (const n of tree.nodes.values()) {
    if (!n.path.startsWith(APP) || skipPath(n.path) || globalPath(n.path)) continue;
    if (isSnapshotValue(n)) {
      if (typeof n.value === "number" || typeof n.value === "string") values[n.path] = n.value;
    } else if (isModelPicker(n) && typeof n.value === "string") models[n.path] = n.value;
  }
  return {
    format: SNAPSHOT_FORMAT,
    version: SNAPSHOT_VERSION,
    name: opts.name,
    created: (opts.now ?? new Date()).toISOString(),
    firmware: opts.firmware ?? "",
    router: structuredClone(tree.get(ROUTER)?.value ?? null),
    values,
    models,
  };
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** Parse and validate the text of a snapshot file. Throws a readable error for anything that is not a snapshot of this version. */
export function parseSnapshot(text: string): Snapshot {
  if (text.length > MAX_SNAPSHOT_BYTES) throw new Error("That file is too large to be a preset snapshot.");
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { throw new Error("That file is not a preset snapshot (it is not valid JSON)."); }
  if (!isObj(raw) || raw.format !== SNAPSHOT_FORMAT) throw new Error("That file is not a preset snapshot.");
  if (raw.version !== SNAPSHOT_VERSION) throw new Error(`That snapshot is version ${String(raw.version)}; this app reads version ${SNAPSHOT_VERSION}.`);
  const name = typeof raw.name === "string" ? raw.name.trim() : "";
  if (!name || name.length > 32) throw new Error("The snapshot has no valid preset name (1 to 32 characters).");
  if (!isObj(raw.values) || !isObj(raw.models)) throw new Error("The snapshot is missing its values.");
  const values: Record<string, number | string> = {};
  for (const [p, v] of Object.entries(raw.values)) {
    if (!p.startsWith(APP) || p.length > 200) throw new Error(`Unexpected path in snapshot: ${p.slice(0, 60)}`);
    if (typeof v === "number" ? !Number.isFinite(v) : typeof v !== "string") throw new Error(`Bad value for ${p}`);
    values[p] = v as number | string;
  }
  const models: Record<string, string> = {};
  for (const [p, v] of Object.entries(raw.models)) {
    if (!p.startsWith(APP) || p.length > 200 || typeof v !== "string" || v.length > 200) throw new Error(`Bad model entry for ${p.slice(0, 60)}`);
    models[p] = v;
  }
  const router = raw.router;
  if (router !== null && !(Array.isArray(router) && router.length === 1 && Array.isArray(router[0]) && router[0].every((e) => typeof e === "string"))) throw new Error("The snapshot's signal chain is not valid.");
  return {
    format: SNAPSHOT_FORMAT,
    version: SNAPSHOT_VERSION,
    name,
    created: typeof raw.created === "string" ? raw.created.slice(0, 40) : "",
    firmware: typeof raw.firmware === "string" ? raw.firmware.slice(0, 40) : "",
    router,
    values,
    models,
  };
}

export const serializeSnapshot = (s: Snapshot) => JSON.stringify(s, null, 2) + "\n";

/** A safe file name for a snapshot ("Brit Lead - HP42" -> "Brit Lead - HP42.stomppreset.json"). */
export function snapshotFileName(name: string): string {
  const base = name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_").replace(/^\.+/, "").trim().slice(0, 60) || "preset";
  return `${base}.stomppreset.json`;
}

export interface DiffRow { path: string; label: string; a: unknown; b: unknown }
export interface SnapshotDiff { rows: DiffRow[]; chainChanged: boolean; models: DiffRow[] }

/** A readable "Block · Parameter" label for a path, using the tree's own descriptions when the node exists. */
export function pathLabel(tree: Tree | null, path: string): string {
  const n = tree?.get(path);
  if (!tree || !n) return path.replace(/^root\\app\\/, "").replace(/\\/g, " · ");
  const parent = path.slice(0, path.lastIndexOf("\\"));
  return tree.get(parent) ? `${blockName(tree, parent)} · ${n.desc}` : n.desc;
}

const same = (a: unknown, b: unknown) => (typeof a === "number" && typeof b === "number" ? Math.abs(a - b) < 1e-9 : a === b);

/** What differs between two snapshots (values and models present in both or either; a path missing on one side shows as undefined). */
export function diffSnapshots(a: Snapshot, b: Snapshot, tree: Tree | null = null): SnapshotDiff {
  const rows: DiffRow[] = [];
  for (const p of new Set([...Object.keys(a.values), ...Object.keys(b.values)])) {
    if (!same(a.values[p], b.values[p])) rows.push({ path: p, label: pathLabel(tree, p), a: a.values[p], b: b.values[p] });
  }
  const models: DiffRow[] = [];
  for (const p of new Set([...Object.keys(a.models), ...Object.keys(b.models)])) {
    if (a.models[p] !== b.models[p]) models.push({ path: p, label: pathLabel(tree, p), a: a.models[p], b: b.models[p] });
  }
  rows.sort((x, y) => x.label.localeCompare(y.label));
  models.sort((x, y) => x.label.localeCompare(y.label));
  return { rows, models, chainChanged: JSON.stringify(a.router) !== JSON.stringify(b.router) };
}

export interface ApplyPlan {
  /** Plain value writes, in the order they should be sent. */
  writes: { path: string; value: number | string }[];
  /** Model/IR choices to make. */
  models: { path: string; value: string }[];
  /** The chain to write first (so blocks exist before their parameters are set), or null when it already matches. */
  router: unknown | null;
  /** Things in the snapshot that cannot be applied here, with the reason. */
  skipped: { path: string; why: string }[];
}

/**
 * Work out what applying `snap` to the tree in front of us would write: only what differs, only what this pedal
 * accepts (unknown paths, out-of-range values, models the pedal does not hold are skipped and listed).
 */
export function planApply(tree: Tree, snap: Snapshot): ApplyPlan {
  const plan: ApplyPlan = { writes: [], models: [], router: null, skipped: [] };
  if (snap.router !== null) {
    try {
      const v = validateRouter(tree, snap.router);
      if (JSON.stringify(v) !== JSON.stringify(tree.get(ROUTER)?.value)) plan.router = v;
    } catch (e) {
      plan.skipped.push({ path: ROUTER, why: e instanceof Error ? e.message : String(e) });
    }
  }
  for (const [path, value] of Object.entries(snap.values)) {
    try {
      const v = validateWrite(tree, path, value) as number | string;
      if (!same(tree.get(path)!.value, v)) plan.writes.push({ path, value: v });
    } catch (e) {
      plan.skipped.push({ path, why: e instanceof Error ? e.message.replace(`${path}: `, "") : String(e) });
    }
  }
  for (const [path, value] of Object.entries(snap.models)) {
    const n = tree.get(path);
    if (!n || !isModelPicker(n)) { plan.skipped.push({ path, why: "this pedal has no such model slot" }); continue; }
    if (value !== "" && !modelOptions(tree, n).includes(value)) { plan.skipped.push({ path, why: `the pedal does not hold “${value}”` }); continue; }
    if (n.value !== value) plan.models.push({ path, value });
  }
  return plan;
}

/** Names of the models and IRs a snapshot uses that the pedal does not hold (what to upload before applying it). */
export const missingModels = (tree: Tree, snap: Snapshot): { path: string; name: string }[] =>
  Object.entries(snap.models).flatMap(([path, name]) => {
    const n = tree.get(path);
    return name && n && isModelPicker(n) && !modelOptions(tree, n).includes(name) ? [{ path, name }] : [];
  });
