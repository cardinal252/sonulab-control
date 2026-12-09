import { describe, expect, it } from "vitest";
import fx from "../../public/tree.json";
import { Tree } from "./model";
import { addTemplate, blockKind, captureTemplate, loadTemplates, parseTemplate, planRecall, saveTemplates, serializeTemplate, templateFileName, templatesFor, uniqueTemplateName, MAX_TEMPLATES } from "./blockTemplate";

const fresh = () => new Tree(structuredClone(fx.nodes) as never);
const DELAY = "root\\app\\delay";
const DELAY2 = "root\\app\\delay2";
const MIX = "mix";

describe("capture", () => {
  it("keeps one block's parameters by relative path, without its power switch unless asked", () => {
    const t = fresh();
    t.get(`${DELAY}\\${MIX}`)!.value = 37;
    const tpl = captureTemplate(t, DELAY, { name: " Slapback ", now: new Date("2026-12-06T10:00:00Z") });
    expect(tpl.name).toBe("Slapback");
    expect(tpl.kind).toBe(t.get(DELAY)!.desc);
    expect(tpl.values[MIX]).toBe(37);
    expect(Object.keys(tpl.values).every((k) => !k.startsWith("root\\"))).toBe(true);
    expect("on_off" in tpl.values).toBe(false);
    expect("on_off" in captureTemplate(t, DELAY, { name: "x", includePower: true }).values).toBe(true);
  });
  it("refuses something that is not a block", () => {
    expect(() => captureTemplate(fresh(), "root\\app\\delay\\mix", { name: "x" })).toThrow(/not an effect block/);
    expect(blockKind(fresh(), "root\\nope")).toBeNull();
  });
});

describe("file round trip", () => {
  it("serialises and parses to the same template", () => {
    const tpl = captureTemplate(fresh(), DELAY, { name: "A" });
    expect(parseTemplate(serializeTemplate(tpl))).toEqual(tpl);
  });
  it("refuses anything that is not a valid template", () => {
    const good = JSON.parse(serializeTemplate(captureTemplate(fresh(), DELAY, { name: "A" })));
    const bad = (m: Record<string, unknown>) => () => parseTemplate(JSON.stringify({ ...good, ...m }));
    expect(() => parseTemplate("nope")).toThrow(/valid JSON/);
    expect(bad({ format: "x" })).toThrow(/not an effect template/);
    expect(bad({ version: 9 })).toThrow(/version 9/);
    expect(bad({ name: "" })).toThrow(/name/);
    expect(bad({ name: "x".repeat(33) })).toThrow(/name/);
    expect(bad({ kind: "" })).toThrow(/which effect/);
    expect(bad({ values: { "root\\sys\\key": "abc" } })).toThrow(/Unexpected path/);
    expect(bad({ values: { "..\\x": 1 } })).toThrow(/Unexpected path/);
    expect(bad({ values: { mix: null } })).toThrow(/Bad value/);
    expect(bad({ models: { m: 3 } })).toThrow(/Bad capture/);
    expect(() => parseTemplate("x".repeat(300_000))).toThrow(/too large/);
  });
  it("makes safe file names", () => {
    expect(templateFileName("Slap back")).toBe("Slap back.stompeffect.json");
    expect(templateFileName("../a:b")).not.toMatch(/[\\/:]/);
  });
});

describe("recall plan", () => {
  it("plans only what differs, onto the block's own paths", () => {
    const t = fresh();
    t.get(`${DELAY}\\${MIX}`)!.value = 41;
    const tpl = captureTemplate(t, DELAY, { name: "A" });
    const plan = planRecall(fresh(), tpl, DELAY);
    expect(plan.writes).toEqual([{ path: `${DELAY}\\${MIX}`, value: 41 }]);
    expect(plan.router).toBeNull();
    expect(planRecall(t, tpl, DELAY).writes).toEqual([]);
  });
  it("recalls a Delay template onto Delay 2 (same kind, different instance)", () => {
    const t = fresh();
    t.get(`${DELAY}\\${MIX}`)!.value = 41;
    const tpl = captureTemplate(t, DELAY, { name: "A" });
    const plan = planRecall(t, tpl, DELAY2);
    expect(plan.writes.some((w) => w.path === `${DELAY2}\\${MIX}` && w.value === 41)).toBe(true);
    expect(plan.writes.every((w) => w.path.startsWith(`${DELAY2}\\`))).toBe(true);
  });
  it("refuses a different kind of block, naming both", () => {
    const tpl = captureTemplate(fresh(), DELAY, { name: "Slap" });
    expect(() => planRecall(fresh(), tpl, "root\\app\\reverb")).toThrow(/Slap/);
    expect(() => planRecall(fresh(), tpl, "root\\app\\delay\\mix")).toThrow(/not an effect block/);
  });
  it("lists values the pedal cannot take as skipped", () => {
    const tpl = captureTemplate(fresh(), DELAY, { name: "A" });
    const bent = { ...tpl, values: { ...tpl.values, [MIX]: 9999, "nope\\x": 1 } };
    const plan = planRecall(fresh(), bent, DELAY);
    expect(plan.skipped.length).toBe(2);
    expect(plan.writes.find((w) => w.path.endsWith(`\\${MIX}`))).toBeUndefined();
  });
});

describe("storage", () => {
  const tpl = () => captureTemplate(fresh(), DELAY, { name: "A" });
  it("round trips through localStorage and drops damaged entries", () => {
    localStorage.clear();
    const { items } = addTemplate([], tpl());
    expect(saveTemplates(items)).toBe(true);
    expect(loadTemplates()).toEqual(items);
    localStorage.setItem("stomp.templates", JSON.stringify([{ id: "x", template: { nope: 1 } }, ...items]));
    expect(loadTemplates().length).toBe(1);
    localStorage.setItem("stomp.templates", "not json");
    expect(loadTemplates()).toEqual([]);
  });
  it("is capped, and a full store is an error", () => {
    let items = [] as ReturnType<typeof addTemplate>["items"];
    for (let i = 0; i < MAX_TEMPLATES; i++) items = addTemplate(items, tpl()).items;
    expect(() => addTemplate(items, tpl())).toThrow(/delete some/);
  });
  it("makes names unique per kind and filters by kind", () => {
    const a = addTemplate([], tpl()).items;
    expect(uniqueTemplateName(a, a[0].template.kind, "a")).toBe("a 2");
    expect(uniqueTemplateName(a, "Other", "A")).toBe("A");
    expect(templatesFor(a, a[0].template.kind)).toHaveLength(1);
    expect(templatesFor(a, "Other")).toHaveLength(0);
  });
});
