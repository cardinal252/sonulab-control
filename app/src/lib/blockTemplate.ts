// Effect templates: one block's settings (say a delay) kept on this computer and recalled onto the same kind of
// block in any preset, or placed in the chain as a new block. Pure functions over the node tree: nothing here
// talks to the pedal. A recall is planned as a snapshot of absolute paths (`planApply`) and carried out by the
// store through the same checked writes as any other edit.
import { Tree, isModelPicker, type Node } from "./model";
import { isSnapshotValue, planApply, SNAPSHOT_FORMAT, SNAPSHOT_VERSION, type ApplyPlan, type Snapshot } from "./snapshot";
import { blockName } from "./blocks";
import { getPref, setPref } from "./prefs";

export const TEMPLATE_FORMAT = "stompstation-effect";
export const TEMPLATE_VERSION = 1;
export const MAX_TEMPLATE_BYTES = 200_000;
/** A template is a few hundred bytes to a few KB; the cap keeps the browser's per-origin quota safe. */
export const MAX_TEMPLATES = 100;

export interface BlockTemplate {
  format: typeof TEMPLATE_FORMAT;
  version: typeof TEMPLATE_VERSION;
  /** 1 to 32 characters. */
  name: string;
  /** The device's block `desc` ("Delay Engine"): every instance sharing it (Delay and Delay 2) can take the template. */
  kind: string;
  /** What the block was called on screen when captured ("Delay", "Chorus"), for display. */
  label: string;
  created: string;
  firmware: string;
  /** Float and enum parameters by path relative to the block (`dlytime\rawdata`). */
  values: Record<string, number | string>;
  /** Model/IR pickers by relative path. */
  models: Record<string, string>;
}

/** The block's own power switch: left out unless asked for, so recalling a delay does not switch the target off or on. */
const POWER = "on_off";

/** A template's saved `rel` path goes under `target` (never accepts `..`-style or absolute input). */
const relOk = (rel: string) => rel.length > 0 && rel.length <= 160 && !rel.startsWith("root\\") && !rel.includes("..") && !rel.startsWith("\\") && !rel.endsWith("\\");

/** The block `path` ("root\app\delay") belongs to, or null when it is not a block. */
export const blockKind = (tree: Tree, path: string): string | null => {
  const n = tree.get(path);
  return n && n.itemType === "block" ? n.desc : null;
};

export function captureTemplate(tree: Tree, path: string, opts: { name: string; includePower?: boolean; firmware?: string; now?: Date }): BlockTemplate {
  const kind = blockKind(tree, path);
  if (!kind) throw new Error("That is not an effect block.");
  const values: Record<string, number | string> = {};
  const models: Record<string, string> = {};
  const prefix = `${path}\\`;
  for (const n of tree.nodes.values() as Iterable<Node>) {
    if (!n.path.startsWith(prefix)) continue;
    const rel = n.path.slice(prefix.length);
    if (isSnapshotValue(n)) {
      if (rel === POWER && !opts.includePower) continue;
      if (typeof n.value === "number" || typeof n.value === "string") values[rel] = n.value;
    } else if (isModelPicker(n) && typeof n.value === "string") models[rel] = n.value;
  }
  return {
    format: TEMPLATE_FORMAT, version: TEMPLATE_VERSION,
    name: opts.name.trim().slice(0, 32), kind, label: blockName(tree, path),
    created: (opts.now ?? new Date()).toISOString(), firmware: opts.firmware ?? "", values, models,
  };
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

export function parseTemplate(text: string): BlockTemplate {
  if (text.length > MAX_TEMPLATE_BYTES) throw new Error("That file is too large to be an effect template.");
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { throw new Error("That file is not an effect template (it is not valid JSON)."); }
  if (!isObj(raw) || raw.format !== TEMPLATE_FORMAT) throw new Error("That file is not an effect template.");
  if (raw.version !== TEMPLATE_VERSION) throw new Error(`That template is version ${String(raw.version)}; this app reads version ${TEMPLATE_VERSION}.`);
  const name = typeof raw.name === "string" ? raw.name.trim() : "";
  if (!name || name.length > 32) throw new Error("The template has no valid name (1 to 32 characters).");
  const kind = typeof raw.kind === "string" ? raw.kind.trim() : "";
  if (!kind || kind.length > 60) throw new Error("The template does not say which effect it is for.");
  if (!isObj(raw.values) || !isObj(raw.models)) throw new Error("The template is missing its values.");
  const values: Record<string, number | string> = {};
  for (const [p, v] of Object.entries(raw.values)) {
    if (!relOk(p)) throw new Error(`Unexpected path in template: ${p.slice(0, 60)}`);
    if (typeof v === "number" ? !Number.isFinite(v) : typeof v !== "string") throw new Error(`Bad value for ${p.slice(0, 60)}`);
    values[p] = v as number | string;
  }
  const models: Record<string, string> = {};
  for (const [p, v] of Object.entries(raw.models)) {
    if (!relOk(p) || typeof v !== "string" || v.length > 200) throw new Error(`Bad model entry for ${p.slice(0, 60)}`);
    models[p] = v;
  }
  return {
    format: TEMPLATE_FORMAT, version: TEMPLATE_VERSION, name, kind,
    label: typeof raw.label === "string" ? raw.label.slice(0, 40) : kind,
    created: typeof raw.created === "string" ? raw.created.slice(0, 40) : "",
    firmware: typeof raw.firmware === "string" ? raw.firmware.slice(0, 40) : "",
    values, models,
  };
}
export const serializeTemplate = (t: BlockTemplate) => JSON.stringify(t, null, 2) + "\n";

/** A safe file name ("Slapback" -> "Slapback.stompeffect.json"). */
export function templateFileName(name: string): string {
  const base = name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_").replace(/^\.+/, "").trim().slice(0, 60) || "effect";
  return `${base}.stompeffect.json`;
}

/**
 * What recalling `t` onto the block at `target` would write: only what differs, and only what this pedal accepts
 * (unknown paths, out-of-range values and models the pedal does not hold come back as skipped). Throws when the
 * target is not the same kind of block.
 */
export function planRecall(tree: Tree, t: BlockTemplate, target: string): ApplyPlan {
  const kind = blockKind(tree, target);
  if (!kind) throw new Error("That is not an effect block.");
  if (kind !== t.kind) throw new Error(`“${t.name}” is for a ${t.label}, not a ${blockName(tree, target)}.`);
  const abs = (rel: string) => `${target}\\${rel}`;
  const snap: Snapshot = {
    format: SNAPSHOT_FORMAT, version: SNAPSHOT_VERSION, name: t.name, created: t.created, firmware: t.firmware, router: null,
    values: Object.fromEntries(Object.entries(t.values).map(([r, v]) => [abs(r), v])),
    models: Object.fromEntries(Object.entries(t.models).map(([r, v]) => [abs(r), v])),
  };
  return planApply(tree, snap);
}

/** Templates that can go onto blocks of this kind. */
export const templatesFor = (items: TemplateEntry[], kind: string | null) => items.filter((e) => e.template.kind === kind);

// ---- Storage (this computer only; never sent anywhere) ----
export interface TemplateEntry { id: string; template: BlockTemplate; added: string }
const KEY = "stomp.templates";
const newId = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;

export function loadTemplates(): TemplateEntry[] {
  try {
    const raw = JSON.parse(getPref(KEY) ?? "[]");
    if (!Array.isArray(raw)) return [];
    return raw.flatMap((e: any) => {
      try {
        if (typeof e?.id !== "string") return [];
        return [{ id: e.id, template: parseTemplate(JSON.stringify(e.template)), added: typeof e.added === "string" ? e.added : "" }];
      } catch { return []; }
    });
  } catch { return []; }
}
/** Returns false when the browser refused the write (storage full). */
export const saveTemplates = (items: TemplateEntry[]): boolean => setPref(KEY, JSON.stringify(items.map((e) => ({ id: e.id, template: e.template, added: e.added }))));

/** Add a template (newest first). A full store is an error the caller shows, never a silent drop. */
export function addTemplate(items: TemplateEntry[], template: BlockTemplate, now = new Date()): { items: TemplateEntry[]; entry: TemplateEntry } {
  if (items.length >= MAX_TEMPLATES) throw new Error(`You can keep ${MAX_TEMPLATES} effect templates; delete some first, or keep the rest as files.`);
  const entry: TemplateEntry = { id: newId(), template, added: now.toISOString() };
  return { items: [entry, ...items], entry };
}

/** A name not used by another template of the same kind (case-insensitive): "Slapback" -> "Slapback 2". */
export function uniqueTemplateName(items: TemplateEntry[], kind: string, name: string): string {
  const taken = new Set(items.filter((e) => e.template.kind === kind).map((e) => e.template.name.toLowerCase()));
  let out = name.trim().slice(0, 32);
  for (let n = 2; taken.has(out.toLowerCase()); n++) out = `${name.trim().slice(0, 32 - ` ${n}`.length).trimEnd()} ${n}`;
  return out;
}
