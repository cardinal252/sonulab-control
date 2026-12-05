import { footswitchCount, isEditable, presetList, type Node, type Tree } from "./model";
import { blockName } from "./blocks";

/**
 * F1-F4 are rotary encoders on the pedal. Measured on hardware: with nothing assigned for the preset
 * they drive the main NAM amp's Low, Mid, Treble and Gain. A long press on a key assigns another
 * parameter per preset, but WHERE that is stored in the tree is not known yet, so assignments are
 * looked for on these controller nodes (a link whose value is a parameter path) and the amp defaults
 * are used when none resolves.
 */
export const DEFAULT_KNOBS = [
  "root\\app\\amp\\low",
  "root\\app\\amp\\mid",
  "root\\app\\amp\\treble",
  "root\\app\\amp\\gain",
] as const;

export const KNOB_CONTROLLERS = [
  "root\\app\\output\\pst\\ctl1",
  "root\\app\\output\\pst\\ctl2",
  "root\\app\\output\\pst\\ctl3",
  "root\\settings\\misc\\ctl3",
] as const;

export interface LiveKnob {
  n: number;
  /** The parameter the dial shows (an assignment, else the amp default); undefined if the tree lacks it. */
  node: Node | undefined;
  /** True when it came from an assignment rather than the default mapping. */
  assigned: boolean;
  /** The block it belongs to, e.g. "Amp". */
  block: string;
}

/** A controller's link (`lnk1..3`) is an assignment only if its value is the path of a float parameter. */
function resolve(tree: Tree, ctl: string): Node | undefined {
  for (const k of ["lnk1", "lnk2", "lnk3"]) {
    const v = tree.get(`${ctl}\\${k}`)?.value;
    if (typeof v !== "string" || !v) continue;
    const target = tree.get(v);
    if (target && target.type === "float") return target;
  }
  return undefined;
}

export function liveKnobs(tree: Tree): LiveKnob[] {
  return KNOB_CONTROLLERS.map((ctl, i) => {
    const hit = resolve(tree, ctl);
    const node = hit ?? tree.get(DEFAULT_KNOBS[i]);
    const parent = node ? node.path.slice(0, node.path.lastIndexOf("\\")) : "";
    return { n: i + 1, node, assigned: !!hit, block: node && tree.get(parent) ? blockName(tree, parent) : "" };
  });
}

/** The four paths the Live view re-reads while it is open (so the dials follow the physical knobs). */
export const liveParamPaths = (tree: Tree): string[] => liveKnobs(tree).flatMap((k) => (k.node ? [k.node.path] : []));

/** The current bank's three footswitch presets (A, B, C); `null` when the bank has no preset there. */
export function bankSwitches(tree: Tree, current: string) {
  const list = presetList(tree);
  const cur = list.find((p) => p.name === current);
  // A unit with one footswitch has no banks: no letters and no row of buttons.
  if (footswitchCount(tree) === 1) return { banked: false, bank: 0, letter: "", buttons: [] as { key: string; preset: string | null }[] };
  const bank = cur ? Math.floor(cur.index / 3) : 0;
  return {
    banked: true,
    bank,
    letter: cur ? "ABC"[cur.index % 3] : "",
    buttons: [0, 1, 2].map((k) => ({ key: "ABC"[k], preset: list.find((p) => p.index === bank * 3 + k)?.name ?? null })),
  };
}

/** The parameters a knob can drive: editable floats under `root\\app`, labelled "Block · Parameter", sorted. */
export function assignableParams(tree: Tree): { path: string; label: string }[] {
  const out: { path: string; label: string }[] = [];
  for (const n of tree.nodes.values()) {
    if (n.type !== "float" || !n.path.startsWith("root\\app\\") || !isEditable(n) || n.path.includes("\\_")) continue;
    const parent = n.path.slice(0, n.path.lastIndexOf("\\"));
    if (!tree.get(parent)) continue;
    out.push({ path: n.path, label: `${blockName(tree, parent)} · ${n.desc}` });
  }
  return out.sort((a, b) => a.label.localeCompare(b.label));
}
