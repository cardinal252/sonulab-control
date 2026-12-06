// The Master block's Global EQ: a switch and four parametric bands, drawn as one curve.
// Paths and node names are from a capture of VoidX through the recording proxy on a real pedal
// (firmware 2.2.4, 2026-12-06): `global_eq` is a vfolder with on_off and an `eq_par` module holding
// band_N (gain dB), freq_N, q_N, type_N and a hidden slope_N, like the Parametric EQ block. VoidX writes
// plain values (about 50 a second while dragging). Writing it from this app is NOT yet enabled on
// hardware: see docs/write-policy.md.
import type { Node, Tree } from "./model";

export const GLOBAL_EQ = "root\\app\\output\\global_eq";
export const GLOBAL_EQ_BANDS = `${GLOBAL_EQ}\\eq_par`;

export interface EqBand { index: number; gain?: Node; freq?: Node; q?: Node; type?: Node; slope?: Node }
export interface GlobalEq { base: string; on?: Node; bands: EqBand[]; paths: Set<string> }

/** The Global EQ's nodes, or null when this pedal's tree has none. */
export function globalEq(tree: Tree | null | undefined): GlobalEq | null {
  if (!tree?.get(GLOBAL_EQ)) return null;
  const bands: EqBand[] = [];
  const paths = new Set<string>();
  for (let i = 0; ; i++) {
    const get = (k: string) => tree.get(`${GLOBAL_EQ_BANDS}\\${k}_${i}`);
    const band: EqBand = { index: i, gain: get("band"), freq: get("freq"), q: get("q"), type: get("type"), slope: get("slope") };
    if (!band.gain && !band.freq) break;
    bands.push(band);
  }
  const on = tree.get(`${GLOBAL_EQ}\\on_off`);
  for (const p of tree.nodes.keys()) if (p.startsWith(`${GLOBAL_EQ}\\`)) paths.add(p);
  return bands.length ? { base: GLOBAL_EQ, on, bands, paths } : null;
}

export const F_RATE = 48000;

/** Gain in dB of one band at `f` Hz (RBJ biquads; LPS/HPS are low/high shelves, BP a bell, LP/HP cuts). */
export function bandDb(type: string, gainDb: number, freq: number, q: number, f: number, slope = 12): number {
  if (type === "LP" || type === "HP") {
    // 6 dB/oct is one pole; each further 12 dB/oct adds a Butterworth-style biquad (the first one keeps Q).
    const n = Math.max(1, Math.round(slope / 6));
    let db = n % 2 ? poleDb(type, freq, f) : 0;
    for (let k = 0; k < Math.floor(n / 2); k++) db += biquadDb(type, 0, freq, k === 0 ? q : 0.7071, f);
    return db;
  }
  return biquadDb(type, gainDb, freq, q, f);
}

/** First-order low/high pass magnitude in dB. */
function poleDb(type: string, freq: number, f: number): number {
  const r = f / freq;
  return type === "LP" ? -10 * Math.log10(1 + r * r) : 10 * Math.log10((r * r) / (1 + r * r));
}

function biquadDb(type: string, gainDb: number, freq: number, q: number, f: number): number {
  const w0 = (2 * Math.PI * freq) / F_RATE;
  const cos = Math.cos(w0), sin = Math.sin(w0);
  const Q = Math.max(0.05, q);
  const A = Math.pow(10, gainDb / 40);
  const alpha = sin / (2 * Q);
  let b: number[], a: number[];
  switch (type) {
    case "LP": b = [(1 - cos) / 2, 1 - cos, (1 - cos) / 2]; a = [1 + alpha, -2 * cos, 1 - alpha]; break;
    case "HP": b = [(1 + cos) / 2, -(1 + cos), (1 + cos) / 2]; a = [1 + alpha, -2 * cos, 1 - alpha]; break;
    case "LPS": case "HPS": {
      const s = 2 * Math.sqrt(A) * alpha, lo = type === "LPS", k = lo ? 1 : -1;
      b = [A * ((A + 1) - k * (A - 1) * cos + s), k * 2 * A * ((A - 1) - k * (A + 1) * cos), A * ((A + 1) - k * (A - 1) * cos - s)];
      a = [(A + 1) + k * (A - 1) * cos + s, -k * 2 * ((A - 1) + k * (A + 1) * cos), (A + 1) + k * (A - 1) * cos - s];
      break;
    }
    default: b = [1 + alpha * A, -2 * cos, 1 - alpha * A]; a = [1 + alpha / A, -2 * cos, 1 - alpha / A];
  }
  const w = (2 * Math.PI * f) / F_RATE;
  const mag = (c: number[]) => {
    const re = c[0] + c[1] * Math.cos(w) + c[2] * Math.cos(2 * w), im = -(c[1] * Math.sin(w) + c[2] * Math.sin(2 * w));
    return Math.hypot(re, im);
  };
  const db = 20 * Math.log10(mag(b) / mag(a));
  return Number.isFinite(db) ? db : 0;
}

/** Position 0..1 of `f` on a log axis between lo and hi. */
export const freqPos = (f: number, lo: number, hi: number) => Math.min(1, Math.max(0, Math.log(f / lo) / Math.log(hi / lo)));
export const freqAt = (pos: number, lo: number, hi: number) => lo * Math.pow(hi / lo, Math.min(1, Math.max(0, pos)));
/** Cuts have no gain (they have a slope instead): dragging them moves only the frequency. */
export const hasGain = (type: unknown) => type !== "LP" && type !== "HP";
/** Slope in dB per octave from a value like "12dB/oct" (12 when unreadable). */
export const slopeDb = (v: unknown) => { const n = parseInt(String(v), 10); return Number.isFinite(n) && n > 0 ? n : 12; };
