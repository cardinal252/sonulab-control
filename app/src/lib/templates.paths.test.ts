// Effect templates: limits, storage refusal, export, replace, and the paths that stop a placement.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fx from "../../public/tree.json";
import * as api from "./api";
import { store } from "./store.svelte";
import { parseChain } from "./chain";
import * as bt from "./blockTemplate";
import { MAX_TEMPLATES, captureTemplate, type TemplateEntry } from "./blockTemplate";
import { PICKER } from "./blocks";

const DELAY = "root\\app\\delay";
beforeEach(async () => {
  localStorage.clear();
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(fx))));
  await store.connect("sim");
  store.setEditing(true);
  store.templates = [];
  store.notice = "";
});
afterEach(async () => { await store.disconnect(); vi.restoreAllMocks(); vi.unstubAllGlobals(); localStorage.clear(); });

describe("template store", () => {
  it("replaces the list, or keeps the old one when storage refuses", () => {
    const e = store.saveTemplate(DELAY, "A")!;
    expect(store.replaceTemplates([])).toBe(true);
    expect(store.templates).toEqual([]);
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("full"); });
    expect(store.replaceTemplates([e])).toBe(false);
    expect(store.templates).toEqual([]);
  });
  it("adds files up to the limit and says it stopped", () => {
    const t = captureTemplate(store.tree!, DELAY, { name: "T" });
    const mk = (i: number) => ({ ...t, name: `T${i}` });
    expect(store.addTemplates(Array.from({ length: MAX_TEMPLATES + 3 }, (_, i) => mk(i)))).toBe(MAX_TEMPLATES);
    expect(store.templateError).toMatch(/100 effect templates/);
    expect(store.templates).toHaveLength(MAX_TEMPLATES);
    expect(store.addTemplates([mk(999)])).toBe(0);
    expect(store.templateError).toMatch(/100 effect templates/);
  });
  it("turns a non-Error failure into text", () => {
    vi.spyOn(bt, "captureTemplate").mockImplementation(() => { throw "odd"; });
    expect(store.saveTemplate(DELAY, "x")).toBeNull();
    expect(store.templateError).toBe("odd");
  });
  it("exports to a file and tells where, or stays quiet when cancelled", async () => {
    const t = captureTemplate(store.tree!, DELAY, { name: "Slap/back" });
    const save = vi.spyOn(api, "saveTextFile").mockResolvedValue("out.json");
    expect(await store.exportTemplate(t)).toBe("out.json");
    expect(save.mock.calls[0][0]).toBe("Slap_back.stompeffect.json");
    expect(store.notice).toBe("Saved out.json");
    store.notice = "";
    save.mockResolvedValue(null);
    expect(await store.exportTemplate(t)).toBeNull();
    expect(store.notice).toBe("");
  });
  it("explains when editing is locked", () => {
    store.setEditing(false);
    expect(store.templateBlocked()).toBe("Turn editing on (unlock) first.");
    store.setEditing(true);
    expect(store.templateBlocked()).toBeNull();
  });
});

describe("placing a template", () => {
  const entry = (over: Partial<TemplateEntry["template"]> = {}): TemplateEntry => ({ id: "x", added: "", template: { ...captureTemplate(store.tree!, DELAY, { name: "P" }), ...over } });
  const freeSlot = () => { const c = parseChain(store.tree!)!; return c.slots.findIndex((s, i) => !s && !c.fixed[i]); };

  it("needs editing on", async () => {
    store.setEditing(false);
    expect(await store.placeTemplate(entry(), freeSlot())).toBe(false);
  });
  it("refuses a kind the picker does not offer", async () => {
    expect(await store.placeTemplate(entry({ kind: "No Such Engine", label: "Mystery" }), freeSlot())).toBe(false);
    expect(store.notice).toBe("This app cannot place a Mystery.");
  });
  it("refuses on hardware (simulator only)", async () => {
    (store as unknown as { source: string }).source = "usb";
    expect(await store.placeTemplate(entry(), freeSlot())).toBe(false);
    expect(store.notice).toMatch(/simulator only/);
    (store as unknown as { source: string }).source = "sim";
  });
  it("stops when the block could not be added", async () => {
    expect(PICKER.some((p) => p.desc === entry().template.kind)).toBe(true);
    expect(await store.placeTemplate(entry(), 9999)).toBe(false);
  });
});
