import { describe, expect, it } from "vitest";
import fx from "../../public/tree.json";
import { Tree } from "./model";
import { midiMap, midiTargetName, presetSlotName } from "./midimap";

const tree = () => new Tree(fx.nodes as any);

describe("MIDI map", () => {
  it("names preset slots 01A, 01B, 01C, 02A …", () => {
    expect([0, 1, 2, 3, 59].map(presetSlotName)).toEqual(["01A", "01B", "01C", "02A", "20C"]);
  });
  it("turns target paths into names a person would use", () => {
    const t = tree();
    expect(midiTargetName(t, "root\\pst_up")).toBe("Next preset");
    expect(midiTargetName(t, "root\\app\\output\\vol")).toBe("Global volume");
    expect(midiTargetName(t, "root\\app\\drive\\on_off")).toBe("Overdrive on/off");
    expect(midiTargetName(t, "root\\settings\\tuner\\on_off")).toBe("Tuner on/off");
  });
  it("reads the CC list sorted by number, the PC map and the clock from the tree", () => {
    const m = midiMap(tree());
    expect(m.cc.length).toBeGreaterThan(0);
    expect(m.cc.map((r) => r.cc)).toEqual([...m.cc.map((r) => r.cc)].sort((a, b) => a - b));
    expect(m.cc.every((r) => r.target.length > 0)).toBe(true);
    expect(m.clock).toBeTruthy();
    expect(m.pc[0]).toEqual({ preset: "01A", program: 0 });
    expect(m.channel).toBe("0");
  });
});
