// Moving MIDI bridge rules and setlists between devices as small JSON files (desktop to iPhone, a backup, a
// bandmate's setup). Nothing here touches the pedal. Files are checked and trimmed on the way in: a file is data, not
// something to trust, so every field is validated and unknown fields are dropped.
import { SONG_NOTE_MAX, newSetlist, type Setlist, type SetlistItem } from "./library";
import { PDF_MAX_BYTES } from "./pdfstore";
import { isBridgeKind, type BridgeRule } from "./prefs";

const BRIDGE_FORMAT = "stompstation-bridge-rules";
const SETLIST_FORMAT = "stompstation-setlists";
/** Largest file read (a setlist with long lyrics can be a few hundred KB). */
export const TRANSFER_MAX_BYTES = 5_000_000;
/** Largest setlist file read or written: setlists can carry their PDFs inside (the desktop save limit is 100 MB). */
export const SETLIST_MAX_BYTES = 100_000_000;
/** Base64 text of the largest PDF a file may carry. */
const PDF_MAX_B64 = Math.ceil(PDF_MAX_BYTES / 3) * 4;
const MAX_RULES = 128;
const MAX_LISTS = 50;
const MAX_ITEMS = 200;

function parseTagged(text: string, format: string, what: string, max = TRANSFER_MAX_BYTES): Record<string, unknown> {
  if (text.length > max) throw new Error("That file is too large.");
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { throw new Error(`That is not a ${what} file.`); }
  const o = raw as Record<string, unknown> | null;
  if (!o || typeof o !== "object" || o.format !== format) throw new Error(`That is not a ${what} file.`);
  if (o.version !== 1) throw new Error(`That ${what} file is from a newer version of the app.`);
  return o;
}

export const bridgeRulesFileName = () => "StompStation MIDI bridge rules.stompbridge.json";
export const setlistsFileName = (names: string[]) =>
  `${names.length === 1 ? names[0].replace(/[^\w .-]+/g, "").trim() || "Setlist" : "StompStation setlists"}.stomplists.json`;

// ---- MIDI bridge rules ----
/** The rules only: the MIDI port is a name that differs from device to device, so it stays behind. */
export function serializeBridgeRules(rules: BridgeRule[]): string {
  // `kind` is written only when it is not a plain control change, so files from before it existed are unchanged.
  const clean = rules.map((r) => ({ channel: r.channel, cc: r.cc, ...(r.kind && r.kind !== "cc" ? { kind: r.kind } : {}), target: r.target, min: r.min, max: r.max }));
  return JSON.stringify({ format: BRIDGE_FORMAT, version: 1, rules: clean }, null, 2) + "\n";
}

export function parseBridgeRules(text: string): BridgeRule[] {
  const o = parseTagged(text, BRIDGE_FORMAT, "MIDI bridge rules");
  if (!Array.isArray(o.rules)) throw new Error("That MIDI bridge rules file has no rules.");
  const clamp = (v: unknown, lo: number, hi: number) => Math.min(hi, Math.max(lo, Number(v)));
  const out: BridgeRule[] = [];
  for (const r of o.rules.slice(0, MAX_RULES) as Record<string, unknown>[]) {
    if (!r || typeof r !== "object" || !Number.isInteger(r.cc) || (r.cc as number) < 0 || (r.cc as number) > 127) continue;
    const kind = isBridgeKind(r.kind) && r.kind !== "cc" ? r.kind : undefined;
    if (kind === "cc14" && (r.cc as number) > 31) continue;
    if (typeof r.target !== "string" || r.target.length > 200 || !Number.isFinite(Number(r.min)) || !Number.isFinite(Number(r.max))) continue;
    const ch = r.channel;
    out.push({
      channel: Number.isInteger(ch) && (ch as number) >= 1 && (ch as number) <= 16 ? (ch as number) : null,
      cc: r.cc as number, ...(kind ? { kind } : {}), target: r.target, min: clamp(r.min, 0, 100), max: clamp(r.max, 0, 100),
    });
  }
  return out;
}

const same = (a: BridgeRule, b: BridgeRule) => a.channel === b.channel && a.cc === b.cc && (a.kind ?? "cc") === (b.kind ?? "cc") && a.target === b.target && a.min === b.min && a.max === b.max;
/** Imported rules after the ones already there; an identical rule is not added twice. */
export function mergeBridgeRules(have: BridgeRule[], incoming: BridgeRule[]): { rules: BridgeRule[]; added: number } {
  const rules = [...have];
  for (const r of incoming) if (!rules.some((x) => same(x, r))) rules.push(r);
  return { rules, added: rules.length - have.length };
}

// ---- Setlists ----
/** A PDF read from a setlist file, waiting to be stored on this device. */
export interface IncomingPdf { name: string; bytes: Uint8Array }

/** `pdfs` maps a PDF id (as in `item.pdf.id`) to its base64 text; songs with one carry it in the file. */
export function serializeSetlists(lists: Setlist[], pdfs: Map<string, string> = new Map()): string {
  const item = (i: SetlistItem) => {
    const data = i.pdf ? pdfs.get(i.pdf.id) : undefined;
    return { preset: i.preset, song: i.song, note: i.note, ...(i.pdf && data ? { pdf: { name: i.pdf.name, data } } : {}) };
  };
  const out = lists.map((l) => ({ name: l.name, items: l.items.map(item) }));
  return JSON.stringify({ format: SETLIST_FORMAT, version: 1, setlists: out }, null, 2) + "\n";
}

function decodePdf(v: unknown): IncomingPdf | null {
  const o = v as { name?: unknown; data?: unknown } | null;
  if (!o || typeof o.data !== "string" || o.data.length > PDF_MAX_B64 || !/^[A-Za-z0-9+/]+={0,2}$/.test(o.data)) return null;
  try {
    const bin = atob(o.data);
    const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
    return { name: typeof o.name === "string" && o.name ? o.name.slice(0, 120) : "chart.pdf", bytes };
  } catch { return null; }
}

/** Setlists with fresh ids, so importing never overwrites or collides with one already here, plus the PDFs they carried (by song). */
export function parseSetlistsWithPdfs(text: string): { lists: Setlist[]; pdfs: Map<SetlistItem, IncomingPdf> } {
  const o = parseTagged(text, SETLIST_FORMAT, "setlist", SETLIST_MAX_BYTES);
  if (!Array.isArray(o.setlists)) throw new Error("That setlist file has no setlists.");
  const out: Setlist[] = [];
  const pdfs = new Map<SetlistItem, IncomingPdf>();
  for (const l of o.setlists.slice(0, MAX_LISTS) as Record<string, unknown>[]) {
    if (!l || typeof l !== "object" || typeof l.name !== "string" || !Array.isArray(l.items)) continue;
    const list = newSetlist(l.name);
    for (const i of (l.items as Record<string, unknown>[]).slice(0, MAX_ITEMS)) {
      if (!i || typeof i !== "object" || typeof i.preset !== "string" || !i.preset) continue;
      const song: SetlistItem = {
        preset: i.preset.slice(0, 60),
        song: typeof i.song === "string" ? i.song.slice(0, 60) : "",
        note: typeof i.note === "string" ? i.note.slice(0, SONG_NOTE_MAX) : "",
      };
      const pdf = decodePdf(i.pdf);
      if (pdf) pdfs.set(song, pdf);
      list.items.push(song);
    }
    out.push(list);
  }
  return { lists: out, pdfs };
}

export const parseSetlists = (text: string): Setlist[] => parseSetlistsWithPdfs(text).lists;
