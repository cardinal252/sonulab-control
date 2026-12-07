// Per-band resets for the parametric EQ editors (the EQ block and the Global EQ): "Reset gain to 0 dB" changes
// the gain only; "Reset band" puts the band's own fields (gain, frequency, Q, type, slope) back to the `def` the
// pedal documents for each node. Other bands and the block's switch are never touched. The bands have no
// per-band bypass in the tree, so there is nothing of that kind to preserve or reset.
import type { Tree } from "./model";
import { hasGain } from "./globalEq";

export type BandReset = "gain" | "band";
export const BAND_FIELDS = ["band", "freq", "q", "type", "slope"] as const;
const BAND_PATH = /^(.*\\eq_par)\\(band|freq|q|type|slope)_(\d+)$/;

/** Which band a parameter path belongs to, or null (a path outside any `eq_par` module). */
export function bandOf(path: string): { base: string; index: number } | null {
  const m = BAND_PATH.exec(path);
  return m ? { base: m[1], index: Number(m[3]) } : null;
}

/** Whether this band has a gain to reset: false for a low or high pass cut, which has a slope instead. */
export function bandHasGain(tree: Tree, base: string, index: number): boolean {
  const gain = tree.get(`${base}\\band_${index}`);
  return !!gain && hasGain(tree.get(`${base}\\type_${index}`)?.value);
}

/** The writes for one reset: only values that differ, only for this band, only fields that have a documented default. */
export function bandResetChanges(tree: Tree, base: string, index: number, what: BandReset): { path: string; value: unknown }[] {
  const out: { path: string; value: unknown }[] = [];
  const same = (a: unknown, b: unknown) => (typeof a === "number" && typeof b === "number" ? Math.abs(a - b) < 1e-9 : a === b);
  if (what === "gain") {
    const n = tree.get(`${base}\\band_${index}`);
    if (n && bandHasGain(tree, base, index) && !same(n.value, 0)) out.push({ path: n.path, value: 0 });
    return out;
  }
  for (const f of BAND_FIELDS) {
    const n = tree.get(`${base}\\${f}_${index}`);
    if (n && n.meta.def !== undefined && n.meta.def !== null && !same(n.value, n.meta.def)) out.push({ path: n.path, value: n.meta.def });
  }
  return out;
}
