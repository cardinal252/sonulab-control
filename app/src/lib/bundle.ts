// One portable backup file: the pedal's presets (optional), the editor-side library, setlists with their notes and
// PDFs, MIDI bridge rules, model and IR notes and effect templates, plus a manifest that says what is in it and what
// is not. Each section is the content of the file the app already writes for that thing (a backup, a setlist file, a
// bridge rules file, an effect file), so the old exports stay valid and are validated by the same parsers.
//
// Nothing here talks to the pedal. `restoreBundle` is the only place a restore is worked out: the preview is that
// function's result before anything is stored, so what is shown is what will happen. Restoring is additive: nothing
// already here is replaced, and preset sounds only ever become Library snapshots (writing a snapshot to a pedal is a
// separate, policy-gated step).
import { MAX_ENTRIES, newId, parseBackup, serializeBackup, type Backup, type LibraryEntry, type ModelNote, type Setlist } from "./library";
import { MAX_TEMPLATES, parseTemplate, serializeTemplate, uniqueTemplateName, type BlockTemplate, type TemplateEntry } from "./blockTemplate";
import { SETLIST_MAX_BYTES, mergeBridgeRules, parseBridgeRules, parseSetlistsWithPdfs, serializeBridgeRules, serializeSetlists, type IncomingPdf } from "./transfer";
import { missingModels, type Snapshot } from "./snapshot";
import { presetList, type Tree } from "./model";
import type { BridgeRule } from "./prefs";
import type { SetlistItem } from "./library";

export const BUNDLE_FORMAT = "stompstation-bundle";
export const BUNDLE_VERSION = 1;
/** Same ceiling as a setlist file with PDFs in it (the desktop save limit). */
export const BUNDLE_MAX_BYTES = SETLIST_MAX_BYTES;

export type SectionId = "presets" | "library" | "setlists" | "bridge" | "modelNotes" | "templates";
export const SECTION_LABELS: Record<SectionId, string> = {
  presets: "Pedal presets",
  library: "Library snapshots",
  setlists: "Setlists, notes and PDFs",
  bridge: "MIDI bridge rules",
  modelNotes: "Model and IR notes",
  templates: "Effect templates",
};
const ORDER: SectionId[] = ["presets", "library", "setlists", "bridge", "modelNotes", "templates"];

export interface ManifestSection { id: SectionId; label: string; included: boolean; count: number; detail: string }
export interface ManifestOmission { what: string; why: string }
export interface Manifest { sections: ManifestSection[]; notIncluded: ManifestOmission[] }

/** What the app keeps off the file on purpose or cannot export yet. Stated in every bundle so a reader never has to guess. */
export const NOT_INCLUDED: ManifestOmission[] = [
  { what: "Firmware controller mappings and F1–F4 pages", why: "the pedal does not expose them in a form this app can read yet (docs/protocol.md), so there is nothing to export" },
  { what: "MIDI port names", why: "they differ from computer to computer; bridge rules are kept, the port is chosen again on the new device" },
  { what: "Wi-Fi details, licence key and device id", why: "private to the pedal; never written to a file" },
  { what: "Unsaved edits on the pedal", why: "only saved presets are read" },
  { what: "Models and IRs themselves", why: "only your tags and notes about them travel; the files stay in the models library or on the pedal" },
  { what: "Appearance and layout settings", why: "they belong to this device" },
];

/** What goes in: the data of each section, already in the app's own types. `pdfs` maps a PDF id to its base64 text. */
export interface BundleInput {
  created?: Date;
  device: string;
  firmware: string;
  /** Every pedal preset as read from the pedal, or null when the pedal was not read for this file. */
  presets: Snapshot[] | null;
  library: LibraryEntry[];
  setlists: Setlist[];
  pdfs?: Map<string, string>;
  bridgeRules: BridgeRule[];
  modelNotes: Record<string, ModelNote>;
  templates: TemplateEntry[];
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function buildManifest(i: BundleInput, pdfCount: number): Manifest {
  const noteCount = Object.keys(i.modelNotes).length;
  const row = (id: SectionId, count: number, detail: string, included = count > 0): ManifestSection => ({ id, label: SECTION_LABELS[id], included, count, detail });
  return {
    sections: [
      i.presets === null
        ? row("presets", 0, "not read for this file (tick “include every pedal preset” to read the pedal)", false)
        : row("presets", i.presets.length, plural(i.presets.length, "preset") + (i.device ? ` read from ${i.device}` : "")),
      row("library", i.library.length, plural(i.library.length, "snapshot") + " with notes"),
      row("setlists", i.setlists.length, `${plural(i.setlists.length, "setlist")}, ${plural(i.setlists.reduce((n, l) => n + l.items.length, 0), "song")}, ${plural(pdfCount, "PDF")}; kept for ${i.device || "this pedal"}, matched by preset name`),
      row("bridge", i.bridgeRules.length, plural(i.bridgeRules.length, "rule")),
      row("modelNotes", noteCount, plural(noteCount, "note"), noteCount > 0),
      row("templates", i.templates.length, plural(i.templates.length, "template")),
    ],
    notIncluded: NOT_INCLUDED,
  };
}

export const bundleFileName = (now = new Date()) => `StompStation setup ${now.toISOString().slice(0, 10)}.stompbundle.json`;

/** The text of the bundle file. */
export function serializeBundle(i: BundleInput): string {
  const created = (i.created ?? new Date()).toISOString();
  const pdfs = i.pdfs ?? new Map<string, string>();
  const pdfCount = new Set(i.setlists.flatMap((l) => l.items.flatMap((s) => (s.pdf && pdfs.has(s.pdf.id) ? [s.pdf.id] : [])))).size;
  const section = (text: string) => JSON.parse(text) as unknown;
  const backup: Backup | null = i.presets === null ? null : { format: "stompstation-backup", version: 1, created, device: i.device, firmware: i.firmware, presets: i.presets };
  const bundle = {
    format: BUNDLE_FORMAT,
    version: BUNDLE_VERSION,
    created,
    device: i.device,
    firmware: i.firmware,
    manifest: buildManifest(i, pdfCount),
    presets: backup ? section(serializeBackup(backup)) : null,
    library: i.library.map((e) => ({ snapshot: e.snapshot, note: e.note, added: e.added })),
    setlists: i.setlists.length ? section(serializeSetlists(i.setlists, pdfs)) : null,
    bridgeRules: i.bridgeRules.length ? section(serializeBridgeRules(i.bridgeRules)) : null,
    modelNotes: i.modelNotes,
    templates: i.templates.map((t) => section(serializeTemplate(t.template))),
  };
  return JSON.stringify(bundle, null, 2) + "\n";
}

/** A bundle read back: each section validated by its own parser. A section that fails is left empty with its problem listed. */
export interface ParsedBundle {
  created: string;
  device: string;
  firmware: string;
  manifest: Manifest;
  presets: Snapshot[];
  library: { snapshot: Snapshot; note: string; added: string }[];
  setlists: Setlist[];
  pdfs: Map<SetlistItem, IncomingPdf>;
  bridgeRules: BridgeRule[];
  modelNotes: Record<string, ModelNote>;
  templates: BlockTemplate[];
  /** Sections that could not be read, with the reason. */
  problems: { id: SectionId; why: string }[];
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const why = (e: unknown) => (e instanceof Error ? e.message : String(e));
const str = (v: unknown, max: number) => (typeof v === "string" ? v.slice(0, max) : "");

function readManifest(raw: unknown): Manifest {
  const sections: ManifestSection[] = [];
  if (isObj(raw) && Array.isArray(raw.sections)) {
    for (const s of raw.sections) {
      if (!isObj(s) || !ORDER.includes(s.id as SectionId)) continue;
      sections.push({ id: s.id as SectionId, label: SECTION_LABELS[s.id as SectionId], included: s.included === true, count: Number.isFinite(s.count) ? Math.max(0, Number(s.count)) : 0, detail: str(s.detail, 300) });
    }
  }
  const omitted = isObj(raw) && Array.isArray(raw.notIncluded)
    ? raw.notIncluded.flatMap((o) => (isObj(o) && typeof o.what === "string" ? [{ what: str(o.what, 120), why: str(o.why, 300) }] : []))
    : [];
  return { sections, notIncluded: omitted };
}

/** Parse and validate a bundle file. Throws a readable error when it is not a bundle of this version; damaged sections become `problems`. */
export function parseBundle(text: string): ParsedBundle {
  if (text.length > BUNDLE_MAX_BYTES) throw new Error("That file is too large to be a backup bundle.");
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { throw new Error("That is not a backup bundle (it is not valid JSON)."); }
  if (!isObj(raw) || raw.format !== BUNDLE_FORMAT) throw new Error("That is not a backup bundle.");
  if (raw.version !== BUNDLE_VERSION) throw new Error(`That bundle is version ${String(raw.version)}; this app reads version ${BUNDLE_VERSION}. Update the app to read it.`);
  const out: ParsedBundle = {
    created: str(raw.created, 40), device: str(raw.device, 80), firmware: str(raw.firmware, 40),
    manifest: readManifest(raw.manifest),
    presets: [], library: [], setlists: [], pdfs: new Map(), bridgeRules: [], modelNotes: {}, templates: [], problems: [],
  };
  const attempt = (id: SectionId, f: () => void) => { try { f(); } catch (e) { out.problems.push({ id, why: why(e) }); } };
  const json = (v: unknown) => JSON.stringify(v);

  if (raw.presets != null) attempt("presets", () => { out.presets = parseBackup(json(raw.presets)).presets; });
  if (raw.library != null) attempt("library", () => {
    if (!Array.isArray(raw.library) || raw.library.length > MAX_ENTRIES) throw new Error(`The library section is not a list of up to ${MAX_ENTRIES} snapshots.`);
    out.library = raw.library.map((e) => {
      const o = isObj(e) ? e : {};
      const snapshot = parseBackup(json({ format: "stompstation-backup", version: 1, presets: [o.snapshot] })).presets[0];
      return { snapshot, note: str(o.note, 500), added: str(o.added, 40) };
    });
  });
  if (raw.setlists != null) attempt("setlists", () => { const r = parseSetlistsWithPdfs(json(raw.setlists)); out.setlists = r.lists; out.pdfs = r.pdfs; });
  if (raw.bridgeRules != null) attempt("bridge", () => { out.bridgeRules = parseBridgeRules(json(raw.bridgeRules)); });
  if (raw.modelNotes != null) attempt("modelNotes", () => {
    if (!isObj(raw.modelNotes)) throw new Error("The model notes section is not an object.");
    for (const [id, v] of Object.entries(raw.modelNotes).slice(0, 2000)) {
      if (!isObj(v) || id.length > 200) continue;
      out.modelNotes[id] = {
        tags: Array.isArray(v.tags) ? v.tags.filter((t): t is string => typeof t === "string").map((t) => t.slice(0, 24)).slice(0, 12) : [],
        note: str(v.note, 300),
        ...(typeof v.sentAs === "string" ? { sentAs: v.sentAs.slice(0, 200) } : {}),
      };
    }
  });
  if (raw.templates != null) attempt("templates", () => {
    if (!Array.isArray(raw.templates) || raw.templates.length > MAX_TEMPLATES) throw new Error(`The templates section is not a list of up to ${MAX_TEMPLATES} templates.`);
    out.templates = raw.templates.map((t) => parseTemplate(json(t)));
  });
  return out;
}

// ---- Restore ----

/** What this editor holds now, and (when a pedal is connected) its tree, so targets and names can be checked. */
export interface RestoreState {
  tree: Tree | null;
  library: LibraryEntry[];
  setlists: Setlist[];
  bridgeRules: BridgeRule[];
  modelNotes: Record<string, ModelNote>;
  templates: TemplateEntry[];
}

export interface SectionReport {
  id: SectionId;
  label: string;
  /** In the file. */
  inFile: number;
  /** Would be added. */
  add: number;
  /** Already here, or does not fit; left alone. */
  skip: number;
  /** Things to look at: names the pedal lacks, rule targets that do not exist, missing models, a full library. */
  warnings: string[];
}

export interface RestoreResult {
  /** The state after restoring the chosen sections (the input state, untouched, when none are chosen). */
  state: Omit<RestoreState, "tree">;
  /** PDFs that arrive with the added setlists, to be stored by the caller. */
  pdfs: Map<SetlistItem, IncomingPdf>;
  report: SectionReport[];
  /** Pedal presets in the file that share a name with one already on the connected pedal (they become snapshots; the pedal is not touched). */
  sameNameAsPedal: string[];
}

const snapKey = (s: Snapshot) => JSON.stringify([s.name, s.router, s.values, s.models]);
const listKey = (l: Setlist) => JSON.stringify([l.name, l.items.map((i) => [i.preset, i.song, i.note])]);
const templateKey = (t: BlockTemplate) => JSON.stringify([t.kind, t.name, t.values, t.models]);
const sample = (names: string[], n = 5) => names.slice(0, n).join(", ") + (names.length > n ? `, and ${names.length - n} more` : "");

/**
 * Work out what restoring `bundle` into `have` does for the `chosen` sections, without storing anything. Additive only:
 * existing library entries, setlists, rules, notes and templates are kept as they are. Pedal presets and library
 * snapshots both land in the Library as snapshots (a preset is never written to the pedal here). New setlists get fresh
 * ids. Names and targets are checked against the connected pedal when there is one.
 */
export function restoreBundle(bundle: ParsedBundle, have: RestoreState, chosen: ReadonlySet<SectionId> = new Set(ORDER)): RestoreResult {
  const { tree } = have;
  const next = { library: have.library, setlists: have.setlists, bridgeRules: have.bridgeRules, modelNotes: have.modelNotes, templates: have.templates };
  const report: SectionReport[] = [];
  const pdfs = new Map<SetlistItem, IncomingPdf>();
  const pedalNames = tree ? new Set(presetList(tree).map((p) => p.name)) : null;
  const sameNameAsPedal: string[] = [];
  const noPedal = "No pedal is connected, so names and targets could not be checked.";
  const rep = (id: SectionId, inFile: number): SectionReport => { const r = { id, label: SECTION_LABELS[id], inFile, add: 0, skip: 0, warnings: [] as string[] }; report.push(r); return r; };
  const problem = (id: SectionId) => bundle.problems.find((p) => p.id === id)?.why;

  // Presets and library snapshots share the Library's room.
  const seen = new Set(have.library.map((e) => snapKey(e.snapshot)));
  const addSnapshots = (r: SectionReport, items: { snapshot: Snapshot; note: string; added: string }[]) => {
    const added: LibraryEntry[] = [];
    let full = 0;
    for (const it of items) {
      const k = snapKey(it.snapshot);
      if (seen.has(k)) { r.skip++; continue; }
      if (next.library.length + added.length >= MAX_ENTRIES) { full++; r.skip++; continue; }
      seen.add(k);
      added.push({ id: newId(), snapshot: it.snapshot, note: it.note, added: it.added });
      r.add++;
    }
    if (full) r.warnings.push(`${plural(full, "snapshot")} did not fit: the Library holds ${MAX_ENTRIES}. Delete some first, then restore again.`);
    if (tree) {
      const lacking = [...new Set(added.flatMap((e) => missingModels(tree, e.snapshot).map((m) => m.name)))];
      if (lacking.length) r.warnings.push(`Uses ${plural(lacking.length, "model or IR", "models or IRs")} this pedal does not hold (${sample(lacking)}); those choices are skipped when a snapshot is applied.`);
    }
    next.library = [...added, ...next.library];
  };

  const pr = rep("presets", bundle.presets.length);
  if (problem("presets")) pr.warnings.push(`Could not be read: ${problem("presets")}`);
  else if (chosen.has("presets") && bundle.presets.length) {
    for (const s of bundle.presets) if (pedalNames?.has(s.name)) sameNameAsPedal.push(s.name);
    addSnapshots(pr, bundle.presets.map((snapshot) => ({ snapshot, note: "", added: bundle.created })));
    if (sameNameAsPedal.length) pr.warnings.push(`${plural(sameNameAsPedal.length, "preset")} share a name with one on this pedal (${sample(sameNameAsPedal)}). They are kept as Library snapshots; the pedal's presets are not changed.`);
    pr.warnings.push("Presets become Library snapshots. Apply one to a preset, or create a preset from it, from the Library.");
  }
  const lr = rep("library", bundle.library.length);
  if (problem("library")) lr.warnings.push(`Could not be read: ${problem("library")}`);
  else if (chosen.has("library") && bundle.library.length) addSnapshots(lr, bundle.library);

  const sr = rep("setlists", bundle.setlists.length);
  if (problem("setlists")) sr.warnings.push(`Could not be read: ${problem("setlists")}`);
  else if (chosen.has("setlists") && bundle.setlists.length) {
    const haveKeys = new Set(have.setlists.map(listKey));
    const adds: Setlist[] = [];
    for (const l of bundle.setlists) {
      if (haveKeys.has(listKey(l)) || next.setlists.length + adds.length >= 50) { sr.skip++; continue; }
      haveKeys.add(listKey(l));
      adds.push(l);
      for (const i of l.items) { const p = bundle.pdfs.get(i); if (p) pdfs.set(i, p); }
    }
    sr.add = adds.length;
    next.setlists = [...next.setlists, ...adds];
    const songs = adds.flatMap((l) => l.items);
    if (pedalNames) {
      const absent = [...new Set(songs.map((s) => s.preset).filter((n) => !pedalNames.has(n)))];
      if (absent.length) sr.warnings.push(`${plural(absent.length, "preset name")} in these setlists ${absent.length === 1 ? "is" : "are"} not on this pedal (${sample(absent)}); Live skips ${absent.length === 1 ? "it" : "them"}. Restore the presets, or rename the songs' presets.`);
    } else if (songs.length) sr.warnings.push(noPedal);
    if (bundle.setlists.length > adds.length + sr.skip) sr.warnings.push("Some setlists did not fit: a device holds 50.");
    if (pdfs.size) sr.warnings.push(`${plural(pdfs.size, "PDF")} will be kept on this device only.`);
  }

  const br = rep("bridge", bundle.bridgeRules.length);
  if (problem("bridge")) br.warnings.push(`Could not be read: ${problem("bridge")}`);
  else if (chosen.has("bridge") && bundle.bridgeRules.length) {
    const m = mergeBridgeRules(have.bridgeRules, bundle.bridgeRules);
    br.add = m.added;
    br.skip = bundle.bridgeRules.length - m.added;
    next.bridgeRules = m.rules;
    const added = m.rules.slice(have.bridgeRules.length);
    if (tree) {
      const gone = [...new Set(added.map((r) => r.target).filter((t) => t && !tree.get(t)))];
      if (gone.length) br.warnings.push(`${plural(gone.length, "rule")} point${gone.length === 1 ? "s" : ""} at a parameter this pedal does not have (${sample(gone.map((g) => g.replace(/^root\\app\\/, "").replace(/\\/g, " › ")), 3)}). They stay in the list and do nothing until you pick a new parameter.`);
    } else if (added.length) br.warnings.push(noPedal);
    br.warnings.push("The MIDI port is not in the file: choose it again on this device.");
  }

  const ids = Object.keys(bundle.modelNotes);
  const mr = rep("modelNotes", ids.length);
  if (problem("modelNotes")) mr.warnings.push(`Could not be read: ${problem("modelNotes")}`);
  else if (chosen.has("modelNotes") && ids.length) {
    const merged = { ...have.modelNotes };
    for (const id of ids) {
      if (merged[id]) { mr.skip++; continue; }
      merged[id] = bundle.modelNotes[id];
      mr.add++;
    }
    if (mr.skip) mr.warnings.push(`${plural(mr.skip, "model")} already ha${mr.skip === 1 ? "s" : "ve"} notes here; yours are kept.`);
    next.modelNotes = merged;
  }

  const tr = rep("templates", bundle.templates.length);
  if (problem("templates")) tr.warnings.push(`Could not be read: ${problem("templates")}`);
  else if (chosen.has("templates") && bundle.templates.length) {
    const seenT = new Set(have.templates.map((e) => templateKey(e.template)));
    const adds: TemplateEntry[] = [];
    let full = 0;
    for (const t of bundle.templates) {
      const k = templateKey(t);
      if (seenT.has(k)) { tr.skip++; continue; }
      if (next.templates.length + adds.length >= MAX_TEMPLATES) { full++; tr.skip++; continue; }
      seenT.add(k);
      const name = uniqueTemplateName([...next.templates, ...adds], t.kind, t.name);
      adds.push({ id: newId(), template: { ...t, name }, added: bundle.created });
      tr.add++;
    }
    if (full) tr.warnings.push(`${plural(full, "template")} did not fit: the limit is ${MAX_TEMPLATES}.`);
    next.templates = [...next.templates, ...adds];
  }

  report.sort((a, b) => ORDER.indexOf(a.id) - ORDER.indexOf(b.id));
  return { state: next, pdfs, report, sameNameAsPedal };
}
