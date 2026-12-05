import { describe, expect, it } from "vitest";
import fx from "../../public/tree.json";
import { Tree } from "./model";
import { midiMap, midiTargetName, presetSlotName } from "./midimap";

const tree = () => new Tree(fx.nodes as any);

describe("MIDI map", () => {
  it("names preset slots 01A, 01B, 01C, 02A …", () => {
    expect([0, 1, 2, 3, 59].map((i) => presetSlotName(i))).toEqual(["01A", "01B", "01C", "02A", "20C"]);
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

const tiny = (nodes: [string, Record<string, unknown>][]) => new Tree(nodes.map(([path, meta]) => ({ path, meta })));

describe("MIDI map edge cases", () => {
  it("names nested parameters from the folder, or the folder key when it has no description", () => {
    const t = tiny([
      ["root\\app\\mod\\fold", { desc: "Folder One" }],
      ["root\\app\\mod\\fold\\rate", { desc: "Speed" }],
      ["root\\app\\mod\\fold\\depth", {}],
      ["root\\app\\mod\\other\\depth", {}],
    ]);
    expect(midiTargetName(t, "root\\app\\mod\\fold\\rate")).toBe("Folder One Speed");
    expect(midiTargetName(t, "root\\app\\mod\\fold\\depth")).toBe("Folder One depth");
    expect(midiTargetName(t, "root\\app\\mod\\other\\depth")).toBe("Other depth");
    expect(midiTargetName(t, "root\\app\\mod\\fold\\on_off")).toBe("Folder One on/off");
    expect(midiTargetName(t, "root\\app\\mod\\gone\\max_level")).toBe("Gone Max level"); // neither node exists
  });
  it("uses the node description, or the raw path, outside the app tree", () => {
    const t = tiny([["root\\x", { desc: "Ex" }]]);
    expect(midiTargetName(t, "root\\pst_down")).toBe("Previous preset");
    expect(midiTargetName(t, "root\\x")).toBe("Ex");
    expect(midiTargetName(t, "root\\y")).toBe("root\\y");
  });
  it("is empty without controllers, channel or clock", () => {
    expect(midiMap(tiny([]))).toEqual({ channel: null, cc: [], pc: [], clock: null });
  });
  it("ignores non-array PC data and CC entries with no usable number, and clocks without a target", () => {
    const t = tiny([
      ["root\\c1", { type: "ctrl", src: "midipc", value: 7 }],
      ["root\\c2", { type: "ctrl", src: "midicc", ref: "root\\pst_up", value: "nan" }],
      ["root\\c3", { type: "ctrl", src: "midick" }],
    ]);
    const m = midiMap(t);
    expect(m.pc).toEqual([]);
    expect(m.cc).toEqual([]);
    expect(m.clock).toBeNull();
  });
  it("keeps the first PC slot and every mapped one", () => {
    const t = tiny([["root\\c", { type: "ctrl", src: "midipc", value: [0, 0, 5] }]]);
    expect(midiMap(t).pc).toEqual([{ preset: "01A", program: 0 }, { preset: "01C", program: 5 }]);
  });
});
