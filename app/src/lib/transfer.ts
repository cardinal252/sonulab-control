// Moving MIDI bridge rules and setlists between devices as small JSON files (desktop to iPhone, a backup, a
// bandmate's setup). Nothing here touches the pedal. Files are checked and trimmed on the way in: a file is data, not
// something to trust, so every field is validated and unknown fields are dropped.
import { SONG_NOTE_MAX, newSetlist, type Setlist } from "./library";
import type { BridgeRule } from "./prefs";

const BRIDGE_FORMAT = "stompstation-bridge-rules";
const SETLIST_FORMAT = "stompstation-setlists";
/** Largest file read (a setlist with long lyrics can be a few hundred KB). */
export const TRANSFER_MAX_BYTES = 5_000_000;
const MAX_RULES = 128;
const MAX_LISTS = 50;
const MAX_ITEMS = 200;

function parseTagged(text: string, format: string, what: string): Record<string, unknown> {
  if (text.length > TRANSFER_MAX_BYTES) throw new Error("That file is too large.");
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
  const clean = rules.map((r) => ({ channel: r.channel, cc: r.cc, target: r.target, min: r.min, max: r.max }));
  return JSON.stringify({ format: BRIDGE_FORMAT, version: 1, rules: clean }, null, 2) + "\n";
}

export function parseBridgeRules(text: string): BridgeRule[] {
  const o = parseTagged(text, BRIDGE_FORMAT, "MIDI bridge rules");
  if (!Array.isArray(o.rules)) throw new Error("That MIDI bridge rules file has no rules.");
  const clamp = (v: unknown, lo: number, hi: number) => Math.min(hi, Math.max(lo, Number(v)));
  const out: BridgeRule[] = [];
  for (const r of o.rules.slice(0, MAX_RULES) as Record<string, unknown>[]) {
    if (!r || typeof r !== "object" || !Number.isInteger(r.cc) || (r.cc as number) < 0 || (r.cc as number) > 127) continue;
    if (typeof r.target !== "string" || r.target.length > 200 || !Number.isFinite(Number(r.min)) || !Number.isFinite(Number(r.max))) continue;
    const ch = r.channel;
    out.push({
      channel: Number.isInteger(ch) && (ch as number) >= 1 && (ch as number) <= 16 ? (ch as number) : null,
      cc: r.cc as number, target: r.target, min: clamp(r.min, 0, 100), max: clamp(r.max, 0, 100),
    });
  }
  return out;
}

const same = (a: BridgeRule, b: BridgeRule) => a.channel === b.channel && a.cc === b.cc && a.target === b.target && a.min === b.min && a.max === b.max;
/** Imported rules after the ones already there; an identical rule is not added twice. */
export function mergeBridgeRules(have: BridgeRule[], incoming: BridgeRule[]): { rules: BridgeRule[]; added: number } {
  const rules = [...have];
  for (const r of incoming) if (!rules.some((x) => same(x, r))) rules.push(r);
  return { rules, added: rules.length - have.length };
}

// ---- Setlists ----
export function serializeSetlists(lists: Setlist[]): string {
  const out = lists.map((l) => ({ name: l.name, items: l.items.map((i) => ({ preset: i.preset, song: i.song, note: i.note })) }));
  return JSON.stringify({ format: SETLIST_FORMAT, version: 1, setlists: out }, null, 2) + "\n";
}

/** Setlists with fresh ids, so importing never overwrites or collides with one already here. */
export function parseSetlists(text: string): Setlist[] {
  const o = parseTagged(text, SETLIST_FORMAT, "setlist");
  if (!Array.isArray(o.setlists)) throw new Error("That setlist file has no setlists.");
  const out: Setlist[] = [];
  for (const l of o.setlists.slice(0, MAX_LISTS) as Record<string, unknown>[]) {
    if (!l || typeof l !== "object" || typeof l.name !== "string" || !Array.isArray(l.items)) continue;
    const list = newSetlist(l.name);
    for (const i of (l.items as Record<string, unknown>[]).slice(0, MAX_ITEMS)) {
      if (!i || typeof i !== "object" || typeof i.preset !== "string" || !i.preset) continue;
      list.items.push({
        preset: i.preset.slice(0, 60),
        song: typeof i.song === "string" ? i.song.slice(0, 60) : "",
        note: typeof i.note === "string" ? i.note.slice(0, SONG_NOTE_MAX) : "",
      });
    }
    out.push(list);
  }
  return out;
}
