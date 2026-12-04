import { describe, expect, it } from "vitest";
import fx from "../../public/tree.json";
import { Tree, blockParams, chainSlots, currentPreset, formatFloat, isBlockOn, isEditable, isModelPicker, isProtectedPath, modelOptions, presetLabel, presetList, sliderPos, validateModel, validateWrite, valueFromPos } from "./model";

const tree = () => new Tree(fx.nodes as any);

describe("tree", () => {
  it("indexes every node and its children", () => {
    const t = tree();
    expect(t.nodes.size).toBe(612);
    expect(t.children("root\\app\\gate").some((n) => n.name === "threshold")).toBe(true);
  });
  it("applies value changes and reports the count", () => {
    const t = tree();
    expect(t.apply([{ path: "root\\app\\gate\\on_off", value: "ON" }, { path: "root\\app\\gate\\on_off", value: "ON" }])).toBe(1);
    expect(isBlockOn(t, "root\\app\\gate")).toBe(true);
    expect(t.apply([{ path: "root\\nope", value: 1 }])).toBe(0);
  });
});

describe("presets", () => {
  it("lists named slots only and finds the current one", () => {
    const t = tree();
    const list = presetList(t);
    expect(list.length).toBe(36);
    expect(list[0]).toEqual({ index: 0, name: "Standard Clean Stereo - CR" });
    expect(currentPreset(t)).toBe("Standard Clean Stereo - CR");
  });
  it("labels banks like the device (01A, 01B, 01C, 02A…)", () => {
    expect([0, 1, 2, 3, 35].map(presetLabel)).toEqual(["01A", "01B", "01C", "02A", "12C"]);
  });
});

describe("signal chain", () => {
  it("reads slots from the router, keeping empty slots", () => {
    const slots = chainSlots(tree());
    expect(slots.map((s) => s.path)).toContain("root\\app\\amp");
    expect(slots.some((s) => s.path === null)).toBe(true);
    expect(slots[0].path).toBe("root\\app\\gate");
    expect(slots[0].node?.desc).toBe("Gate");
  });
});

describe("parameters", () => {
  it("formats floats with units and sensible decimals", () => {
    const t = tree();
    expect(formatFloat(t.get("root\\app\\gate\\threshold")!)).toBe("-60.0 dB");
  });
  it("slider position is within 0..1 for every float in the tree", () => {
    for (const n of tree().nodes.values()) if (n.type === "float") {
      const p = sliderPos(n);
      expect(p).toBeGreaterThanOrEqual(0);
      expect(p).toBeLessThanOrEqual(1);
    }
  });
  it("groups sub-folders of a block", () => {
    const g = blockParams(tree(), "root\\app\\mod");
    expect(g.params.length + g.groups.length).toBeGreaterThan(0);
  });
});

describe("slider inversion", () => {
  const floats = () => [...tree().nodes.values()].filter((n) => n.type === "float");
  it("round-trips value -> position -> value for every float in the fixture", () => {
    const fl = floats();
    expect(fl.length).toBe(306);
    let checked = 0, outOfRange = 0;
    for (const n of fl) {
      const { min, max } = n.meta;
      if (min === max) continue;
      const v = Number(n.value);
      if (v < min || v > max) { outOfRange++; continue; } // device quirk: two unused ctl address nodes hold 0 < min
      checked++;
      const back = valueFromPos(n, sliderPos(n), false);
      expect(Math.abs(back - v), n.path).toBeLessThanOrEqual(1e-9 * Math.max(1, Math.abs(max - min)));
    }
    expect(outOfRange).toBeLessThanOrEqual(2);
    expect(checked).toBeGreaterThan(290);
  });
  it("maps the ends to min/max and stays in range for any position (rounded too)", () => {
    for (const n of floats()) {
      const lo = Math.min(n.meta.min, n.meta.max), hi = Math.max(n.meta.min, n.meta.max);
      for (const p of [-1, 0, 0.001, 0.25, 0.5, 0.999, 1, 2, NaN]) {
        const v = valueFromPos(n, p);
        expect(v, n.path).toBeGreaterThanOrEqual(lo);
        expect(v, n.path).toBeLessThanOrEqual(hi);
      }
      const ends = [valueFromPos(n, 0, false), valueFromPos(n, 1, false)].sort((a, b) => a - b);
      expect(ends[0]).toBeCloseTo(lo, 5);
      expect(ends[1]).toBeCloseTo(hi, 5);
    }
  });
  it("is monotonic and honours a curved shape", () => {
    const curved = floats().find((n) => Math.abs(n.meta.shape - 0.5) > 0.01 && !n.meta.inv && n.meta.max > n.meta.min)!;
    expect(curved).toBeTruthy();
    const mid = valueFromPos(curved, 0.5, false);
    const linearMid = (curved.meta.min + curved.meta.max) / 2;
    expect(Math.abs(mid - linearMid)).toBeGreaterThan(1e-6);
    let prev = -Infinity;
    for (let i = 0; i <= 20; i++) { const v = valueFromPos(curved, i / 20, false); expect(v).toBeGreaterThanOrEqual(prev); prev = v; }
  });
});

describe("write validation", () => {
  const t = tree();
  const g = "root\\app\\gate\\threshold";
  it("accepts in-range floats, enum options", () => {
    expect(validateWrite(t, g, -20)).toBe(-20);
    expect(validateWrite(t, "root\\app\\gate\\on_off", "ON")).toBe("ON");
  });
  it("rejects out of range, non-finite, unknown options, unknown/read-only/protected nodes", () => {
    const { max } = t.get(g)!.meta;
    for (const v of [max + 1, NaN, Infinity, "x", null]) expect(() => validateWrite(t, g, v)).toThrow();
    expect(() => validateWrite(t, "root\\app\\gate\\on_off", "MAYBE")).toThrow();
    expect(() => validateWrite(t, "root\\nope", 1)).toThrow(/not found/);
    expect(() => validateWrite(t, "root\\sys\\_name", "x")).toThrow();
    expect(() => validateWrite(t, "root\\presets", [])).toThrow();
    expect(() => validateWrite(t, "root\\app\\router", [])).toThrow();
  });
  it("never offers an editor for protected, read-only or non-parameter nodes", () => {
    expect(isProtectedPath("root\\sys\\wifi")).toBe(true);
    expect(isProtectedPath("root\\presets")).toBe(true);
    expect(isProtectedPath("root\\app\\gate")).toBe(false);
    for (const n of t.nodes.values()) {
      if (isEditable(n)) {
        expect(["float", "enum"]).toContain(n.type);
        expect(n.name.startsWith("_")).toBe(false);
        expect(n.path.startsWith("root\\sys")).toBe(false);
        expect(n.path.startsWith("root\\presets")).toBe(false);
      }
    }
  });
});

describe("model pickers", () => {
  const t = tree();
  const amp = () => t.get("root\\app\\amp\\model")!;
  it("any plist with a list ref is a picker, except the preset", () => {
    const pickers = [...t.nodes.values()].filter(isModelPicker).map((n) => n.path).sort();
    expect(pickers).toEqual(["root\\app\\amp\\model", "root\\app\\amp\\nam2\\model", "root\\app\\drive\\model", "root\\app\\ir\\ir", "root\\app\\ir\\ir2\\ir"]);
    expect(isModelPicker(t.get("root\\app\\preset")!)).toBe(false);
  });
  it("lists the referenced names with empty slots hidden", () => {
    const raw = t.get("root\\nam_amp")!.value as string[];
    const opts = modelOptions(t, amp());
    expect(raw).toContain("");
    expect(opts).not.toContain("");
    expect(opts.length).toBe(raw.filter(Boolean).length);
    expect(opts).toContain("CR - British Clean");
    expect(modelOptions(t, t.get("root\\app\\ir\\ir")!)).toContain("CR - British Cab Origin");
    expect(modelOptions(t, t.get("root\\app\\drive\\model")!)).toContain("The Big Fuzzy");
  });
  it("validates selections like the core", () => {
    expect(validateModel(t, "root\\app\\amp\\model", "CR - Cali")).toBe("CR - Cali");
    for (const bad of ["", "Nope", "The Big Fuzzy", 3]) expect(() => validateModel(t, "root\\app\\amp\\model", bad)).toThrow();
    expect(() => validateModel(t, "root\\app\\preset", "Ambient Clean - CR")).toThrow();
    expect(() => validateModel(t, "root\\app\\amp\\gain", "x")).toThrow();
  });
});
