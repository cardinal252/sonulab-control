// The store's refusals: edits while locked, hardware gates, preset name rules, upload without a pedal, settings toggles.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fx from "../../public/tree.json";
import * as api from "./api";
import { store } from "./store.svelte";
import { presetSlots } from "./model";

const asSource = (s: string) => { (store as unknown as { source: string }).source = s; };
const emptySlot = () => presetSlots(store.tree!).findIndex((p) => !p.name);
const usedSlot = () => presetSlots(store.tree!).findIndex((p) => p.name);

beforeEach(async () => {
  localStorage.clear();
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(fx))));
  await store.connect("sim");
  store.setEditing(true);
  store.notice = ""; store.writeError = "";
});
afterEach(async () => { asSource("sim"); await store.disconnect(); vi.restoreAllMocks(); vi.unstubAllGlobals(); localStorage.clear(); });

describe("locked editing", () => {
  it("every chain edit is refused and nothing is written", async () => {
    store.setEditing(false);
    const write = vi.spyOn(api, "writeValue");
    expect(await store.setLink(0, true)).toBe(false);
    expect(await store.swapBlocks(0, 1)).toBe(false);
    expect(await store.parallelLane(0, 1)).toBe(false);
    expect(await store.splitGroup([0, 1])).toBe(false);
    expect(await store.moveToWire(0, 3)).toBe(false);
    expect(write).not.toHaveBeenCalled();
    store.beginStore(emptySlot());
    store.beginSaveAs("anything");
    store.beginDelete(0);
    expect(store.nameDialog).toBeNull();
    expect(store.deleteDialog).toBeNull();
  });
  it("a block dropped beside itself, with nothing parallel, changes nothing", async () => {
    const c = (await import("./chain")).parseChain(store.tree!)!;
    const from = c.slots.findIndex((s, i) => s && !c.fixed[i]);
    expect(await store.moveToWire(from, from)).toBe(false);
    expect(await store.moveToWire(from, from + 1)).toBe(false);
  });
});

describe("preset name box", () => {
  it("opens only for an empty slot, and Save as only for a preset that exists and while there is room", () => {
    store.beginStore(usedSlot());
    expect(store.nameDialog).toBeNull();
    store.beginStore(emptySlot());
    expect(store.nameDialog).toMatchObject({ value: "" });
    store.cancelStore();
    expect(store.nameDialog).toBeNull();
    store.beginSaveAs("No Such Preset");
    expect(store.nameDialog).toBeNull();
    const name = presetSlots(store.tree!)[usedSlot()].name;
    store.beginSaveAs(name);
    expect(store.nameDialog?.copyOf).toBe(name);
    expect(store.nameDialog?.value).toBe(`${name} copy`.slice(0, 32));
  });
  it("validates the name: empty, too long, and already used", async () => {
    store.beginStore(emptySlot());
    expect(await store.confirmStore("   ")).toBe(false);
    expect(store.writeError).toBe("A preset name must be 1 to 32 characters.");
    expect(await store.confirmStore("x".repeat(33))).toBe(false);
    const used = presetSlots(store.tree!)[usedSlot()].name;
    expect(await store.confirmStore(used.toUpperCase())).toBe(false);
    expect(store.writeError).toBe(`A preset called “${used.toUpperCase()}” already exists.`);
    expect(store.nameDialog).not.toBeNull();
  });
  it("confirmStore without a dialog does nothing; a failed store shows the error", async () => {
    expect(await store.confirmStore("Fresh")).toBe(false);
    store.beginStore(emptySlot());
    vi.spyOn(api, "storePreset").mockRejectedValueOnce(new Error("flash full"));
    expect(await store.confirmStore("Fresh")).toBe(false);
    expect(store.writeError).toBe("flash full");
    store.beginStore(emptySlot());
    vi.spyOn(api, "storePreset").mockRejectedValueOnce("plain text");
    expect(await store.confirmStore("Fresh2")).toBe(false);
    expect(store.writeError).toBe("plain text");
  });
  it("delete: unknown slot ignored; confirmDelete without a dialog is false", async () => {
    store.beginDelete(emptySlot());
    expect(store.deleteDialog).toBeNull();
    expect(await store.confirmDelete()).toBe(false);
    store.beginDelete(usedSlot());
    expect(store.deleteDialog).not.toBeNull();
    store.cancelDelete();
    expect(store.deleteDialog).toBeNull();
  });
  it("names a copy that is free, truncating long names", () => {
    expect(store.uniquePresetName("A")).toBe("A copy");
    const long = "L".repeat(40);
    expect(store.uniquePresetName(long)).toHaveLength(32);
    const name = presetSlots(store.tree!)[usedSlot()].name;
    expect(store.uniquePresetName(name.slice(0, 20))).toMatch(/ copy$/);
  });
});

describe("uploading an IR", () => {
  it("needs a pedal", async () => {
    const spy = vi.spyOn(api, "uploadIr").mockResolvedValue([]);
    await store.disconnect();
    expect(await store.uploadIr(0, "n", "irs/a.wav")).toBe("Not connected.");
    expect(spy).not.toHaveBeenCalled();
  });
  it("reports the error text (Error or not), or success", async () => {
    vi.spyOn(api, "uploadIr").mockRejectedValueOnce(new Error("too big")).mockRejectedValueOnce("odd").mockResolvedValueOnce([]);
    expect(await store.uploadIr(0, "n", "id")).toBe("too big");
    expect(await store.uploadIr(0, "n", "id")).toBe("odd");
    expect(await store.uploadIr(0, "n", "id")).toBeNull();
    expect(store.notice).toBe("Sent “n” to the pedal.");
  });
});

describe("settings view toggles", () => {
  it("opening twice and closing when closed are no-ops", () => {
    store.openSettings();
    store.openSettings();
    expect(store.view).toBe("settings");
    store.closeSettings();
    store.closeSettings();
    expect(store.view).toBe("main");
  });

});
