import { describe, expect, it } from "vitest";
import fx from "../../public/tree.json";
import { Tree } from "./model";
import { ROUTER } from "./chain";
import { captureSnapshot, diffSnapshots, missingModels, parseSnapshot, planApply, serializeSnapshot, snapshotFileName, MAX_SNAPSHOT_BYTES } from "./snapshot";

const fresh = () => new Tree(structuredClone(fx.nodes) as never);
const GATE = "root\\app\\gate\\threshold";

describe("capture", () => {
  it("holds editable preset parameters, the chain and the models, but never globals, controllers or the preset slot", () => {
    const s = captureSnapshot(fresh(), { name: "X", firmware: "2.2.4", now: new Date("2026-12-06T10:00:00Z") });
    expect(s.created).toBe("2026-12-06T10:00:00.000Z");
    expect(s.values[GATE]).toBe(-60);
    expect(s.router).toEqual(fresh().get(ROUTER)!.value);
    expect(Object.keys(s.models)).toContain("root\\app\\amp\\model");
    const keys = [...Object.keys(s.values), ...Object.keys(s.models)];
    expect(keys.some((k) => k === "root\\app\\preset" || k === ROUTER)).toBe(false);
    expect(keys.some((k) => /\\ctl\d+/.test(k))).toBe(false);
    expect(keys).not.toContain("root\\app\\output\\vol");
    expect(keys).not.toContain("root\\app\\output\\tempo_bpm");
    expect(keys.every((k) => k.startsWith("root\\app\\"))).toBe(true);
  });
});

describe("file round trip", () => {
  it("serialises and parses to the same snapshot", () => {
    const s = captureSnapshot(fresh(), { name: "Brit Lead" });
    expect(parseSnapshot(serializeSnapshot(s))).toEqual(s);
  });
  it("refuses anything that is not a valid snapshot", () => {
    const good = JSON.parse(serializeSnapshot(captureSnapshot(fresh(), { name: "A" })));
    const bad = (m: Record<string, unknown>) => () => parseSnapshot(JSON.stringify({ ...good, ...m }));
    expect(() => parseSnapshot("nope")).toThrow(/valid JSON/);
    expect(() => parseSnapshot("[]")).toThrow(/not a preset snapshot/);
    expect(bad({ format: "other" })).toThrow(/not a preset snapshot/);
    expect(bad({ version: 2 })).toThrow(/version 2/);
    expect(bad({ name: "" })).toThrow(/name/);
    expect(bad({ name: "x".repeat(33) })).toThrow(/name/);
    expect(bad({ values: { "root\\sys\\key": "abc" } })).toThrow(/Unexpected path/);
    expect(bad({ values: { "root\\app\\a": null } })).toThrow(/Bad value/);
    expect(bad({ values: { "root\\app\\a": Infinity } })).toThrow(/Bad value|valid JSON/);
    expect(bad({ models: { "root\\app\\a": 3 } })).toThrow(/Bad capture/);
    expect(bad({ router: [["a"], ["b"]] })).toThrow(/chain/);
    expect(() => parseSnapshot("x".repeat(MAX_SNAPSHOT_BYTES + 1))).toThrow(/too large/);
  });
  it("makes safe file names", () => {
    expect(snapshotFileName("Brit Lead - HP42")).toBe("Brit Lead - HP42.stomppreset.json");
    expect(snapshotFileName("../a/b:c")).not.toMatch(/[\\/:]/);
    expect(snapshotFileName("...")).toBe("preset.stomppreset.json");
  });
});

describe("diff", () => {
  it("lists changed values with readable labels, chain and model changes", () => {
    const t = fresh();
    const a = captureSnapshot(t, { name: "A" });
    const b = structuredClone(a);
    b.values[GATE] = -30;
    b.models["root\\app\\amp\\model"] = "Other";
    b.router = [["", ...(a.router as string[][])[0].slice(1)]];
    const d = diffSnapshots(a, b, t);
    expect(d.rows).toEqual([{ path: GATE, label: expect.stringContaining("hreshold"), a: -60, b: -30 }]);
    expect(d.models).toHaveLength(1);
    expect(d.chainChanged).toBe(true);
    expect(diffSnapshots(a, a, t)).toEqual({ rows: [], models: [], chainChanged: false });
  });
});

describe("plan", () => {
  it("lists only what differs and skips what the pedal cannot take", () => {
    const t = fresh();
    const s = captureSnapshot(t, { name: "A" });
    expect(planApply(t, s)).toEqual({ writes: [], models: [], router: null, skipped: [] });
    s.values[GATE] = -30;
    s.values["root\\app\\gate\\nope"] = 1;
    s.values["root\\app\\gate\\on_off"] = "MAYBE";
    s.models["root\\app\\amp\\model"] = "Not on this pedal";
    s.models["root\\app\\nothing\\model"] = "x";
    const p = planApply(t, s);
    expect(p.writes).toEqual([{ path: GATE, value: -30 }]);
    expect(p.models).toEqual([]);
    expect(p.skipped.map((k) => k.path).sort()).toEqual(["root\\app\\amp\\model", "root\\app\\gate\\nope", "root\\app\\gate\\on_off", "root\\app\\nothing\\model"].sort());
    expect(missingModels(t, s)).toEqual([{ path: "root\\app\\amp\\model", name: "Not on this pedal" }]);
  });
  it("refuses a chain the pedal would not accept", () => {
    const t = fresh();
    const s = captureSnapshot(t, { name: "A" });
    s.router = [["root\\app\\nothing", ...(s.router as string[][])[0].slice(1)]];
    const p = planApply(t, s);
    expect(p.router).toBeNull();
    expect(p.skipped[0].path).toBe(ROUTER);
  });
});

describe("snapshot validation and planning, odd inputs", () => {
  const ok = () => JSON.parse(serializeSnapshot(captureSnapshot(fresh(), { name: "N" })));
  const parse = (o: unknown) => parseSnapshot(JSON.stringify(o));
  it("rejects each kind of damage with a reason, and trims optional fields", () => {
    expect(() => parse({ ...ok(), name: "  " })).toThrow(/valid preset name/);
    expect(() => parse({ ...ok(), values: null })).toThrow(/missing its values/);
    expect(() => parse({ ...ok(), values: { "root\\other": 1 } })).toThrow(/Unexpected path/);
    expect(() => parse({ ...ok(), values: { "root\\app\\x": NaN } })).toThrow(/Bad value/);
    expect(() => parse({ ...ok(), values: { "root\\app\\x": true } })).toThrow(/Bad value/);
    expect(() => parse({ ...ok(), models: { "root\\app\\x": 5 } })).toThrow(/Bad capture/);
    expect(() => parse({ ...ok(), router: [[1]] })).toThrow(/signal chain/);
    expect(() => parse({ ...ok(), version: 99 })).toThrow(/version 99/);
    const s = parse({ ...ok(), created: 5, firmware: "f".repeat(90) });
    expect(s.created).toBe("");
    expect(s.firmware).toHaveLength(40);
  });
  it("plans around a bad chain, a bad value and an unknown model slot or model", () => {
    const t = fresh();
    const s = ok();
    s.router = [["no\\such\\block"]];
    s.values[GATE] = "not a number";
    s.models["root\\app\\nothing\\model"] = "X";
    const plan = planApply(t, parseSnapshot(JSON.stringify(s)));
    const why = plan.skipped.map((k) => k.path);
    expect(why).toContain(ROUTER);
    expect(why).toContain(GATE);
    expect(why).toContain("root\\app\\nothing\\model");
    const m = ok();
    const slot = Object.keys(m.models)[0];
    if (slot) {
      m.models[slot] = "A model nobody holds";
      expect(planApply(fresh(), parseSnapshot(JSON.stringify(m))).skipped.some((k) => k.path === slot)).toBe(true);
    }
  });
});
