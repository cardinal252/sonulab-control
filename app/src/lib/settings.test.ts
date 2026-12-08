import { describe, expect, it } from "vitest";
import fx from "../../public/tree.json";
import { Tree } from "./model";
import { SECTION_LABELS, isStatus, maskId, settingOption, settingsSections } from "./settings";

describe("headphones setting", () => {
  it("shows plain option names and explains the group, keeping the values sent unchanged", () => {
    const t = new Tree(fx.nodes as any);
    const n = t.get("root\\settings\\misc\\headp")!;
    expect(n.meta.options).toEqual(["STEREO", "MONO/L"]);
    expect(settingOption(n, "STEREO")).toBe("Stereo");
    expect(settingOption(n, "MONO/L")).toBe("Mono / L");
    const out = settingsSections(t).find((x) => x.id === "io")!.groups.find((g) => g.title === "Output")!;
    expect(out.nodes[0].path).toBe(n.path);
    expect(out.note).toMatch(/Headphones/);
  });
});

describe("settings sections", () => {
  it("lists every section and drops groups without nodes", () => {
    const s = settingsSections(new Tree(fx.nodes as any));
    expect(s.map((x) => x.label)).toEqual([...SECTION_LABELS]);
    expect(s.every((x) => x.groups.every((g) => g.nodes.length > 0))).toBe(true);
    expect(s.find((x) => x.id === "ctl")!.groups.length).toBeGreaterThan(0);
  });
  it("titles controllers from the tree, or numbers them when the tree is bare", () => {
    const named = new Tree([{ path: "root\\settings\\misc\\ctl3", meta: { desc: "Pedal X" } }, { path: "root\\settings\\misc\\ctl3\\src", meta: {} }]);
    expect(settingsSections(named).find((x) => x.id === "ctl")!.groups[0].title).toBe("Pedal X");
    const bare = new Tree([{ path: "root\\settings\\misc\\ctl4\\src", meta: {} }]);
    expect(settingsSections(bare).find((x) => x.id === "ctl")!.groups[0].title).toBe("Global Controller 2");
  });
  it("treats underscore nodes as status rows", () => {
    const t = new Tree(fx.nodes as any);
    expect(isStatus(t.get("root\\sys\\_name")!)).toBe(true);
    expect(isStatus(t.get("root\\app\\gate\\threshold")!)).toBe(false);
  });
});

describe("maskId", () => {
  it("shows only the last four characters", () => {
    expect(maskId("ABCDEF123456")).toBe("•••• 3456");
  });
  it("shows a dash for nothing", () => {
    expect([maskId(""), maskId(null), maskId(undefined)]).toEqual(["–", "–", "–"]);
  });
});
