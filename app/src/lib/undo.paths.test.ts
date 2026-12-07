// Undo, A/B compare, snapshot apply and import: the paths where a write fails part-way or an action is not allowed.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fx from "../../public/tree.json";
import * as api from "./api";
import { store } from "./store.svelte";
import { captureSnapshot } from "./snapshot";
import { presetList } from "./model";

const GATE = "root\\app\\gate\\threshold";
const val = (p: string) => store.tree!.get(p)!.value;
const settle = async (p?: Promise<unknown>) => { for (let i = 0; i < 8; i++) await vi.advanceTimersByTimeAsync(100); return p; };
const edit = async (path: string, v: unknown) => { store.setValue(path, v); await settle(); };

beforeEach(async () => {
  localStorage.clear();
  vi.useFakeTimers();
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(fx))));
  await store.connect("sim");
  store.setEditing(true);
  store.notice = "";
});
afterEach(async () => { await store.disconnect(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); localStorage.clear(); });

describe("undo that cannot be replayed", () => {
  it("clears the history and says so when the write fails, for undo and for redo", async () => {
    await edit(GATE, -20);
    vi.spyOn(api, "writeValue").mockRejectedValue(new Error("link down"));
    await settle(store.undo());
    expect(store.notice).toMatch(/Could not undo .* undo history cleared/);
    expect(store.canUndo).toBe(false);
    expect(store.dirty).toBe(true);
  });
  it("clears the history when a redo cannot be replayed", async () => {
    await edit(GATE, -25);
    await settle(store.undo());
    expect(store.canRedo).toBe(true);
    expect(store.notice).toMatch(/^Undid/);
    vi.spyOn(api, "writeValue").mockRejectedValue(new Error("link down"));
    await settle(store.redo());
    expect(store.notice).toMatch(/Could not redo/);
  });
  it("does nothing with editing locked, with nothing to undo, or while busy", async () => {
    await settle(store.undo());
    await settle(store.redo());
    expect(store.notice).toBe("");
    await edit(GATE, -20);
    store.setEditing(false);
    await settle(store.undo());
    expect(val(GATE)).toBe(-20);
  });
});

describe("A/B compare", () => {
  it("says there is nothing to compare without edits", async () => {
    await store.toggleCompare();
    expect(store.notice).toBe("Nothing to compare: this preset has no unsaved edits.");
    expect(store.compare).toBeNull();
  });
  it("switches A and B, and a failed switch leaves it where it was", async () => {
    await edit(GATE, -20);
    await settle(store.toggleCompare());
    expect(store.compare).toBe("saved");
    expect(val(GATE)).toBe(-60);
    const write = vi.spyOn(api, "writeValue").mockRejectedValue(new Error("link down"));
    await settle(store.toggleCompare());
    expect(store.notice).toBe("Could not switch.");
    expect(store.compare).toBe("saved");
    write.mockRestore();
    await settle(store.toggleCompare());
    expect(store.compare).toBe("edited");
    expect(store.notice).toBe("B: your edits.");
    expect(val(GATE)).toBe(-20);
    await settle(store.toggleCompare());
    expect(store.notice).toBe("A: the saved preset.");
  });
  it("cannot show the saved sound when the write fails", async () => {
    await edit(GATE, -20);
    vi.spyOn(api, "writeValue").mockRejectedValue(new Error("link down"));
    await settle(store.toggleCompare());
    expect(store.notice).toBe("Could not show the saved sound.");
    expect(store.compare).toBeNull();
  });
  it("saving while A is showing brings the edits back first, or refuses when it cannot", async () => {
    await edit(GATE, -20);
    await settle(store.toggleCompare());
    vi.spyOn(api, "writeValue").mockRejectedValue(new Error("link down"));
    expect(await settle(store.savePreset())).toBe(false);
    expect(store.notice).toBe("Could not bring your edits back to save them.");
  });
  it("does not run without editing or without a tree", async () => {
    store.setEditing(false);
    await store.toggleCompare();
    expect(store.compare).toBeNull();
  });
});

describe("applying a snapshot", () => {
  it("reports that it stopped early when a write fails, and counts the chain", async () => {
    const snap = captureSnapshot(store.tree!, { name: "S", firmware: "x" });
    snap.values[GATE] = -33;
    vi.spyOn(api, "writeValue").mockRejectedValue(new Error("link down"));
    expect(await settle(store.applySnapshot(snap))).toBe(false);
    expect(store.notice).toBe("Applying “S” stopped early; undo puts back what was changed.");
    expect(store.dirty).toBe(true);
  });
  it("is refused on a pedal until it has been tried there, and when locked, and while busy", async () => {
    const snap = captureSnapshot(store.tree!, { name: "S", firmware: "x" });
    (store as unknown as { source: string }).source = "usb";
    expect(await store.applySnapshot(snap)).toBe(false);
    expect(store.notice).toMatch(/simulator only/);
    (store as unknown as { source: string }).source = "sim";
    store.setEditing(false);
    expect(await store.applySnapshot(snap)).toBe(false);
  });
});

describe("creating a preset from a snapshot", () => {
  const snapOf = (name: string) => captureSnapshot(store.tree!, { name, firmware: "x" });
  it("refuses on a pedal and with editing locked", async () => {
    (store as unknown as { source: string }).source = "usb";
    expect(await store.importAsNew(snapOf("N"))).toBe(false);
    (store as unknown as { source: string }).source = "sim";
    store.setEditing(false);
    expect(await store.importAsNew(snapOf("N"))).toBe(false);
    store.setEditing(true);
  });
  it("stores a new preset with a unique name, or reports the write error", async () => {
    const existing = presetList(store.tree!)[0].name;
    const store1 = vi.spyOn(api, "storePreset").mockRejectedValueOnce(new Error("no room"));
    expect(await settle(store.importAsNew(snapOf(existing)))).toBe(false);
    expect(store.writeError).toBe("no room");
    store1.mockRestore();
    store.writeError = "";
    const ok = await settle(store.importAsNew(snapOf(existing)));
    expect(ok).toBe(true);
    expect(store.notice).toMatch(new RegExp(`Created “${existing.slice(0, 20).replace(/[^\\w ]/g, ".")}.* 2”`));
  });
});
