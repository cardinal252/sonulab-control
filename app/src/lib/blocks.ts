// Display names and icons for chain blocks. Device paths stay untouched; this only maps
// what the user sees. Icon paths come from design/Main.dc.html (24x24 line icons).
import { formatFloat, type Tree } from "./model";
import { t, tn, type MessageKey } from "./i18n.svelte";

const NAMES: Record<string, string> = {
  gate: "Noise Gate", pitch_time: "Classic Pitch", 
  comp: "Compressor", dyna_comp: "Dynamic Comp", flanger: "Vintage Flanger", chorus: "Vintage Chorus", dtchr: "Detune Chorus", rotary: "Rotary", crossover: "Crossover", pickup: "Pickup Sim", drive: "Overdrive",
  amp: "Amp", ir: "Cab IR", eq: "EQ", eq2: "EQ", parametric_eq: "Parametric EQ", delay: "Delay", delay2: "Delay",
  reverb: "Reverb", reverb2: "Reverb", output: "Master",
};

/** Blocks the design shows with a lock icon. */

export const ICONS: Record<string, string> = {
  "Noise Gate": "M4 17v-2M8 17v-6M12 17V6M16 17v-6M20 17v-2M3 20.5h18",
  "Virtual Capo": "M6 4v16M10 4v16M14 4v16M18 4v16M4 10h16",
  "Dual Detune": "M3 9c3-4 6-4 9 0M12 15c3 4 6 4 9 0M3 15h6M15 9h6",
  Volume: "M4 17l14-8 2 4L6 21z",
  Wah: "M4 19h16M7 19l3-12h4l3 12M12 7v12",
  Compressor: "M12 3v7M9 7l3 3 3-3M12 21v-7M9 17l3-3 3 3M4 12h16",
  Chorus: "M2 12c2-8 4-8 6 0s4 8 6 0 4-8 6 0",
  Flanger: "M2 8c2-5 4-5 6 0s4 5 6 0 4-5 6 0M2 16c2-5 4-5 6 0s4 5 6 0 4-5 6 0",
  Phaser: "M4 12a8 8 0 1016 0 8 8 0 10-16 0M8 12a4 4 0 108 0",
  Tremolo: "M3 12h2l2-6 3 12 3-12 3 12 2-6h3",
  Overdrive: "M13 3L5 14h6l-1 7 8-11h-6z",
  Amp: "M4 5h16v14H4zM4 10h16M8 7.5h.01M12 7.5h.01M16 7.5h.01M9 15.5a3 3 0 106 0 3 3 0 10-6 0",
  "Cab IR": "M5 3h14v18H5zM9 15.5a3 3 0 106 0 3 3 0 10-6 0M12 7h.01",
  EQ: "M6 4v16M12 4v16M18 4v16M4 14h4M10 8h4M16 16h4",
  Delay: "M4 8v8M9 6v12M14 9v6M19 11v2",
  Reverb: "M8 8a6 6 0 010 8M12 5a10 10 0 010 14M16 3a14 14 0 010 18",
  "Classic Pitch": "M8 19V5M5 8l3-3 3 3M16 5v14M13 16l3 3 3-3",
  "Dynamic Comp": "M12 3v7M9 7l3 3 3-3M12 21v-7M9 17l3-3 3 3M4 12h16",
  "Vintage Chorus": "M2 12c2-8 4-8 6 0s4 8 6 0 4-8 6 0",
  "Vintage Flanger": "M2 8c2-5 4-5 6 0s4 5 6 0 4-5 6 0M2 16c2-5 4-5 6 0s4 5 6 0 4-5 6 0",
  "Detune Chorus": "M2 12c2-8 4-8 6 0s4 8 6 0 4-8 6 0M2 18h20",
  "Parametric EQ": "M3 14c3 0 3-6 6-6s3 6 6 6 3-2 6-2",
  // The three below are not in the design boards; simple stand-ins.
  Rotary: "M12 4a8 8 0 100 16 8 8 0 000-16M12 8a4 4 0 100 8 4 4 0 000-8",
  Crossover: "M4 6l8 12M20 6l-8 12M4 18h4",
  "Pickup Sim": "M4 8h16v8H4zM8 8v8M12 8v8M16 8v8",
  // Not in the design boards: Master is this app's own tile for the output block.
  Master: "M6 4v16M12 4v16M18 4v16M4 9h4M10 15h4M16 7h4",
};
export const GENERIC_ICON = "M4 4h16v16H4zM9 9h6v6H9z";

const key = (path: string) => path.slice(path.lastIndexOf("\\") + 1);

/** The effect's name as shown in the UI (the mod blocks are named after their mode). */
export function blockName(tree: Tree, path: string): string {
  if (path === PITCH) return tree.get(`${PITCH_V2}\\on_off`)?.value === "ON" ? "Dual Detune" : "Virtual Capo";
  if (path === EXP) return effectiveBlock(tree, path) === EXP_WAH ? "Wah" : "Volume";
  const k = key(path);
  if (k === "mod" || k === "mod_pre") {
    const mode = tree.get(`${path}\\mode`)?.value;
    if (typeof mode === "string" && mode) return mode;
  }
  return NAMES[k] ?? tree.get(path)?.desc ?? k;
}

export const blockIcon = (name: string): string | undefined => ICONS[name];

export const PITCH = "root\\app\\pitch";
export const PITCH_V2 = `${PITCH}\\v2folder`;
const EXP = "root\\app\\exp";
export const EXP_VOLUME = `${EXP}\\vfold`;
export const EXP_WAH = `${EXP}\\wfolder`;

/**
 * `root\app\exp` holds two effects in one block. Its type is derived from the folders:
 * Wah when the wah folder is on (even if volume is too), otherwise Expression.
 */
export function effectiveBlock(tree: Tree, path: string): string {
  if (path !== EXP) return path;
  return tree.get(`${EXP_WAH}\\on_off`)?.value === "ON" ? EXP_WAH : EXP_VOLUME;
}

/** One entry of the add-effect picker: individual effects, no categories. */
export interface PickerEntry {
  label: string;
  /** The device's block `desc` this effect belongs to; instances sharing it form the pool. */
  desc: string;
  /** Values (relative to the inserted block) written after it is placed. */
  sets?: [string, string | number][];
  /** The extra writes are only done on the simulator for now (see store.addBlock). */
  simOnly?: boolean;
}

const e = (label: string, desc: string, extra: Partial<PickerEntry> = {}): PickerEntry => ({ label, desc, ...extra });
const exp = (label: string, on: string, off: string) =>
  e(label, "Expression", { sets: [[`${on}\\on_off`, "ON"], [`${off}\\on_off`, "OFF"]], simOnly: true });

const pitch = (label: string, sets: [string, string | number][]) => e(label, "Poly Pitch", { sets, simOnly: true });

export const PICKER: PickerEntry[] = [
  e("Noise Gate", "Gate"), e("Compressor", "Compressor"), e("Dynamic Comp", "Dynamic Comp"),
  exp("Volume", "vfold", "wfolder"), exp("Wah", "wfolder", "vfold"),
  e("Overdrive", "Drive"), pitch("Virtual Capo", [["v2folder\\on_off", "OFF"]]),
  pitch("Dual Detune", [["v2folder\\on_off", "ON"], ["pitch", 0], ["v2folder\\pitch", 0], ["detune", -10], ["v2folder\\detune", 10], ["pan", -100], ["v2folder\\pan", 100]]),
  e("Classic Pitch", "Classic Pitch"),
  e("Chorus", "Mod Engine", { sets: [["mode", "Chorus"]] }), e("Flanger", "Mod Engine", { sets: [["mode", "Flanger"]] }),
  e("Phaser", "Mod Engine", { sets: [["mode", "Phaser"]] }), e("Tremolo", "Mod Engine", { sets: [["trfolder\\on_off", "ON"]] }),
  e("Vintage Chorus", "Vintage Chorus"), e("Vintage Flanger", "Vintage Flanger"), e("Detune Chorus", "Detune Chorus"), e("Rotary", "Rotary"),
  e("Amp", "Amp"), e("Cab IR", "IR"), e("EQ", "Graphic EQ"), e("Parametric EQ", "Parametric EQ"), e("Crossover", "Crossover"),
  e("Delay", "Delay Engine"), e("Reverb", "Reverb Engine"), e("Pickup Sim", "Pickup Sim"),
];

/** The Add effect window's groups, in order. `cat` is the colour token (`--cat-<cat>`). */
export const PICKER_GROUPS: { id: string; cat: string; labels: string[] }[] = [
  { id: "Dynamics", cat: "comp", labels: ["Noise Gate", "Compressor", "Dynamic Comp"] },
  { id: "Pedals", cat: "expr", labels: ["Volume", "Wah"] },
  { id: "Pitch", cat: "pitch", labels: ["Virtual Capo", "Dual Detune", "Classic Pitch"] },
  { id: "Modulation", cat: "mod", labels: ["Chorus", "Flanger", "Phaser", "Tremolo", "Vintage Chorus", "Vintage Flanger", "Detune Chorus", "Rotary"] },
  { id: "Drive", cat: "drive", labels: ["Overdrive"] },
  { id: "Amp and cab", cat: "amp", labels: ["Amp", "Cab IR"] },
  { id: "EQ and filter", cat: "eq", labels: ["EQ", "Parametric EQ", "Crossover"] },
  { id: "Delay", cat: "delay", labels: ["Delay"] },
  { id: "Reverb", cat: "reverb", labels: ["Reverb"] },
  { id: "Utility", cat: "misc", labels: ["Pickup Sim"] },
];

/** The Add effect window's group names, shown in the chosen language (the ids stay English for matching). */
const GROUP_KEY: Record<string, MessageKey> = {
  Dynamics: "editor.group.dynamics", Pedals: "editor.group.pedals", Pitch: "editor.group.pitch", Modulation: "editor.group.modulation",
  Drive: "editor.group.drive", "Amp and cab": "editor.group.ampcab", "EQ and filter": "editor.group.eqfilter", Delay: "editor.group.delay",
  Reverb: "editor.group.reverb", Utility: "editor.group.utility",
};
export const groupLabel = (id: string): string => (GROUP_KEY[id] ? t(GROUP_KEY[id]) : id);

export interface Availability {
  /** Instances of this block type not placed in the chain / total instances. */
  n: number;
  m: number;
  /** Can this entry be picked right now? */
  enabled: boolean;
  /** Badge text. */
  badge: string;
  /** Instances of the pool, in device order. */
  pool: string[];
}

/** Block instances under root\app that share a `desc` (the type's pool). */
export function blockPool(tree: Tree, desc: string): string[] {
  return [...tree.nodes.values()].filter((n) => n.itemType === "block" && n.desc === desc).map((n) => n.path);
}

/** "Available n/m" as in VoidX: m instances of the type, n of them not in the router. Fixed slots count as in use. */
export function availability(tree: Tree, placed: Iterable<string>, entry: PickerEntry): Availability {
  const inChain = new Set(placed);
  const pool = blockPool(tree, entry.desc);
  const n = pool.filter((p) => !inChain.has(p)).length;
  const m = pool.length;
  return { n, m, pool, enabled: n > 0, badge: `Available ${n}/${m}` };
}

/** The instance to insert for `entry`, or null when every instance is already in the chain. */
export function freeInstance(tree: Tree, entry: PickerEntry, placed: Iterable<string>): string | null {
  const inChain = new Set(placed);
  return blockPool(tree, entry.desc).find((p) => !inChain.has(p)) ?? null;
}

const stripVendor = (v: unknown) => String(v ?? "").replace(/^CR - /, "").replace(/^HP42 - /, "");
const titleCase = (v: string) => v.charAt(0) + v.slice(1).toLowerCase();

/** The one-line value under a chain tile's name, derived from the tree; blank when unknown. */
export function blockSub(tree: Tree, path: string): string {
  const val = (rel: string) => tree.get(`${path}\\${rel}`);
  const fmt = (rel: string) => { const n = val(rel); return n ? formatFloat(n) : ""; };
  switch (blockName(tree, path)) {
    case "Noise Gate": return fmt("threshold");
    case "Virtual Capo": { const n = Number(val("pitch")?.value); return Number.isFinite(n) ? `${n > 0 ? "+" : ""}${Math.round(n)}` : ""; }
    case "Dual Detune": { const n = Number(val("detune")?.value); return Number.isFinite(n) ? `${n > 0 ? "+" : ""}${Math.round(n)} ct` : ""; }
    case "Volume": case "Wah": return t("editor.block.pedal");
    case "Compressor": case "Dynamic Comp": { const n = Number(val("ratio")?.value); return Number.isFinite(n) ? `${n.toFixed(1)}:1` : ""; }
    case "Overdrive": return stripVendor(val("model")?.value);
    case "Amp": return stripVendor(val("model")?.value);
    case "Cab IR": return stripVendor(val("ir")?.value);
    case "EQ": {
      const n = [...tree.nodes.keys()].filter((k) => k.startsWith(`${path}\\eq_nbands\\band_`)).length;
      return n ? tn("editor.block.bands", n) : "";
    }
    case "Chorus": case "Flanger": case "Phaser": case "Tremolo": return fmt("rate\\rawdata");
    case "Delay": { const n = Number(val("dlytime\\rawdata")?.value); return Number.isFinite(n) ? `${Math.round(n)} ms` : ""; }
    case "Reverb": { const m = val("mode")?.value; return typeof m === "string" ? titleCase(m) : ""; }
    default: return "";
  }
}

export type Category = "gate" | "pitch" | "expr" | "comp" | "mod" | "drive" | "amp" | "ir" | "eq" | "delay" | "reverb" | "misc";
const CATEGORY: Record<string, Category> = {
  gate: "gate", pitch: "pitch", pitch_time: "pitch", exp: "expr", comp: "comp", dyna_comp: "comp",
  mod: "mod", mod_pre: "mod", chorus: "mod", flanger: "mod", dtchr: "mod", rotary: "mod",
  drive: "drive", amp: "amp", ir: "ir", eq: "eq", eq2: "eq", parametric_eq: "eq", crossover: "eq",
  delay: "delay", delay2: "delay", reverb: "reverb", reverb2: "reverb", pickup: "misc",
};
/** The colour family of a block (our own tokens, `--cat-*`; the device's per-block neon colours are not used). */
export const blockCategory = (path: string): Category => CATEGORY[key(path)] ?? "misc";
