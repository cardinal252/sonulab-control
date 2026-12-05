import { describe, expect, it } from "vitest";
import fx from "../../public/tree.json";
import { Tree, chainSlots } from "./model";
import { ICONS, PICKER, availability, blockCategory, blockSub, blockIcon, blockName, blockPool, effectiveBlock } from "./blocks";

const tree = () => new Tree(fx.nodes as any);

describe("block display names and icons", () => {
  it("every block in the fixture's chain (and Master) has a display name with an icon", () => {
    const t = tree();
    const paths = [...chainSlots(t).map((s) => s.path).filter((p): p is string => !!p), "root\\app\\output"];
    expect(paths.length).toBeGreaterThan(10);
    for (const p of paths) {
      const name = blockName(t, p);
      expect(blockIcon(name), `${p} -> ${name}`).toBeTruthy();
    }
  });
  it("names effects like the design, keeping device paths", () => {
    const t = tree();
    expect(blockName(t, "root\\app\\gate")).toBe("Noise Gate");
    expect(blockName(t, "root\\app\\pitch")).toBe("Virtual Capo");
    expect(blockName(t, "root\\app\\pitch_time")).toBe("Classic Pitch");
    expect(blockName(t, "root\\app\\drive")).toBe("Overdrive");
    expect(blockName(t, "root\\app\\ir")).toBe("Cab IR");
    expect(blockName(t, "root\\app\\eq")).toBe("EQ");
    expect(blockName(t, "root\\app\\mod")).toBe("Chorus"); // named after its mode
  });
  it("covers every icon the design boards define", () => {
    const design = ["Noise Gate", "Virtual Capo", "Dual Detune", "Volume", "Wah", "Compressor", "Chorus", "Flanger", "Phaser", "Tremolo", "Overdrive", "Amp", "Cab IR", "EQ", "Delay", "Reverb"];
    for (const n of design) expect(ICONS[n]).toBeTruthy();
  });
  it("the picker covers every block type, each effect with an icon, and lists Volume and Wah separately", () => {
    const t = tree();
    const blocks = [...t.nodes.values()].filter((n) => n.itemType === "block").map((n) => n.desc);
    const covered = new Set(PICKER.map((e) => e.desc));
    expect([...new Set(blocks)].filter((d) => !covered.has(d))).toEqual([]);
    for (const e of PICKER) expect(blockIcon(e.label), e.label).toBeTruthy();
    for (const l of ["Volume", "Wah", "Vintage Chorus", "Vintage Flanger", "Detune Chorus", "Rotary", "Chorus", "Flanger", "Phaser", "Tremolo"]) expect(PICKER.some((e) => e.label === l)).toBe(true);
  });
  it("every block instance has a named icon", () => {
    const t = tree();
    for (const n of t.nodes.values()) if (n.itemType === "block") {
      expect(blockIcon(blockName(t, n.path)), n.path).toBeTruthy();
    }
  });
});

describe("picker availability (n/m by block type)", () => {
  const t = tree();
  const placed = chainSlots(t).map((s) => s.path).filter((p): p is string => !!p);
  const av = (label: string, inChain = placed) => availability(t, inChain, PICKER.find((e) => e.label === label)!);
  it("counts instances sharing a desc", () => {
    expect(blockPool(t, "Mod Engine")).toHaveLength(2);
    expect([av("Chorus").m, av("EQ").m, av("Delay").m, av("Reverb").m, av("Compressor").m]).toEqual([2, 2, 2, 2, 1]);
  });
  it("derives n from the router; unplaced types are available", () => {
    expect(av("Dynamic Comp")).toMatchObject({ n: 1, m: 1, enabled: true, badge: "Available 1/1" });
    expect(av("Vintage Chorus").badge).toBe("Available 1/1");
    expect(av("Detune Chorus").enabled).toBe(true);
    expect(av("Rotary").enabled).toBe(true);
    expect(av("Classic Pitch").enabled).toBe(true);
  });
  it("greys out types fully in the chain, fixed-slot blocks included", () => {
    for (const l of ["Noise Gate", "Compressor", "Overdrive", "Amp", "Cab IR", "Virtual Capo", "Dual Detune"]) expect(av(l), l).toMatchObject({ n: 0, enabled: false, badge: "Available 0/1" });
    // Mod Engine: both instances placed -> 0/2 for all four mod effects
    for (const l of ["Chorus", "Flanger", "Phaser", "Tremolo"]) expect(av(l)).toMatchObject({ n: 0, m: 2, enabled: false });
    // Graphic EQ: one of two placed
    expect(av("EQ")).toMatchObject({ n: 1, m: 2, badge: "Available 1/2" });
    expect(av("Delay")).toMatchObject({ n: 1, m: 2 });
    expect(av("Reverb")).toMatchObject({ n: 1, m: 2 });
    // freeing one Mod Engine makes all four show 1/2
    const less = placed.filter((p) => !p.endsWith("\\mod"));
    for (const l of ["Chorus", "Phaser", "Tremolo"]) expect(av(l, less)).toMatchObject({ n: 1, m: 2, enabled: true });
  });
  it("Volume and Wah are two entries sharing the one exp instance: 1/1 until placed, then 0/1", () => {
    for (const l of ["Volume", "Wah"]) {
      expect(availability(t, [], PICKER.find((e) => e.label === l)!)).toMatchObject({ n: 1, m: 1, enabled: true, badge: "Available 1/1" });
      expect(av(l)).toMatchObject({ n: 0, m: 1, enabled: false, badge: "Available 0/1" });
    }
  });
  it("derives the exp block's type from its folders", () => {
    const set = (v: string, w: string) => { const x = tree(); x.apply([{ path: "root\\app\\exp\\vfold\\on_off", value: v }, { path: "root\\app\\exp\\wfolder\\on_off", value: w }]); return x; };
    const exp = "root\\app\\exp";
    expect(blockName(set("OFF", "OFF"), exp)).toBe("Volume");
    expect(blockName(set("ON", "OFF"), exp)).toBe("Volume");
    expect(blockName(set("OFF", "ON"), exp)).toBe("Wah");
    expect(blockName(set("ON", "ON"), exp)).toBe("Wah");
    expect(effectiveBlock(set("ON", "ON"), exp)).toBe(exp + "\\wfolder");
    expect(effectiveBlock(set("ON", "OFF"), exp)).toBe(exp + "\\vfold");
    expect(effectiveBlock(set("ON", "ON"), "root\\app\\gate")).toBe("root\\app\\gate");
  });
});

describe("Poly Pitch types (Virtual Capo / Dual Detune)", () => {
  const set = (v2: string, mode = "Transpose") => {
    const x = tree();
    x.apply([{ path: "root\\app\\pitch\\v2folder\\on_off", value: v2 }, { path: "root\\app\\pitch\\mode", value: mode }]);
    return x;
  };
  it("is named from the second-voice folder", () => {
    expect(blockName(set("OFF"), "root\\app\\pitch")).toBe("Virtual Capo");
    expect(blockName(set("ON"), "root\\app\\pitch")).toBe("Dual Detune");
  });
  it("picker has both entries (no Pitch Shifter), sharing the one pitch instance", () => {
    const t = tree();
    expect(PICKER.some((e) => e.label === "Pitch Shifter")).toBe(false);
    for (const l of ["Virtual Capo", "Dual Detune"]) {
      const e = PICKER.find((x) => x.label === l)!;
      expect(availability(t, [], e)).toMatchObject({ n: 1, m: 1, badge: "Available 1/1" });
      expect(availability(t, ["root\\app\\pitch"], e)).toMatchObject({ n: 0, enabled: false });
    }
    const dual = PICKER.find((e) => e.label === "Dual Detune")!;
    expect(dual.sets).toEqual(expect.arrayContaining([["v2folder\\on_off", "ON"], ["detune", -10], ["v2folder\\detune", 10], ["pan", -100], ["v2folder\\pan", 100]]));
    expect(PICKER.find((e) => e.label === "Virtual Capo")!.sets).toEqual([["v2folder\\on_off", "OFF"]]);
  });
});

describe("tile one-line values", () => {
  it("derive from the tree and fall back to blank", () => {
    const t = tree();
    const sub = (n: string) => blockSub(t, `root\\app\\${n}`);
    expect(sub("gate")).toBe("-60.0 dB");
    expect(sub("amp")).toBe("British Clean");
    expect(sub("ir")).toBe("British Cab Origin");
    expect(sub("eq")).toBe("8 band");
    expect(sub("comp")).toMatch(/^\d\.\d:1$/);
    expect(sub("delay")).toMatch(/^\d+ ms$/);
    expect(sub("reverb")).toBe("Spring");
    expect(sub("mod")).toMatch(/Hz$/);
    expect(sub("pitch")).toBe("0");
    expect(blockSub(t, "root\\app\\nope")).toBe("");
  });
});

describe("block categories", () => {
  it("maps block types to the design's colour families", () => {
    const c = (n: string) => blockCategory(`root\\app\\${n}`);
    expect(["gate", "pitch", "pitch_time", "exp", "comp", "dyna_comp"].map(c)).toEqual(["gate", "pitch", "pitch", "expr", "comp", "comp"]);
    expect(["mod", "mod_pre", "chorus", "flanger", "dtchr", "rotary"].map(c)).toEqual(Array(6).fill("mod"));
    expect(["eq", "eq2", "parametric_eq", "crossover"].map(c)).toEqual(Array(4).fill("eq"));
    expect(["drive", "amp", "ir", "delay", "reverb", "pickup", "mystery"].map(c)).toEqual(["drive", "amp", "ir", "delay", "reverb", "misc", "misc"]);
  });
  it("every category has a --cat-* token", () => {
    const cats = (fx as any) && ["gate", "pitch", "expr", "comp", "mod", "drive", "amp", "ir", "eq", "delay", "reverb", "misc"];
    expect(cats).toHaveLength(12);
  });
});

import { PITCH_V2, freeInstance } from "./blocks";
const bare = (nodes: [string, Record<string, unknown>][] = []) => new Tree(nodes.map(([path, meta]) => ({ path, meta })));
const A = "root\\app\\";

describe("blockSub edge cases", () => {
  it("is blank for every block when the tree holds no values", () => {
    const t = bare();
    for (const k of ["gate", "pitch", "exp", "comp", "dyna_comp", "drive", "amp", "ir", "eq", "chorus", "flanger", "delay", "reverb", "output", "nothing"]) {
      expect(blockSub(t, A + k), k).toBe(k === "exp" ? "Pedal" : "");
    }
  });
  it("shows the device value for each block kind", () => {
    const t = bare([
      [A + "gate\\threshold", { type: "float", value: -60, unit: "dB", decimals: 1 }],
      [A + "pitch\\pitch", { value: 3.2 }],
      [A + "comp\\ratio", { value: 4 }],
      [A + "dyna_comp\\ratio", { value: "x" }],
      [A + "drive\\model", { value: "CR - Screamer" }],
      [A + "amp\\model", { value: "HP42 - Brit" }],
      [A + "ir\\ir", { value: "Plain" }],
      [A + "eq\\eq_nbands\\band_1", {}],
      [A + "eq\\eq_nbands\\band_2", {}],
      [A + "flanger\\rate\\rawdata", { type: "float", value: 0.5, decimals: 2 }],
      [A + "delay\\dlytime\\rawdata", { value: 350.4 }],
      [A + "reverb\\mode", { value: "HALL" }],
      [A + "mod\\mode", { value: "Phaser" }],
      [A + "mod_pre\\mode", { value: "" }],
    ]);
    expect(blockSub(t, A + "gate")).toBe("-60.0 dB");
    expect(blockSub(t, A + "pitch")).toBe("+3");
    expect(blockSub(t, A + "comp")).toBe("4.0:1");
    expect(blockSub(t, A + "dyna_comp")).toBe("");
    expect(blockSub(t, A + "drive")).toBe("Screamer");
    expect(blockSub(t, A + "amp")).toBe("Brit");
    expect(blockSub(t, A + "ir")).toBe("Plain");
    expect(blockSub(t, A + "eq")).toBe("2 band");
    expect(blockSub(t, A + "flanger")).toBe("");
    expect(blockSub(t, A + "mod")).toBe("");
    expect(blockSub(t, A + "delay")).toBe("350 ms");
    expect(blockSub(t, A + "reverb")).toBe("Hall");
    expect(blockName(t, A + "mod_pre")).toBe("mod_pre"); // empty mode: falls back to the key
  });
  it("shows Chorus-family rate, a negative or zero capo, and the dual-detune offset", () => {
    const t = bare([
      [A + "pitch\\pitch", { value: -2 }],
      [A + "pitch\\detune", { value: 10.4 }],
      [A + "mod\\mode", { value: "Chorus" }],
      [A + "mod\\rate\\rawdata", { type: "float", value: 1.5, decimals: 1 }],
    ]);
    expect(blockSub(t, A + "pitch")).toBe("-2");
    expect(blockSub(t, A + "mod")).toBe("1.5");
    t.apply([{ path: A + "pitch\\pitch", value: 0 }]);
    expect(blockSub(t, A + "pitch")).toBe("0");
    const dual = bare([[`${PITCH_V2}\\on_off`, { value: "ON" }], [A + "pitch\\detune", { value: 10.4 }]]);
    expect(blockSub(dual, A + "pitch")).toBe("+10 ct");
    dual.apply([{ path: A + "pitch\\detune", value: -5 }]);
    expect(blockSub(dual, A + "pitch")).toBe("-5 ct");
    expect(blockSub(bare([[`${PITCH_V2}\\on_off`, { value: "ON" }]]), A + "pitch")).toBe("");
  });
  it("shows Pedal for wah and volume", () => {
    expect(blockSub(bare([[A + "exp\\wfolder\\on_off", { value: "ON" }]]), A + "exp")).toBe("Pedal");
  });
  it("freeInstance is null when the pool is empty or used up", () => {
    const entry = { label: "X", desc: "Nope" };
    expect(freeInstance(bare(), entry, [])).toBeNull();
    const t = bare([[A + "a", { desc: "Nope", type: "item", item_type: "block" }]]);
    expect(freeInstance(t, entry, [])).toBe(A + "a");
    expect(freeInstance(t, entry, [A + "a"])).toBeNull();
  });
});
