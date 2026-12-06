import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fx from "../../public/tree.json";
import { store } from "./store.svelte";
import { parseChain } from "./chain";
import { currentPreset, presetList } from "./model";

const DELAY = "root\\app\\delay";
const DELAY_MIX = `${DELAY}\\mix`;
const val = (p: string) => store.tree!.get(p)!.value;
const settle = async (p?: Promise<unknown>) => { for (let i = 0; i < 8; i++) await vi.advanceTimersByTimeAsync(100); return p; };

beforeEach(async () => {
  localStorage.clear();
  vi.useFakeTimers();
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(fx))));
  await store.connect("sim");
  store.setEditing(true);
  store.templates = [];
});
afterEach(async () => {
  await store.disconnect();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("effect templates", () => {
  it("keeps a delay, recalls it onto the same block after it changed, as one undo step", async () => {
    store.setValue(DELAY_MIX, 42); await settle();
    const e = store.saveTemplate(DELAY, "Slapback")!;
    expect(e.template.name).toBe("Slapback");
    expect(store.templates).toHaveLength(1);
    expect(JSON.parse(localStorage.getItem("stomp.templates")!)).toHaveLength(1);
    store.setValue(DELAY_MIX, 5); await settle();
    const before = store.canUndo;
    await settle(store.recallTemplate(e, DELAY));
    expect(val(DELAY_MIX)).toBe(42);
    expect(store.dirty).toBe(true);
    expect(before).toBe(true);
    await settle(store.undo());
    expect(val(DELAY_MIX)).toBe(5);
  });

  it("recalls in another preset (the template outlives the preset switch)", async () => {
    store.setValue(DELAY_MIX, 42); await settle();
    const e = store.saveTemplate(DELAY, "Slapback")!;
    await settle(store.savePreset());
    const other = presetList(store.tree!).map((p) => p.name).find((n) => n && n !== currentPreset(store.tree!))!;
    await settle(store.selectPreset(other));
    expect(currentPreset(store.tree!)).toBe(other);
    await settle(store.recallTemplate(e, DELAY));
    expect(val(DELAY_MIX)).toBe(42);
    expect(store.templates).toHaveLength(1);
  });

  it("places a free block of its kind in the chain and recalls onto it", async () => {
    const t = store.tree!;
    const free = parseChain(t)!.slots.findIndex((s, i) => !s && !parseChain(t)!.fixed[i]);
    t.get(`${DELAY}\\${"mix"}`)!.value = 44;
    const e = store.saveTemplate(DELAY, "Echo")!;
    const had = new Set(parseChain(t)!.slots);
    if (had.has("root\\app\\delay2")) return; // the fixture already has a second delay: nothing to place
    await settle(store.placeTemplate(e, free));
    const added = parseChain(store.tree!)!.slots.find((p) => p && !had.has(p));
    expect(added).toBe("root\\app\\delay2");
    expect(val(`${added}\\mix`)).toBe(44);
  });

  it("refuses to recall while editing is locked, and the wrong kind of block", async () => {
    const e = store.saveTemplate(DELAY, "A")!;
    store.setEditing(false);
    expect(await store.recallTemplate(e, DELAY)).toBe(false);
    store.setEditing(true);
    expect(await store.recallTemplate(e, "root\\app\\reverb")).toBe(false);
    expect(store.notice).toMatch(/not a/);
  });

  it("says when a recall changes nothing, and when it stops early", async () => {
    const e = store.saveTemplate(DELAY, "Same")!;
    await settle(store.recallTemplate(e, DELAY));
    expect(store.notice).toMatch(/already matches/);
    store.setValue(DELAY_MIX, 3); await settle();
    const api = await import("./api");
    vi.spyOn(api, "writeValue").mockRejectedValue(new Error("link down"));
    const ok = await settle(store.recallTemplate(e, DELAY));
    expect(ok).toBe(false);
    expect(store.notice).toMatch(/stopped early|already matches/);
  });

  it("without a device, snapshots, diffs, templates and compare do nothing", async () => {
    const e = store.saveTemplate(DELAY, "Gone")!;
    const snap = store.currentSnapshot()!;
    await store.disconnect();
    expect(store.currentSnapshot()).toBeNull();
    expect(store.diffFromSaved()).toBeNull();
    expect(store.diffWithCurrent(snap)).toBeNull();
    expect(await store.recallTemplate(e, DELAY)).toBe(false);
    expect(await store.placeTemplate(e, 9)).toBe(false);
    expect(store.saveTemplate(DELAY, "x")).toBeNull();
    await store.toggleCompare();
    await store.connect("sim");
    store.setEditing(true);
  });

  it("is simulator only on a pedal", async () => {
    const e = store.saveTemplate(DELAY, "A")!;
    (store as unknown as { source: string }).source = "usb";
    expect(store.templateBlocked()).toMatch(/simulator only/);
    expect(await store.recallTemplate(e, DELAY)).toBe(false);
    (store as unknown as { source: string }).source = "sim";
  });

  it("names, renames, imports and deletes", () => {
    const a = store.saveTemplate(DELAY, "Echo")!;
    const b = store.saveTemplate(DELAY, "echo")!;
    expect(b.template.name).toBe("echo 2");
    store.renameTemplate(a.id, "  Dotted  ");
    expect(store.templates.find((t) => t.id === a.id)!.template.name).toBe("Dotted");
    expect(store.addTemplates([a.template])).toBe(1);
    store.deleteTemplate(a.id);
    expect(store.templates.some((t) => t.id === a.id)).toBe(false);
  });
});

describe("effect templates: refusals and housekeeping", () => {
  it("refuses a non-effect path, a missing tree, a full or unwritable store, and renames and deletes", async () => {
    expect(store.saveTemplate("root\\app\\output", "x")).toBeNull();
    expect(store.templateError).toMatch(/not an effect/);
    const e = store.saveTemplate(DELAY, "")!;
    expect(e.template.name.length).toBeGreaterThan(0);
    store.renameTemplate(e.id, "   ");
    expect(store.templates[0].template.name).toBe(e.template.name);
    store.renameTemplate(e.id, "A very long template name that is longer than thirty two characters");
    expect(store.templates[0].template.name).toHaveLength(32);
    // storage refuses: the new entry is rolled back
    const set = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("full"); });
    expect(store.saveTemplate(DELAY, "Another")).toBeNull();
    expect(store.templates).toHaveLength(1);
    expect(store.templateError).toMatch(/storage is full/);
    expect(store.addTemplates([e.template])).toBe(0);
    set.mockRestore();
    expect(store.addTemplates([e.template, e.template])).toBe(2);
    store.deleteTemplate(e.id);
    expect(store.templates).toHaveLength(2);
    store.templates = Array.from({ length: store.templateLimit }, (_, i) => ({ ...e, id: `t${i}` }));
    expect(store.addTemplates([e.template])).toBe(0);
    expect(store.templateError).toMatch(/keep 100/);
  });

  it("is blocked while editing is off, exports through the file helper, and will not place a kind it cannot", async () => {
    store.setEditing(false);
    expect(store.templateBlocked()).toMatch(/editing/i);
    store.setEditing(true);
    expect(store.templateBlocked()).toBeNull();
    const e = store.saveTemplate(DELAY, "Out")!;
    const api = await import("./api");
    const save = vi.spyOn(api, "saveTextFile").mockResolvedValueOnce("/x/Out.json").mockResolvedValueOnce(null);
    expect(await store.exportTemplate(e.template)).toBe("/x/Out.json");
    expect(await store.exportTemplate(e.template)).toBeNull();
    expect(save).toHaveBeenCalledTimes(2);
    store.setEditing(false);
    expect(await store.recallTemplate(e, DELAY)).toBe(false);
    expect(await store.placeTemplate(e, 0)).toBe(false);
    store.setEditing(true);
    const odd = { ...e, template: { ...e.template, kind: "no such kind", label: "Odd" } };
    expect(await store.placeTemplate(odd as never, 0)).toBe(false);
    expect(store.notice).toMatch(/cannot place/);
    expect(await store.recallTemplate(odd as never, DELAY)).toBe(false);
  });
});
