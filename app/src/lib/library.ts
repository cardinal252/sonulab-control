// The offline library and setlists, kept on this computer (localStorage; never sent anywhere and never written to the
// pedal by themselves). Snapshots are the sound of a preset; a setlist is an ordered list of preset names with notes.
import { getPref, setPref } from "./prefs";
import { t } from "./i18n.svelte";
import { parseSnapshot, serializeSnapshot, type Snapshot } from "./snapshot";

export interface LibraryEntry { id: string; snapshot: Snapshot; note: string; added: string }
const KEY = "stomp.library";
/** The browser keeps about 5 MB per origin and a snapshot is a few tens of KB, so the library is capped well below that. */
export const MAX_ENTRIES = 60;

export const newId = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;

export function loadLibrary(): LibraryEntry[] {
  try {
    const raw = JSON.parse(getPref(KEY) ?? "[]");
    if (!Array.isArray(raw)) return [];
    return raw.flatMap((e: any) => {
      try {
        if (typeof e?.id !== "string") return [];
        return [{ id: e.id, snapshot: parseSnapshot(JSON.stringify(e.snapshot)), note: typeof e.note === "string" ? e.note.slice(0, 500) : "", added: typeof e.added === "string" ? e.added : "" }];
      } catch { return []; }
    });
  } catch { return []; }
}

/** Returns false when the browser refused the write (storage full). */
export const saveLibrary = (items: LibraryEntry[]): boolean => setPref(KEY, JSON.stringify(items.map((e) => ({ id: e.id, snapshot: e.snapshot, note: e.note, added: e.added }))));

/** Add a snapshot; the oldest entry is not dropped silently: a full library is an error the caller shows. */
export function addToLibrary(items: LibraryEntry[], snapshot: Snapshot, now = new Date()): { items: LibraryEntry[]; entry: LibraryEntry } {
  if (items.length >= MAX_ENTRIES) throw new Error(t("library.err.libraryFull", { max: MAX_ENTRIES }));
  const entry: LibraryEntry = { id: newId(), snapshot, note: "", added: now.toISOString() };
  return { items: [entry, ...items], entry };
}

/** A whole-pedal backup: every preset's snapshot in slot order, in one file. */
export interface Backup { format: "stompstation-backup"; version: 1; created: string; device: string; firmware: string; presets: Snapshot[]; /** Slot index of each preset, when a subset was exported. */ slots?: number[] }

export const serializeBackup = (b: Backup) => JSON.stringify(b, null, 2) + "\n";
export function parseBackup(text: string): Backup {
  if (text.length > 100_000_000) throw new Error(t("library.err.backupTooLarge"));
  let raw: any;
  try { raw = JSON.parse(text); } catch { throw new Error(t("library.err.backupBadJson")); }
  if (raw?.format !== "stompstation-backup") throw new Error(t("library.err.backupNot"));
  if (raw.version !== 1) throw new Error(t("library.err.backupVersion", { found: String(raw.version) }));
  if (!Array.isArray(raw.presets) || raw.presets.length > 1000) throw new Error(t("library.err.backupNoPresets"));
  return {
    format: "stompstation-backup", version: 1,
    created: typeof raw.created === "string" ? raw.created.slice(0, 40) : "",
    device: typeof raw.device === "string" ? raw.device.slice(0, 80) : "",
    firmware: typeof raw.firmware === "string" ? raw.firmware.slice(0, 40) : "",
    presets: raw.presets.map((p: unknown) => parseSnapshot(JSON.stringify(p))),
  };
}
/** Either file the app writes: one snapshot, or a backup of many. */
export function parseImport(text: string): Snapshot[] {
  let head: any;
  try { head = JSON.parse(text); } catch { throw new Error(t("library.err.importBadJson")); }
  return head?.format === "stompstation-backup" ? parseBackup(text).presets : [parseSnapshot(text)];
}
export { serializeSnapshot };

// ---- Setlists ----
/** One song: the preset it plays, an optional song title (shown instead of the preset name in Live) and a note. */
/** Longest note on a setlist song: room for lyrics or a chord chart. */
export const SONG_NOTE_MAX = 20000;
/** A PDF attached to a song (a chart, lyrics): the file itself lives in IndexedDB (see pdfstore.ts), under `id`. */
export interface PdfRef { id: string; name: string; size: number }
export interface SetlistItem { preset: string; note: string; song: string; pdf?: PdfRef }
const readPdf = (v: any): PdfRef | undefined =>
  typeof v?.id === "string" && v.id.length <= 64 && typeof v.name === "string" && Number.isFinite(v.size) ? { id: v.id, name: v.name.slice(0, 120), size: Math.max(0, Number(v.size)) } : undefined;
/** What to call a song on screen: its title, else its preset's name. */
export const songName = (i: SetlistItem) => i.song.trim() || i.preset;
export interface Setlist { id: string; name: string; items: SetlistItem[] }
export interface SetlistState { lists: Setlist[]; active: string | null }

const slKey = (device: string) => `stomp.setlists.${device}`;

export function loadSetlists(device: string): SetlistState {
  try {
    const raw = JSON.parse(getPref(slKey(device)) ?? "null");
    const lists: Setlist[] = (Array.isArray(raw?.lists) ? raw.lists : []).flatMap((l: any) =>
      typeof l?.id === "string" && typeof l?.name === "string" && Array.isArray(l.items)
        ? [{ id: l.id, name: l.name.slice(0, 60), items: l.items.flatMap((i: any) => (typeof i?.preset === "string" ? [{ preset: i.preset, note: typeof i.note === "string" ? i.note.slice(0, SONG_NOTE_MAX) : "", song: typeof i.song === "string" ? i.song.slice(0, 60) : "", ...(readPdf(i.pdf) ? { pdf: readPdf(i.pdf) } : {}) }] : [])).slice(0, 200) }]
        : []);
    const active = typeof raw?.active === "string" && lists.some((l) => l.id === raw.active) ? raw.active : null;
    return { lists, active };
  } catch { return { lists: [], active: null }; }
}
export const saveSetlists = (device: string, s: SetlistState): boolean => setPref(slKey(device), JSON.stringify(s));
export const newSetlist = (name: string): Setlist => ({ id: newId(), name: name.trim().slice(0, 60) || "Setlist", items: [] });

/** The preset after / before `current` in a setlist, skipping entries the pedal no longer has; null at either end. */
export function setlistStep(list: Setlist, current: string, dir: -1 | 1, exists: (name: string) => boolean): string | null {
  const names = list.items.map((i) => i.preset);
  const at = names.indexOf(current);
  if (at < 0) return dir === 1 ? names.find(exists) ?? null : [...names].reverse().find(exists) ?? null;
  for (let i = at + dir; i >= 0 && i < names.length; i += dir) if (exists(names[i])) return names[i];
  return null;
}

// ---- Model and IR library notes (tags and what was sent where) ----
export interface ModelNote { tags: string[]; note: string; /** A name of the user's own, shown instead of the file's name. */ title?: string; /** The name it was sent to the pedal under. */ sentAs?: string }
const mnKey = (device: string) => `stomp.modelnotes.${device}`;
export function loadModelNotes(device: string): Record<string, ModelNote> {
  try {
    const raw = JSON.parse(getPref(mnKey(device)) ?? "{}");
    const out: Record<string, ModelNote> = {};
    for (const [id, v] of Object.entries(raw ?? {}) as [string, any][]) {
      if (typeof v !== "object" || !v) continue;
      out[id] = { tags: Array.isArray(v.tags) ? v.tags.filter((t: unknown) => typeof t === "string").map((t: string) => t.slice(0, 24)).slice(0, 12) : [], note: typeof v.note === "string" ? v.note.slice(0, 300) : "", sentAs: typeof v.sentAs === "string" ? v.sentAs : undefined, title: typeof v.title === "string" && v.title ? v.title.slice(0, 80) : undefined };
    }
    return out;
  } catch { return {}; }
}
export const saveModelNotes = (device: string, n: Record<string, ModelNote>): boolean => setPref(mnKey(device), JSON.stringify(n));
