// TONE3000 (tone3000.com) access for browsing and downloading NAM models and IRs. In the desktop
// app these call Rust (sign-in, tokens and downloads stay there); in a plain browser a small
// in-memory demo stands in so the screen can be previewed and tested. See docs/tone3000.md.
import { inTauri } from "./api";
import { t as tr, type MessageKey } from "./i18n.svelte";

export interface T3kUser { username: string | null; display_name: string | null; avatar_url: string | null; url: string | null }
export interface T3kStatus { configured: boolean; signedIn: boolean; user: T3kUser | null; libraryDir: string }
export interface T3kTone {
  id: number; title: string; description: string | null; gear: string; format: string; license: string;
  images: string[] | null; url: string; sizes?: string[]; models_count?: number; downloads_count?: number;
  user: { id: number; username: string; display_name: string | null; avatar_url: string | null; url: string };
}
export interface T3kModel { id: number; name: string; size: string; tone_id: number; architecture?: string | null; model_url?: string }
export interface T3kSelection { tone: T3kTone; models: T3kModel[] }
export interface T3kPage { data: T3kTone[]; page: number; total_pages: number; total: number }
export interface LibraryMeta {
  tone_id: number; model_id: number; title: string; model_name: string; format: string; gear: string | null;
  license: string | null; size: string | null; architecture: string | null; creator: string | null; creator_url: string | null; tone_url: string | null;
}
export interface LibraryItem { id: string; kind: "models" | "irs"; /** One folder level inside the kind ("" = top). */ folder: string; file: string; bytes: number; meta: LibraryMeta | null }
export type ListTab = "favorites" | "created" | "downloaded";
export interface SignInOpts { select: boolean; format?: "nam" | "ir" | ""; architecture?: "1" | "2" | "custom" }

export const GEAR_LABEL: Record<string, MessageKey> = {
  amp: "library.gear.amp", "amp-cab": "library.gear.ampCab", "full-rig": "library.gear.ampCab", pedal: "library.gear.pedal", outboard: "library.gear.outboard", cab: "library.gear.cab", space: "library.gear.space", experimental: "library.gear.experimental",
};
export const gearLabel = (g: string, format?: string) => (format === "ir" ? tr("library.gear.cab") : GEAR_LABEL[g] ? tr(GEAR_LABEL[g]) : g);
export const formatLabel = (f: string) => (f === "nam" ? "NAM" : f === "ir" ? "IR" : f.toUpperCase());
const LICENSES: Record<string, string> = {
  "cc-by": "CC BY", "cc-by-sa": "CC BY-SA", "cc-by-nc": "CC BY-NC", "cc-by-nc-sa": "CC BY-NC-SA", "cc-by-nd": "CC BY-ND", "cc-by-nc-nd": "CC BY-NC-ND", cco: "CC0",
};
export const licenseLabel = (l: string | null | undefined) => (l ? (l === "t3k" ? tr("library.licenseT3k") : LICENSES[l] ?? l) : "");
export const creatorName = (u: { username: string; display_name: string | null }) => u.display_name || u.username;
export const fmtBytes = (n: number) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : n >= 1024 ? `${Math.round(n / 1024)} KB` : `${n} B`);
/** A name the pedal's list can show: plain printable ASCII, at most 32 characters, no edge spaces. */
export const pedalName = (text: string) => text.normalize("NFD").replace(/[^\x20-\x7e]/g, "").replace(/\s+/g, " ").trim().slice(0, 32).trim();
/** Only NAM models and IRs fit the pedal's lists; other TONE3000 formats are shown but cannot be saved. */
export const usable = (format: string) => format === "nam" || format === "ir";

async function invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<T>(cmd, args);
}

// ---- browser demo ---------------------------------------------------------------------------
const demoUser = { id: 1, username: "demo", display_name: null, avatar_url: null, url: "https://www.tone3000.com/" };
const demoTones: T3kTone[] = [
  { id: 1, title: "Plexi Crunch", description: "A 1959-style head, edge of breakup.", gear: "amp-cab", format: "nam", license: "cc-by", images: null, url: "https://www.tone3000.com/tones/1", user: demoUser },
  { id: 2, title: "Tube Screamer", description: "Classic green overdrive, drive at noon.", gear: "pedal", format: "nam", license: "cc-by-nc", images: null, url: "https://www.tone3000.com/tones/2", user: { ...demoUser, id: 2, username: "tubefan", display_name: "Tube Fan" } },
  { id: 3, title: "4x12 Greenback", description: null, gear: "cab", format: "ir", license: "t3k", images: null, url: "https://www.tone3000.com/tones/3", user: demoUser },
];
const demoModels: Record<number, T3kModel[]> = {
  1: [{ id: 11, name: "Standard", size: "standard", tone_id: 1, architecture: "1" }, { id: 12, name: "Feather", size: "feather", tone_id: 1, architecture: "1" }],
  2: [{ id: 21, name: "Drive 5", size: "standard", tone_id: 2, architecture: "1" }],
  3: [{ id: 31, name: "SM57 close", size: "standard", tone_id: 3 }],
};
const demo = { signedIn: false, library: [] as LibraryItem[] };

export async function status(): Promise<T3kStatus> {
  if (inTauri()) {
    const s = await invoke<{ configured: boolean; signed_in: boolean; user: T3kUser | null; library_dir: string }>("tone3000_status");
    return { configured: s.configured, signedIn: s.signed_in, user: s.user && s.user.username ? s.user : null, libraryDir: s.library_dir };
  }
  return { configured: true, signedIn: demo.signedIn, user: demo.signedIn ? { username: "demo", display_name: null, avatar_url: null, url: null } : null, libraryDir: "Demo library (in memory)" };
}

/** Opens the system browser and waits (up to five minutes). Resolves to the picked tone when `select` was set. */
export async function signIn(opts: SignInOpts): Promise<T3kSelection | null> {
  if (inTauri()) return invoke<T3kSelection | null>("tone3000_sign_in", { opts });
  demo.signedIn = true;
  return opts.select ? { tone: demoTones[0], models: demoModels[1] } : null;
}
export async function cancelSignIn(): Promise<void> { if (inTauri()) await invoke("tone3000_cancel_sign_in"); }
export async function signOut(): Promise<void> { if (inTauri()) await invoke("tone3000_sign_out"); else demo.signedIn = false; }

export async function tones(tab: ListTab, query: string, page: number): Promise<T3kPage> {
  if (inTauri()) return invoke<T3kPage>("tone3000_tones", { tab, query, format: null, page });
  const q = query.trim().toLowerCase();
  const rows = demoTones.filter((t) => (tab === "favorites" ? t.id !== 3 : tab === "created" ? t.id === 3 : true) && t.title.toLowerCase().includes(q));
  return { data: rows, page: 1, total_pages: 1, total: rows.length };
}
export async function tone(id: number): Promise<T3kSelection> {
  if (inTauri()) return invoke<T3kSelection>("tone3000_tone", { toneId: id });
  const t = demoTones.find((x) => x.id === id);
  if (!t) throw new Error(tr("library.toneNotFound"));
  return { tone: t, models: demoModels[id] ?? [] };
}
export async function download(toneId: number, modelId: number): Promise<LibraryItem> {
  if (inTauri()) return invoke<LibraryItem>("tone3000_download", { toneId, modelId });
  const t = demoTones.find((x) => x.id === toneId), m = (demoModels[toneId] ?? []).find((x) => x.id === modelId);
  if (!t || !m) throw new Error(tr("library.modelNotInTone"));
  const ir = t.format === "ir";
  const item: LibraryItem = {
    id: `${ir ? "irs" : "models"}/${t.title} - ${m.name} [${m.id}].${ir ? "wav" : "nam"}`, kind: ir ? "irs" : "models", folder: "", file: `${t.title} - ${m.name} [${m.id}].${ir ? "wav" : "nam"}`, bytes: 2_400_000,
    meta: { tone_id: t.id, model_id: m.id, title: t.title, model_name: m.name, format: t.format, gear: t.gear, license: t.license, size: m.size, architecture: m.architecture ?? null, creator: creatorName(t.user), creator_url: t.user.url, tone_url: t.url },
  };
  demo.library = [...demo.library.filter((i) => i.id !== item.id), item];
  return item;
}
export async function library(): Promise<LibraryItem[]> { return inTauri() ? invoke<LibraryItem[]>("tone3000_library") : [...demo.library]; }
export async function deleteLibraryItem(id: string): Promise<void> {
  if (inTauri()) await invoke("tone3000_library_delete", { id });
  else demo.library = demo.library.filter((i) => i.id !== id);
}
/** The browser demo's "copy a model off the pedal": a small stand-in file under "From pedal". */
export function addDemoPedalModel(name: string): LibraryItem {
  let file = `${name}.nam`;
  for (let k = 2; demo.library.some((i) => i.id === `models/From pedal/${file}`); k++) file = `${name} (${k}).nam`;
  const item: LibraryItem = { id: `models/From pedal/${file}`, kind: "models", folder: "From pedal", file, bytes: 295_000, meta: null };
  demo.library = [...demo.library, item];
  return item;
}
/** Move a library file into a folder (new names create it; empty puts it back at the top); resolves to the file's new item. */
export async function moveLibraryItem(id: string, folder: string): Promise<LibraryItem> {
  if (inTauri()) return invoke<LibraryItem>("tone3000_library_move", { id, folder });
  const it = demo.library.find((i) => i.id === id);
  if (!it) throw new Error(tr("library.mm.moveGone"));
  const f = folder.trim();
  if (f.startsWith(".")) throw new Error(tr("library.mm.moveBadName"));
  const dir = it.kind;
  let file = it.file;
  const idOf = (fl: string, fi: string) => (fl ? `${dir}/${fl}/${fi}` : `${dir}/${fi}`);
  if (f !== it.folder) {
    const dot = file.lastIndexOf(".");
    for (let k = 2; demo.library.some((i) => i.id === idOf(f, file)); k++) file = `${file.slice(0, dot).replace(/ \(\d+\)$/, "")} (${k})${file.slice(dot)}`;
  }
  const moved: LibraryItem = { ...it, id: idOf(f, file), folder: f, file };
  demo.library = demo.library.map((i) => (i.id === id ? moved : i));
  return moved;
}
export interface ImportReport { added: LibraryItem[]; skipped: { file: string; reason: string }[] }
/** The library folder a file goes into, by extension: `.nam` is a model, `.wav` an IR; anything else is not importable. */
export const kindByExtension = (file: string): "models" | "irs" | null => {
  const ext = file.slice(file.lastIndexOf(".") + 1).toLowerCase();
  return file.includes(".") ? (ext === "nam" ? "models" : ext === "wav" ? "irs" : null) : null;
};
/** Ask for several files (the system dialog in the desktop app, a file chooser in the browser demo) and add them to the library, sorted by extension. `null` when cancelled. */
export async function importFiles(): Promise<ImportReport | null> {
  if (inTauri()) return invoke<ImportReport | null>("tone3000_library_import");
  const files = await new Promise<File[]>((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.multiple = true;
    input.accept = ".nam,.wav";
    input.onchange = () => resolve([...(input.files ?? [])]);
    input.oncancel = () => resolve([]);
    input.click();
  });
  if (!files.length) return null;
  return importDemoFiles(files.map((f) => ({ name: f.name, size: f.size })));
}
/** The browser demo's half of an import: same sorting and skipping as the desktop app, no content check. */
export function importDemoFiles(files: { name: string; size: number }[]): ImportReport {
  const report: ImportReport = { added: [], skipped: [] };
  for (const f of files) {
    const kind = kindByExtension(f.name);
    if (!kind) { report.skipped.push({ file: f.name, reason: tr("library.mm.importNotSupported") }); continue; }
    const dot = f.name.lastIndexOf("."), stem = f.name.slice(0, dot), ext = f.name.slice(dot + 1).toLowerCase();
    let file = `${stem}.${ext}`;
    for (let k = 2; demo.library.some((i) => i.id === `${kind}/${file}`); k++) file = `${stem} (${k}).${ext}`;
    const item: LibraryItem = { id: `${kind}/${file}`, kind, folder: "", file, bytes: f.size, meta: null };
    demo.library = [...demo.library, item];
    report.added.push(item);
  }
  return report;
}
export async function openLibraryFolder(): Promise<void> { if (inTauri()) await invoke("tone3000_open_library"); }
export async function openUrl(url: string): Promise<void> {
  if (inTauri()) await invoke("tone3000_open_url", { url });
  else window.open(url, "_blank", "noopener,noreferrer");
}
/** Test hook: reset the browser demo. */
export function resetDemo() { demo.signedIn = false; demo.library = []; }
