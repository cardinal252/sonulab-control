import type { Node, Tree } from "./model";
import { t } from "./i18n.svelte";

/** Digits the pedal displays for this value (whole, tenths, hundredths…), as `formatFloat` chooses them. */
export function precision(node: Pick<Node, "meta"> & { value?: unknown }): number {
  const d = node.meta.decimals ?? node.meta.dec;
  if (typeof d === "number" && d >= 0) return Math.min(d, 5);
  const v = Math.abs(Number(node.value));
  return v >= 100 ? 0 : v >= 10 ? 1 : 2;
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
export function parseEntry(node: Pick<Node, "meta"> & { value?: unknown }, text: string): { value: number } | { error: string } {
  const unit = typeof node.meta.unit === "string" ? node.meta.unit.trim() : "";
  let s = text.trim().replace(",", ".");
  if (unit && s.toLowerCase().endsWith(unit.toLowerCase())) s = s.slice(0, -unit.length).trim();
  if (!/^[+-]?(\d+\.?\d*|\.\d+)$/.test(s)) return { error: t("editor.ctl.enterNumber") };
  const min = Number(node.meta.min ?? 0), max = Number(node.meta.max ?? 1);
  const v = round(Number(s), precision(node) + 1); // one digit finer than shown is a fine step; the pedal decides what it keeps
  if (v < min || v > max) return { error: unit ? t("editor.ctl.betweenUnit", { min, max, unit }) : t("editor.ctl.between", { min, max }) };
  return { value: v };
}

/** One step from `from`: one displayed unit (1, 0.1 or 0.01 by the value's own precision), or a tenth of that when `fine`. */
export function stepValue(node: Pick<Node, "meta"> & { value?: unknown }, from: number, dir: 1 | -1, fine: boolean): number {
  const min = Number(node.meta.min ?? 0), max = Number(node.meta.max ?? 1);
  const dec = precision(node) + (fine ? 1 : 0);
  return Math.min(max, Math.max(min, round(from + dir * 10 ** -dec, dec)));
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
export function limitRise(node: Pick<Node, "meta" | "path"> & { value?: unknown }, current: number, target: number): { value: number; note?: string } {
  const cap = maxRise(node);
  if (cap === null || target - current <= cap) return { value: target };
  const unit = node.meta.unit ? ` ${node.meta.unit}` : "";
  return { value: round(current + cap, precision(node)), note: t("editor.ctl.raised", { amount: `${cap}${unit}` }) };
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
