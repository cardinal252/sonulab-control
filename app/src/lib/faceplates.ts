// Faceplate style (Settings > Theme > Control style): which blocks get a drawn amp or pedal, and which
// parameters sit on it. Everything else about a block (menus, the extra parameters) stays in the normal
// panel below, drawn as dials. Design: design/AmpFace.dc.html, design/EffectFace.dc.html.
import type { Tree } from "./model";
import type { Category } from "./blocks";
import { blockCategory } from "./blocks";

export type AmpFamily = "british" | "cali" | "american";

export interface FaceKnob {
  /** Full node path. */
  path: string;
  /** Short legend printed on the faceplate (cosmetic); the accessible name is the node's own name. */
  legend: string;
}
export interface Face {
  kind: "amp" | "pedal" | "wah" | "geq";
  family?: AmpFamily;
  cat: Category;
  /** Printed on the enclosure. */
  title: string;
  /** Small caption in the corner of a pedal. */
  tag: string;
  knobs: FaceKnob[];
  /** Graphic EQ: the output level knob's node. */
  level?: string;
  /** Wah: the treadle's node. */
  treadle?: string;
  /** One big semitone knob (Virtual Capo). */
  big?: boolean;
}

/** Which amp the model name looks like; any other named model gets the generic one, null only when there is no model. */
export function ampFamily(model: unknown): AmpFamily | null {
  const m = String(model ?? "").replace(/^(CR|HP42) - /, "").toLowerCase();
  if (/brit|plexi|marshall|900/.test(m)) return "british";
  if (/american|pivi|clean|blues|twin|deluxe/.test(m)) return "american";
  if (/cali|mt zone|ed van|senz|compound|lead|crunch/.test(m)) return "cali";
  return m ? "cali" : null; // a model we do not know by name (a captured NAM amp, say) still gets a faceplate
}

type K = [rel: string, legend?: string];
const AMP: K[] = [["gain", "GAIN"], ["low", "BASS"], ["mid", "MIDDLE"], ["treble", "TREBLE"], ["lvl", "VOLUME"]];
const PEDAL: Record<string, K[]> = {
  gate: [["threshold"], ["attack"], ["release"], ["hysteresis"]],
  comp: [["sensitivity"], ["threshold"], ["ratio"], ["makeup"]],
  dyna_comp: [["sensitivity"], ["output"], ["clean"], ["tone"]],
  drive: [["gain"], ["treble"], ["lvl", "LEVEL"]],
  mod: [["rate\\rawdata", "RATE"], ["dpth", "DEPTH"], ["mix", "DRY-WET"], ["lvl", "LEVEL"]],
  mod_pre: [["rate\\rawdata", "RATE"], ["dpth", "DEPTH"], ["mix", "DRY-WET"], ["lvl", "LEVEL"]],
  flanger: [["manual"], ["depth"], ["rate"], ["res"]],
  chorus: [["rate"], ["depth"], ["effect"]],
  dtchr: [["dtnl"], ["dtnr"], ["mix"], ["lvl", "LEVEL"]],
  rotary: [["ratio"], ["stereo"], ["mix"], ["level"]],
  delay: [["dlytime\\rawdata", "TIME"], ["fdbk", "FEEDBACK"], ["mix"], ["lvl", "LEVEL"]],
  delay2: [["dlytime\\rawdata", "TIME"], ["fdbk", "FEEDBACK"], ["mix"], ["lvl", "LEVEL"]],
  reverb: [["decay"], ["mix"], ["lvl", "LEVEL"], ["pre_dly", "PRE-DELAY"]],
  reverb2: [["decay"], ["mix"], ["lvl", "LEVEL"], ["pre_dly", "PRE-DELAY"]],
  vfold: [["vol", "VOLUME"], ["boost"]],
};
const TAG: Partial<Record<Category, string>> = { gate: "GATE", comp: "COMP", mod: "MOD", drive: "DRIVE", eq: "EQ", delay: "DELAY", reverb: "REVERB", expr: "PEDAL", pitch: "PITCH" };

const last = (p: string) => p.slice(p.lastIndexOf("\\") + 1);

/** The faceplate for the block shown in the editor (`shown` is the effective path, `title` its display name), or null. */
export function faceFor(tree: Tree, shown: string, title: string): Face | null {
  const key = last(shown);
  const pick = (list: K[]): FaceKnob[] =>
    list.flatMap(([rel, legend]) => {
      const n = tree.get(`${shown}\\${rel}`);
      return n && n.type === "float" ? [{ path: n.path, legend: legend ?? n.desc.toUpperCase() }] : [];
    });
  const cat = blockCategory(shown.endsWith("wfolder") || shown.endsWith("vfold") ? "root\\app\\exp" : shown);
  if (key === "amp") {
    const family = ampFamily(tree.get(`${shown}\\model`)?.value);
    const knobs = pick(AMP);
    return family && knobs.length ? { kind: "amp", family, cat, title, tag: "AMP", knobs } : null;
  }
  if (key === "wfolder") {
    const pos = tree.get(`${shown}\\pos`);
    const knobs = pick([["int", "EMPHASIS"], ["lo_sw", "LO"], ["hi_sw", "HI"]]);
    return pos?.type === "float" ? { kind: "wah", cat, title, tag: TAG.expr!, knobs, treadle: pos.path } : null;
  }
  if (key === "eq" || key === "eq2") {
    // Graphic EQ: one fader per band (each band's description is its frequency) and the output level.
    const bands = pick(Array.from({ length: 12 }, (_, i): K => [`eq_nbands\\band_${i}`]));
    const level = tree.get(`${shown}\\eq_nbands\\level`);
    return bands.length ? { kind: "geq", cat, title, tag: TAG.eq!, knobs: bands, level: level?.type === "float" ? level.path : undefined } : null;
  }
  if (key === "pitch") {
    // Dual Detune is two voices: it keeps the dials.
    if (tree.get(`${shown}\\v2folder\\on_off`)?.value === "ON") return null;
    const knobs = pick([["pitch", "SEMITONES"]]);
    return knobs.length ? { kind: "pedal", cat, title, tag: TAG.pitch!, knobs, big: true } : null;
  }
  const list = PEDAL[key];
  const knobs = list ? pick(list) : [];
  return knobs.length ? { kind: "pedal", cat, title, tag: TAG[cat] ?? title.toUpperCase().slice(0, 6), knobs } : null;
}

/** Every node path a faceplate draws, so the panel below does not list them twice. */
export const facePaths = (f: Face): Set<string> => new Set([...f.knobs.map((k) => k.path), ...(f.treadle ? [f.treadle] : []), ...(f.level ? [f.level] : [])]);
