import { describe, expect, it } from "vitest";
import fx from "../../public/tree.json";
import { Tree } from "./model";
import { blockView } from "./views";

const tree = (v2 = "OFF", mode = "Transpose") => {
  const t = new Tree(fx.nodes as any);
  t.apply([{ path: "root\\app\\pitch\\v2folder\\on_off", value: v2 }, { path: "root\\app\\pitch\\mode", value: mode }]);
  return t;
};
const PITCH = "root\\app\\pitch";
const labels = (v: ReturnType<typeof blockView>) => v!.map((s) => [s.title, s.params.map((p) => p.label)]);

describe("pitch views", () => {
  it("Virtual Capo: capo, fine tune, pan; dry/wet mix, hi-cut and mode only", () => {
    expect(labels(blockView(tree(), PITCH))).toEqual([
      ["Pitch", ["Capo (semitones)", "Fine tune", "Pan"]],
      ["Mix", ["Dry mix", "Wet mix", "Hi-cut", "Mode"]],
    ]);
  });
  it("hides min/max pitch and position unless the mode is Expression", () => {
    const hidden = ["Min Pitch", "Max Pitch", "Position"];
    const all = (v: ReturnType<typeof blockView>) => v!.flatMap((s) => s.params.map((p) => p.label));
    expect(all(blockView(tree(), PITCH)).some((l) => hidden.includes(l))).toBe(false);
    expect(hidden.every((l) => all(blockView(tree("OFF", "Expression"), PITCH)).includes(l))).toBe(true);
  });
  it("Dual Detune: two voices with detune, pan and wet mix each, bound to the right nodes", () => {
    const v = blockView(tree("ON"), PITCH)!;
    expect(labels(v)).toEqual([
      ["Voice 1", ["Detune", "Pan", "Wet mix"]],
      ["Voice 2", ["Detune", "Pan", "Wet mix"]],
    ]);
    expect(v[0].params.map((p) => p.node.path)).toEqual([`${PITCH}\\detune`, `${PITCH}\\pan`, `${PITCH}\\lvl1`]);
    expect(v[1].params.map((p) => p.node.path)).toEqual([`${PITCH}\\v2folder\\detune`, `${PITCH}\\v2folder\\pan`, `${PITCH}\\v2folder\\lvl`]);
  });
  it("other blocks use the generic layout", () => {
    expect(blockView(tree(), "root\\app\\gate")).toBeNull();
  });
});

describe("pitch views on a sparse tree", () => {
  it("omits parameters the tree lacks", () => {
    const t = new Tree([{ path: "root\\app\\pitch\\pitch", meta: { desc: "Pitch" } }]);
    expect(labels(blockView(t, PITCH))).toEqual([["Pitch", ["Capo (semitones)"]], ["Mix", []]]);
  });
  it("falls back to the node's own description when no label is given", () => {
    const t = tree("ON");
    expect(blockView(t, PITCH)![0].params[0].label).toBe(t.get(`${PITCH}\\detune`)!.desc);
  });
});
