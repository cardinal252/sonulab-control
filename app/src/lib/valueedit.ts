import type { Node, Tree } from "./model";

/** Digits the editor works in: tenths at least (the pedal rounds to what it supports and the field then shows its answer). */
export function precision(node: Pick<Node, "meta">): number {
  const d = node.meta.decimals ?? node.meta.dec;
  return typeof d === "number" && d >= 1 ? Math.min(d, 6) : 1;
}

const round = (v: number, dec: number) => Number(v.toFixed(dec));

/** The largest upward jump one entry may make (a typed value, a reset or a wheel turn); larger ones are cut to this. */
export function maxRise(node: Pick<Node, "meta" | "path">): number | null {
  if (node.path === "root\\app\\output\\vol") return 20;
  if (node.path === "root\\app\\output\\pst\\level") return 6;
  return null;
}

/** Text for the edit field: the real precision, no unit. */
export function fieldText(node: Pick<Node, "meta" | "value">): string {
  return Number(node.value).toFixed(precision(node));
}

/**
 * Parse what the user typed. Either decimal separator, an optional unit suffix (a bare number in a "%" field is a percent).
 * Returns the value rounded to the supported precision, or an error message; never throws.
 */
export function parseEntry(node: Pick<Node, "meta">, text: string): { value: number } | { error: string } {
  const unit = typeof node.meta.unit === "string" ? node.meta.unit.trim() : "";
  let s = text.trim().replace(",", ".");
  if (unit && s.toLowerCase().endsWith(unit.toLowerCase())) s = s.slice(0, -unit.length).trim();
  if (!/^[+-]?(\d+\.?\d*|\.\d+)$/.test(s)) return { error: "Enter a number" };
  const min = Number(node.meta.min ?? 0), max = Number(node.meta.max ?? 1);
  const v = round(Number(s), precision(node));
  if (v < min || v > max) return { error: `Must be between ${min} and ${max}${unit ? " " + unit : ""}` };
  return { value: v };
}

/** One step from `from`: a whole unit (1 %, 1 dB, 1 BPM), or a tenth of one when `fine`. Clamped to the range. */
export function stepValue(node: Pick<Node, "meta">, from: number, dir: 1 | -1, fine: boolean): number {
  const min = Number(node.meta.min ?? 0), max = Number(node.meta.max ?? 1);
  return Math.min(max, Math.max(min, round(from + dir * (fine ? 0.1 : 1), 1)));
}

/** The documented default (`def`), or null when the node has none. */
export function defaultOf(node: Pick<Node, "meta">): number | null {
  return typeof node.meta.def === "number" ? node.meta.def : null;
}

/** Whether an external MIDI clock currently drives the global tempo (the clock control points at it and is non-zero). */
export function externalClockActive(tree: Tree | null | undefined, node: Pick<Node, "path">): boolean {
  if (!tree || node.path !== "root\\app\\output\\tempo_bpm") return false;
  for (const n of tree.nodes.values()) {
    if (n.type === "ctrl" && n.meta.src === "midick" && n.meta.ref === node.path) return Number(n.value) !== 0;
  }
  return false;
}

/** Cap an upward jump in output level; returns the value to send and a notice when it was cut. */
export function limitRise(node: Pick<Node, "meta" | "path">, current: number, target: number): { value: number; note?: string } {
  const cap = maxRise(node);
  if (cap === null || target - current <= cap) return { value: target };
  const unit = node.meta.unit ? ` ${node.meta.unit}` : "";
  return { value: round(current + cap, precision(node)), note: `Raised by ${cap}${unit} only; repeat to go further.` };
}

/** Accumulates wheel deltas so a trackpad's stream of small events makes one step per ~40 px, and a mouse notch one step. */
export class WheelAccumulator {
  #acc = 0;
  /** Returns the whole steps now due (negative for scrolling down). */
  add(deltaY: number, deltaMode = 0): number {
    const px = deltaMode === 1 ? deltaY * 40 : deltaMode === 2 ? deltaY * 400 : deltaY;
    this.#acc += px;
    const steps = Math.trunc(this.#acc / 40);
    this.#acc -= steps * 40;
    return -steps;
  }
}
