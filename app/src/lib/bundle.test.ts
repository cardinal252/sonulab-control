import { describe, expect, it } from "vitest";
import fx from "../../public/tree.json";
import { Tree } from "./model";
import { captureSnapshot } from "./snapshot";
import { MAX_ENTRIES, addToLibrary, newSetlist, type LibraryEntry, type Setlist } from "./library";
import { MAX_TEMPLATES, addTemplate, parseTemplate, serializeTemplate, type TemplateEntry } from "./blockTemplate";
import { NOT_INCLUDED, bundleFileName, parseBundle, restoreBundle, serializeBundle, type BundleInput, type RestoreState } from "./bundle";
import { serializeBridgeRules, serializeSetlists } from "./transfer";

const tree = () => new Tree(structuredClone(fx.nodes) as never);
const snap = (name: string) => captureSnapshot(tree(), { name, firmware: "2.2.4" });
const lib = (...names: string[]): LibraryEntry[] => names.reduce<LibraryEntry[]>((a, n) => addToLibrary(a, snap(n)).items, []);
const rule = (cc: number, target = "root\\app\\gate\\threshold") => ({ channel: 1, cc, target, min: 0, max: 100 });
const list = (name: string, ...presets: string[]): Setlist => ({ ...newSetlist(name), items: presets.map((preset) => ({ preset, song: "", note: `note ${preset}` })) });

const input = (over: Partial<BundleInput> = {}): BundleInput => ({
  created: new Date("2026-12-07T10:00:00Z"), device: "PRO", firmware: "2.2.4", presets: [snap("Brit Lead - HP42")],
  library: lib("Mine"), setlists: [list("Gig", "Brit Lead - HP42", "Not On Pedal")], bridgeRules: [rule(7), rule(8, "root\\app\\nope\\x")],
  modelNotes: { m1: { tags: ["amp"], note: "good", sentAs: "M1" } }, templates: [], ...over,
});
const empty = (t: Tree | null = tree()): RestoreState => ({ tree: t, library: [], setlists: [], bridgeRules: [], modelNotes: {}, templates: [] });

describe("bundle file", () => {
  it("names its sections, counts and what is left out", () => {
    const b = parseBundle(serializeBundle(input()));
    expect(b.manifest.sections.map((s) => [s.id, s.included, s.count])).toEqual([
      ["presets", true, 1], ["library", true, 1], ["setlists", true, 1], ["bridge", true, 2], ["modelNotes", true, 1], ["templates", false, 0],
    ]);
    expect(b.manifest.notIncluded).toEqual(NOT_INCLUDED);
    expect(b.manifest.notIncluded.map((o) => o.what).join()).toMatch(/F1–F4/);
    expect(b.manifest.notIncluded.map((o) => o.what).join()).toMatch(/MIDI port/);
    expect(b.device).toBe("PRO");
    expect(bundleFileName(new Date("2026-12-07T10:00:00Z"))).toBe("StompStation setup 2026-12-07.stompbundle.json");
  });
  it("says so when the pedal was not read", () => {
    const b = parseBundle(serializeBundle(input({ presets: null })));
    const p = b.manifest.sections[0];
    expect(p.included).toBe(false);
    expect(p.detail).toMatch(/not read/);
    expect(b.presets).toEqual([]);
  });
  it("carries each section in the app's own file shapes", () => {
    const raw = JSON.parse(serializeBundle(input()));
    expect(raw.presets.format).toBe("stompstation-backup");
    expect(raw.setlists.format).toBe("stompstation-setlists");
    expect(raw.bridgeRules.format).toBe("stompstation-bridge-rules");
    expect(raw.bridgeRules).toEqual(JSON.parse(serializeBridgeRules(input().bridgeRules)));
    expect(raw.setlists).toEqual(JSON.parse(serializeSetlists(input().setlists)));
  });
  it("round-trips the data, notes included", () => {
    const i = input();
    const b = parseBundle(serializeBundle(i));
    expect(b.presets.map((p) => p.name)).toEqual(["Brit Lead - HP42"]);
    expect(b.library[0].snapshot.name).toBe("Mine");
    expect(b.setlists[0].items.map((s) => [s.preset, s.note])).toEqual([["Brit Lead - HP42", "note Brit Lead - HP42"], ["Not On Pedal", "note Not On Pedal"]]);
    expect(b.bridgeRules).toHaveLength(2);
    expect(b.modelNotes).toEqual(i.modelNotes);
    expect(b.problems).toEqual([]);
  });
  it("round-trips an effect template", () => {
    const raw = serializeTemplate({ format: "stompstation-effect", version: 1, name: "Slap", kind: "Delay Engine", label: "Delay", created: "", firmware: "", values: { a: 1 }, models: {} });
    const t = parseTemplate(raw);
    const entry: TemplateEntry = { id: "t1", template: t, added: "" };
    const b = parseBundle(serializeBundle(input({ templates: [entry] })));
    expect(b.templates.map((x) => x.name)).toEqual(["Slap"]);
  });
  it("refuses other files and newer versions plainly", () => {
    expect(() => parseBundle("{nope")).toThrow(/not valid JSON/);
    expect(() => parseBundle(JSON.stringify({ format: "stompstation-backup" }))).toThrow(/not a backup bundle/);
    expect(() => parseBundle(JSON.stringify({ format: "stompstation-bundle", version: 2 }))).toThrow(/version 2/);
  });
  it("keeps a damaged section as a problem and reads the rest", () => {
    const raw = JSON.parse(serializeBundle(input()));
    raw.bridgeRules = { format: "stompstation-bridge-rules", version: 1, rules: "x" };
    raw.presets.presets[0] = { format: "nope" };
    const b = parseBundle(JSON.stringify(raw));
    expect(b.problems.map((p) => p.id).sort()).toEqual(["bridge", "presets"]);
    expect(b.library).toHaveLength(1);
    const r = restoreBundle(b, empty());
    expect(r.report.find((x) => x.id === "bridge")!.warnings[0]).toMatch(/Could not be read/);
    expect(r.state.library).toHaveLength(1);
  });
  it("refuses snapshot values outside the preset and never writes private fields", () => {
    const raw = JSON.parse(serializeBundle(input()));
    raw.library[0].snapshot.values["root\\settings\\wifi\\pwd"] = "x";
    const b = parseBundle(JSON.stringify(raw));
    expect(b.problems.map((p) => p.id)).toEqual(["library"]);
    expect(b.library).toEqual([]);
    const text = serializeBundle(input());
    expect(text).not.toMatch(/"(key|pwd|wifi)"/);
  });
});

describe("restore preview", () => {
  const b = () => parseBundle(serializeBundle(input()));
  it("reports what would be added and checks names and targets against the pedal", () => {
    const r = restoreBundle(b(), empty());
    const by = Object.fromEntries(r.report.map((x) => [x.id, x]));
    expect(by.presets.add).toBe(1);
    expect(by.library.add).toBe(1);
    expect(by.setlists.add).toBe(1);
    expect(by.setlists.warnings.join()).toMatch(/Not On Pedal/);
    expect(by.setlists.warnings.join()).not.toMatch(/Brit Lead/);
    expect(by.bridge.add).toBe(2);
    expect(by.bridge.warnings.join()).toMatch(/does not have/);
    expect(by.bridge.warnings.join()).toMatch(/MIDI port is not in the file/);
    expect(by.modelNotes.add).toBe(1);
    expect(r.sameNameAsPedal).toEqual(["Brit Lead - HP42"]);
    expect(by.presets.warnings.join()).toMatch(/pedal's presets are not changed/);
  });
  it("says it could not check when no pedal is connected", () => {
    const r = restoreBundle(b(), empty(null));
    expect(r.report.find((x) => x.id === "setlists")!.warnings.join()).toMatch(/No pedal is connected/);
    expect(r.report.find((x) => x.id === "bridge")!.warnings.join()).toMatch(/No pedal is connected/);
    expect(r.sameNameAsPedal).toEqual([]);
  });
  it("never replaces what is already here, and a second restore adds nothing", () => {
    const first = restoreBundle(b(), empty());
    const again = restoreBundle(b(), { tree: tree(), ...first.state });
    expect(again.report.every((x) => x.add === 0)).toBe(true);
    expect(again.state.library).toHaveLength(2);
    expect(again.state.setlists).toHaveLength(1);
    expect(again.state.bridgeRules).toHaveLength(2);
  });
  it("keeps existing notes and library entries untouched", () => {
    const have: RestoreState = { ...empty(), library: lib("Existing"), modelNotes: { m1: { tags: [], note: "mine" } } };
    const r = restoreBundle(b(), have);
    expect(r.state.modelNotes.m1.note).toBe("mine");
    expect(r.report.find((x) => x.id === "modelNotes")!.skip).toBe(1);
    expect(r.state.library.map((e) => e.snapshot.name).sort()).toEqual(["Brit Lead - HP42", "Existing", "Mine"]);
    expect(r.state.library.find((e) => e.snapshot.name === "Existing")).toBe(have.library[0]);
  });
  it("gives imported setlists fresh ids", () => {
    const i = input();
    const r = restoreBundle(b(), empty());
    expect(r.state.setlists[0].id).not.toBe(i.setlists[0].id);
  });
  it("only touches the chosen sections", () => {
    const r = restoreBundle(b(), empty(), new Set(["setlists"]));
    expect(r.state.setlists).toHaveLength(1);
    expect(r.state.library).toEqual([]);
    expect(r.state.bridgeRules).toEqual([]);
    expect(r.state.modelNotes).toEqual({});
    expect(r.report.find((x) => x.id === "library")!.add).toBe(0);
  });
  it("stops at the Library's limit and says so", () => {
    const full = lib(...Array.from({ length: MAX_ENTRIES - 1 }, (_, n) => `P${n}`));
    const r = restoreBundle(b(), { ...empty(), library: full });
    expect(r.state.library).toHaveLength(MAX_ENTRIES);
    const warn = r.report.flatMap((x) => x.warnings).join();
    expect(warn).toMatch(/did not fit: the Library holds 60/);
  });
  it("stops at the template limit", () => {
    const t = parseTemplate(serializeTemplate({ format: "stompstation-effect", version: 1, name: "S", kind: "K", label: "L", created: "", firmware: "", values: {}, models: {} }));
    let have: TemplateEntry[] = [];
    for (let n = 0; n < MAX_TEMPLATES; n++) have = addTemplate(have, { ...t, name: `T${n}`, values: { n } }).items;
    const bundle = parseBundle(serializeBundle(input({ templates: [{ id: "x", template: t, added: "" }] })));
    const r = restoreBundle(bundle, { ...empty(), templates: have });
    expect(r.state.templates).toHaveLength(MAX_TEMPLATES);
    expect(r.report.find((x) => x.id === "templates")!.warnings.join()).toMatch(/did not fit/);
  });
  it("renames a template that clashes with a different one", () => {
    const base = { format: "stompstation-effect", version: 1, name: "Slap", kind: "K", label: "L", created: "", firmware: "", models: {} } as const;
    const a = parseTemplate(serializeTemplate({ ...base, values: { a: 1 } }));
    const c = parseTemplate(serializeTemplate({ ...base, values: { a: 2 } }));
    const bundle = parseBundle(serializeBundle(input({ templates: [{ id: "x", template: c, added: "" }] })));
    const r = restoreBundle(bundle, { ...empty(), templates: [{ id: "h", template: a, added: "" }] });
    expect(r.state.templates.map((e) => e.template.name)).toEqual(["Slap", "Slap 2"]);
  });
  it("does not change the state it was given", () => {
    const have = empty();
    const before = JSON.stringify(have.library) + JSON.stringify(have.setlists);
    restoreBundle(b(), have);
    expect(JSON.stringify(have.library) + JSON.stringify(have.setlists)).toBe(before);
  });
});
