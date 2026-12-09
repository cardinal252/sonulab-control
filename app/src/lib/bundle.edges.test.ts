// Edge cases of the bundle reader/restore and of effect templates: damaged manifests, every section failing on its own,
// limits, a missing pedal, and storage that is not an array.
import { beforeEach, describe, expect, it } from "vitest";
import fx from "../../public/tree.json";
import { Tree } from "./model";
import { captureSnapshot } from "./snapshot";
import { MAX_ENTRIES, addToLibrary, newSetlist, type LibraryEntry } from "./library";
import { MAX_TEMPLATES, addTemplate, blockKind, captureTemplate, loadTemplates, parseTemplate, planRecall, serializeTemplate, uniqueTemplateName, type TemplateEntry } from "./blockTemplate";
import { BUNDLE_MAX_BYTES, buildManifest, parseBundle, restoreBundle, serializeBundle, type BundleInput, type RestoreState } from "./bundle";
import { setPref } from "./prefs";
import { presetList } from "./model";

const tree = () => new Tree(structuredClone(fx.nodes) as never);
const snap = (name: string) => captureSnapshot(tree(), { name, firmware: "2.2.4" });
const lib = (...names: string[]): LibraryEntry[] => names.reduce<LibraryEntry[]>((a, n) => addToLibrary(a, snap(n)).items, []);
const base = (over: Partial<BundleInput> = {}): BundleInput => ({ device: "", firmware: "", presets: null, library: [], setlists: [], bridgeRules: [], modelNotes: {}, templates: [], ...over });
const have = (t: Tree | null = tree(), over: Partial<RestoreState> = {}): RestoreState => ({ tree: t, library: [], setlists: [], bridgeRules: [], modelNotes: {}, templates: [], ...over });
const raw = (over: Record<string, unknown>) => JSON.stringify({ ...JSON.parse(serializeBundle(base())), ...over });

beforeEach(() => localStorage.clear());

describe("bundle manifest and reader", () => {
  it("words the manifest for singular and plural, with and without a device name", () => {
    const m = buildManifest(base({ presets: [snap("A")], device: "PRO", library: lib("L"), bridgeRules: [{ channel: 1, cc: 1, target: "t", min: 0, max: 1 }] }), 1);
    expect(m.sections[0].detail).toBe("1 preset read from PRO");
    expect(m.sections[2].detail).toMatch(/^0 setlists, 0 songs, 1 PDF; kept for PRO/);
    expect(buildManifest(base(), 0).sections[2].detail).toMatch(/kept for this pedal/);
    expect(m.sections[3].detail).toBe("1 rule");
    expect(buildManifest(base({ presets: [] }), 0).sections[0]).toMatchObject({ included: false, detail: "0 presets" });
  });
  it("survives a missing, malformed or partly bad manifest", () => {
    expect(parseBundle(raw({ manifest: null })).manifest).toEqual({ sections: [], notIncluded: [] });
    expect(parseBundle(raw({ manifest: { sections: "x", notIncluded: "y" } })).manifest).toEqual({ sections: [], notIncluded: [] });
    const m = parseBundle(raw({ manifest: { sections: [1, { id: "nope" }, { id: "bridge", included: true, count: "x", detail: 7 }, { id: "library", count: -4 }], notIncluded: [3, { what: 1 }, { what: "W", why: "Y" }] } })).manifest;
    expect(m.sections).toEqual([
      { id: "bridge", label: expect.any(String), included: true, count: 0, detail: "" },
      { id: "library", label: expect.any(String), included: false, count: 0, detail: "" },
    ]);
    expect(m.notIncluded).toEqual([{ what: "W", why: "Y" }]);
  });
  it("refuses oversized, unparsable, foreign and newer files", () => {
    expect(() => parseBundle("x".repeat(BUNDLE_MAX_BYTES + 1))).toThrow(/too large/);
    expect(() => parseBundle("{nope")).toThrow(/not valid JSON/);
    expect(() => parseBundle("[]")).toThrow(/not a backup bundle/);
    expect(() => parseBundle(raw({ version: 99 }))).toThrow(/version 99/);
  });
  it("lists each damaged section on its own and still reads the others", () => {
    const b = parseBundle(raw({
      presets: { format: "x" },
      library: "not a list",
      setlists: { format: "x" },
      bridgeRules: { format: "x" },
      modelNotes: [],
      templates: "no",
    }));
    expect(b.problems.map((p) => p.id).sort()).toEqual(["bridge", "library", "modelNotes", "presets", "setlists", "templates"]);
    expect(b.problems.find((p) => p.id === "library")!.why).toMatch(/not a list/);
    expect(b.problems.find((p) => p.id === "modelNotes")!.why).toMatch(/not an object/);
    const c = parseBundle(raw({ library: [5], templates: [{ nope: 1 }] }));
    expect(c.problems.map((p) => p.id).sort()).toEqual(["library", "templates"]);
  });
  it("cleans model notes: skips junk, clips tags, keeps sentAs", () => {
    const tags = Array.from({ length: 20 }, (_, i) => `t${i}-${"x".repeat(40)}`);
    const b = parseBundle(raw({ modelNotes: { a: { tags: [...tags, 5], note: "n".repeat(500), sentAs: "S" }, b: { tags: "no", note: 4 }, c: "junk", ["i".repeat(201)]: { tags: [] } } }));
    expect(Object.keys(b.modelNotes).sort()).toEqual(["a", "b"]);
    expect(b.modelNotes.a.tags).toHaveLength(12);
    expect(b.modelNotes.a.tags[0].length).toBe(24);
    expect(b.modelNotes.a.note).toHaveLength(300);
    expect(b.modelNotes.a.sentAs).toBe("S");
    expect(b.modelNotes.b).toEqual({ tags: [], note: "" });
  });
  it("tolerates missing header fields", () => {
    const b = parseBundle(raw({ created: 5, device: null, firmware: undefined }));
    expect([b.created, b.device, b.firmware]).toEqual(["", "", ""]);
  });
});

describe("restoring", () => {
  it("reports unreadable sections instead of restoring them", () => {
    const b = parseBundle(raw({ presets: { format: "x" }, library: 1, setlists: 1, bridgeRules: 1, modelNotes: 1, templates: 1 }));
    const r = restoreBundle(b, have());
    expect(r.report.every((x) => x.add === 0 && x.warnings[0].startsWith("Could not be read"))).toBe(true);
    expect(r.state.library).toEqual([]);
  });
  it("adds pedal presets as snapshots, flags same-name ones, and tells when the library is full", () => {
    const b = parseBundle(serializeBundle(base({ presets: [snap("Zed"), snap("Zed2")] })));
    const r = restoreBundle(b, have(null));
    expect(r.report[0]).toMatchObject({ id: "presets", add: expect.any(Number) });
    expect(r.report[0].warnings.at(-1)).toMatch(/Presets become Library snapshots/);
    const full = Array.from({ length: MAX_ENTRIES }, (_, i) => ({ id: `i${i}`, snapshot: snap(`F${i}`), note: "", added: "" }));
    const r2 = restoreBundle(parseBundle(serializeBundle(base({ library: lib("New1", "New2") }))), have(tree(), { library: full }));
    expect(r2.report[1]).toMatchObject({ add: 0, skip: 2 });
    expect(r2.report[1].warnings[0]).toMatch(/2 snapshots did not fit/);
    expect(r2.state.library).toHaveLength(MAX_ENTRIES);
  });
  it("flags same-name presets against the connected pedal", () => {
    const t = tree();
    const existing = presetList(t)[0].name;
    const b = parseBundle(serializeBundle(base({ presets: [snap(existing), snap("Unique Z")] })));
    const r = restoreBundle(b, have(t));
    expect(r.sameNameAsPedal).toEqual([existing]);
    expect(r.report[0].add).toBe(2);
    expect(r.report[0].warnings[0]).toMatch(/1 preset share a name with one on this pedal/);
  });
  it("without a pedal: setlists and bridge rules say they could not be checked; PDFs counted", () => {
    const l = { ...newSetlist("Gig"), items: [{ preset: "A", song: "", note: "" }] };
    const b = parseBundle(serializeBundle(base({ setlists: [l], bridgeRules: [{ channel: 1, cc: 1, target: "root\\app\\x", min: 0, max: 1 }] })));
    const r = restoreBundle(b, have(null));
    expect(r.report.find((x) => x.id === "setlists")!.warnings).toContain("No pedal is connected, so names and targets could not be checked.");
    expect(r.report.find((x) => x.id === "bridge")!.warnings).toContain("No pedal is connected, so names and targets could not be checked.");
  });
  it("uses singular wording for one absent preset and one dead rule target", () => {
    const l = { ...newSetlist("Gig"), items: [{ preset: "Nowhere", song: "", note: "" }] };
    const b = parseBundle(serializeBundle(base({ setlists: [l], bridgeRules: [{ channel: 1, cc: 1, target: "root\\app\\nope\\x", min: 0, max: 1 }] })));
    const r = restoreBundle(b, have());
    expect(r.report.find((x) => x.id === "setlists")!.warnings[0]).toMatch(/1 preset name in these setlists is not on this pedal \(Nowhere\); Live skips it/);
    expect(r.report.find((x) => x.id === "bridge")!.warnings[0]).toMatch(/1 rule points at a parameter this pedal does not have \(nope › x\)/);
  });
  it("stops at 50 setlists and keeps existing model notes", () => {
    const lists = Array.from({ length: 52 }, (_, i) => ({ ...newSetlist(`S${i}`), items: [{ preset: `P${i}`, song: "", note: "" }] }));
    const b = parseBundle(serializeBundle(base({ setlists: lists.slice(0, 50), modelNotes: { a: { tags: [], note: "theirs" }, z: { tags: [], note: "z" } } })));
    const r = restoreBundle(b, have(tree(), { setlists: lists.slice(50), modelNotes: { a: { tags: [], note: "mine" } } }));
    const s = r.report.find((x) => x.id === "setlists")!;
    expect(s.add).toBe(48);
    expect(s.skip).toBe(2);
    expect(r.state.modelNotes).toEqual({ a: { tags: [], note: "mine" }, z: { tags: [], note: "z" } });
    expect(r.report.find((x) => x.id === "modelNotes")!.warnings[0]).toBe("1 capture already has notes here; yours are kept.");
    const r2 = restoreBundle(parseBundle(serializeBundle(base({ modelNotes: { a: { tags: [], note: "1" }, b: { tags: [], note: "2" } } }))), have(tree(), { modelNotes: { a: { tags: [], note: "m" }, b: { tags: [], note: "m" } } }));
    expect(r2.report.find((x) => x.id === "modelNotes")!.warnings[0]).toBe("2 captures already have notes here; yours are kept.");
  });
  it("warns about models the pedal lacks and renames/limits templates", () => {
    const t = tree();
    const s = snap("Needs");
    const key = Object.keys(s.models)[0];
    if (key) s.models[key] = "Not A Real Model";
    const b = parseBundle(serializeBundle(base({ library: [{ id: "x", snapshot: s, note: "", added: "" }] })));
    const r = restoreBundle(b, have(t));
    if (key) expect(r.report[1].warnings[0]).toMatch(/does not hold/);

    const mk = (n: string, v: number): TemplateEntry => {
      const tpl = captureTemplate(t, "root\\app\\delay", { name: n });
      return { id: `${n}${v}`, template: { ...tpl, values: { ...tpl.values, mix: v } }, added: "" };
    };
    const incoming = Array.from({ length: 3 }, (_, i) => mk("Echo", i));
    const existing = Array.from({ length: MAX_TEMPLATES - 1 }, (_, i) => ({ ...mk(`E${i}`, 100 + i), id: `e${i}` }));
    const r2 = restoreBundle(parseBundle(serializeBundle(base({ templates: incoming }))), have(t, { templates: existing }));
    const tr = r2.report.find((x) => x.id === "templates")!;
    expect(tr.add).toBe(1);
    expect(tr.skip).toBe(2);
    expect(tr.warnings[0]).toBe("2 templates did not fit: the limit is 100.");
  });
});

describe("effect templates", () => {
  const t = () => tree();
  it("is not a block for unknown paths; capture refuses them", () => {
    expect(blockKind(t(), "root\\app\\nothing")).toBeNull();
    expect(() => captureTemplate(t(), "root\\app\\nothing", { name: "x" })).toThrow(/not an effect block/);
    expect(() => planRecall(t(), captureTemplate(t(), "root\\app\\delay", { name: "x" }), "root\\app\\nothing")).toThrow(/not an effect block/);
  });
  it("fills in defaults on parse and rejects odd shapes", () => {
    const good = JSON.parse(serializeTemplate(captureTemplate(t(), "root\\app\\delay", { name: " A " })));
    const p = parseTemplate(JSON.stringify({ ...good, label: 5, created: 5, firmware: 5 }));
    expect([p.name, p.label, p.created, p.firmware]).toEqual(["A", p.kind, "", ""]);
    const bad = (m: Record<string, unknown>) => () => parseTemplate(JSON.stringify({ ...good, ...m }));
    expect(() => parseTemplate("[]")).toThrow(/not an effect template/);
    expect(bad({ name: 4 })).toThrow(/name/);
    expect(bad({ kind: "k".repeat(61) })).toThrow(/which effect/);
    expect(bad({ kind: 3 })).toThrow(/which effect/);
    expect(bad({ values: [] })).toThrow(/missing its values/);
    expect(bad({ models: null })).toThrow(/missing its values/);
    expect(bad({ values: { x: Infinity } })).toThrow();
    expect(bad({ values: { "a\\": 1 } })).toThrow(/Unexpected path/);
    expect(bad({ values: { "\\a": 1 } })).toThrow(/Unexpected path/);
    expect(bad({ values: { ["a".repeat(161)]: 1 } })).toThrow(/Unexpected path/);
    expect(bad({ models: { m: "x".repeat(201) } })).toThrow(/Bad capture/);
    expect(bad({ models: { "root\\m": "x" } })).toThrow(/Bad capture/);
  });
  it("storage that is not a list, or not JSON, loads as empty", () => {
    setPref("stomp.templates", "{}");
    expect(loadTemplates()).toEqual([]);
    setPref("stomp.templates", "not json");
    expect(loadTemplates()).toEqual([]);
    setPref("stomp.templates", JSON.stringify([null, { id: 3 }, { id: "ok", template: { bad: 1 } }]));
    expect(loadTemplates()).toEqual([]);
    const tpl = captureTemplate(t(), "root\\app\\delay", { name: "Good" });
    setPref("stomp.templates", JSON.stringify([{ id: "a", template: tpl }]));
    expect(loadTemplates()).toEqual([{ id: "a", template: tpl, added: "" }]);
  });
  it("refuses to add past the limit, and numbers clashing names, truncating long ones", () => {
    const tpl = captureTemplate(t(), "root\\app\\delay", { name: "N" });
    const items = Array.from({ length: MAX_TEMPLATES }, (_, i) => ({ id: `${i}`, template: { ...tpl, name: `n${i}` }, added: "" }));
    expect(() => addTemplate(items, tpl)).toThrow(/100 effect templates/);
    const long = "L".repeat(32);
    const two = addTemplate([], { ...tpl, name: long }).items;
    expect(uniqueTemplateName(two, tpl.kind, long)).toBe(`${"L".repeat(30)} 2`);
    expect(uniqueTemplateName(two, "Other Kind", long)).toBe(long);
  });
});
