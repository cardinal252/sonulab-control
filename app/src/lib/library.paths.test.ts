// The snapshot Library through the store: storage failures, a full library, preset export and import paths, and the
// whole-pedal backup's busy, cancel, failure and return-to-preset paths.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fx from "../../public/tree.json";
import * as api from "./api";
import * as libmod from "./library";
import { store } from "./store.svelte";
import { currentPreset, presetList } from "./model";
import { serializeSnapshot } from "./snapshot";

const text = (s: string) => ({ name: "f.json", text: async () => s });
beforeEach(async () => {
  localStorage.clear();
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(fx))));
  await store.connect("sim");
  store.library = [];
  store.libraryError = "";
  store.notice = "";
});
afterEach(async () => { await store.disconnect(); vi.restoreAllMocks(); vi.unstubAllGlobals(); localStorage.clear(); });

describe("library storage", () => {
  it("keeps the old list and says so when the browser refuses to store (add and replace)", () => {
    store.saveToLibrary("One");
    const keep = store.library;
    vi.spyOn(libmod, "saveLibrary").mockReturnValue(false);
    expect(store.saveToLibrary("Two")).toBeNull();
    expect(store.library).toBe(keep);
    expect(store.libraryError).toMatch(/storage is full/);
    expect(store.replaceLibrary([])).toBe(false);
    expect(store.library).toBe(keep);
  });
  it("reports a full library even when some snapshots were added", () => {
    const snap = store.library.length ? store.library[0].snapshot : (store.saveToLibrary("Seed"), store.library[0].snapshot);
    store.library = [];
    const many = Array.from({ length: libmod.MAX_ENTRIES + 2 }, () => snap);
    const added = store.addToLibrary(many);
    expect(added).toHaveLength(libmod.MAX_ENTRIES);
    expect(store.libraryError).toMatch(/holds \d+ snapshots/);
  });
  it("edits and removes entries, cutting notes at 500 characters", () => {
    const e = store.saveToLibrary("N")!;
    store.setLibraryNote(e.id, "x".repeat(600));
    expect(store.library[0].note).toHaveLength(500);
    store.setLibraryNote("other", "ignored");
    expect(store.library[0].note).toHaveLength(500);
    store.removeFromLibrary(e.id);
    expect(store.library).toEqual([]);
  });
});

describe("library export and import", () => {
  it("exports the active preset, loading another one first, and handles a failed save", async () => {
    const names = presetList(store.tree!).map((p) => p.name).filter(Boolean);
    const other = names.find((n) => n !== currentPreset(store.tree!))!;
    const save = vi.spyOn(api, "saveTextFile").mockResolvedValue("here.json");
    expect(await store.exportPreset(other)).toBe("here.json");
    expect(currentPreset(store.tree!)).toBe(other);
    expect(store.notice).toBe("Saved here.json");
    save.mockRejectedValueOnce(new Error("disk full"));
    expect(await store.exportPreset(other)).toBeNull();
    expect(store.writeError).toBe("disk full");
    save.mockResolvedValueOnce(null);
    store.notice = "";
    expect(await store.exportPreset(other)).toBeNull();
    expect(store.notice).toBe("");
  });
  it("does not export without a connection", async () => {
    await store.disconnect();
    expect(await store.exportPreset("x")).toBeNull();
    expect(await store.backupAll()).toBeNull();
  });
  it("reports which file failed to parse, and ignores empty imports", async () => {
    expect(await store.importPresetFiles([text("nope")])).toMatch(/^f\.json: /);
    expect(await store.importPresetFiles([])).toBeNull();
  });
  it("adds several files to the library with a count and returns the library error", async () => {
    store.saveToLibrary("S");
    const snap = serializeSnapshot(store.library[0].snapshot);
    store.library = [];
    expect(await store.importPresetFiles([text(snap), text(snap)])).toBeNull();
    expect(store.library).toHaveLength(2);
    expect(store.notice).toBe("Added 2 of 2 presets to the Library. Apply one there to use it.");
    store.library = Array.from({ length: libmod.MAX_ENTRIES }, () => store.library[0]);
    expect(await store.importPresetFiles([text(snap), text(snap)])).toMatch(/holds \d+ snapshots/);
  });
  it("sends a single preset file to importAsNew", async () => {
    store.saveToLibrary("S");
    const snap = serializeSnapshot(store.library[0].snapshot);
    const before = store.library.length;
    expect(await store.importPresetFiles([text(snap)])).toBeNull();
    expect(store.library).toHaveLength(before); // it became a preset, not a library entry
  });
});

describe("whole-pedal backup", () => {
  it("refuses with unsaved edits", async () => {
    store.dirty = true;
    expect(await store.backupAll()).toBeNull();
    expect(store.notice).toBe("Save or discard your edits before backing up.");
    store.dirty = false;
  }, 15000);
  it("exports a chosen subset with slot numbers, or says there is nothing, and handles cancelled saves", async () => {
    const names = presetList(store.tree!).map((p) => p.name).filter(Boolean).slice(0, 2);
    const save = vi.spyOn(api, "saveTextFile").mockResolvedValue("sub.json");
    expect(await store.exportPresets(names)).toBe("sub.json");
    expect(JSON.parse(save.mock.calls[0][1]).slots).toHaveLength(2);
    expect(store.notice).toMatch(/Exported 2 presets: sub\.json/);
    save.mockResolvedValue(null);
    store.notice = "";
    expect(await store.exportPresets(names)).toBeNull();
    expect(store.notice).toBe("");
    expect(await store.exportBackup()).toBeNull();
    expect(store.notice).toBe("");
  }, 30000);
  it("reports a failure part-way, and one that cannot go back to the first preset", async () => {
    const real = api.selectPreset;
    let n = 0;
    vi.spyOn(api, "selectPreset").mockImplementation(async (name) => { if (++n === 2) throw new Error("link lost"); return real(name); });
    expect(await store.backupAll()).toBeNull();
    expect(store.writeError).toMatch(/Backup stopped: link lost/);
    expect(store.backup).toBeNull();
    vi.restoreAllMocks();
    n = 0;
    vi.spyOn(api, "selectPreset").mockImplementation(async (name) => { n++; if (n >= 2) throw "gone"; return real(name); });
    expect(await store.backupAll()).toBeNull();
    expect(store.writeError).toMatch(/Backup stopped: gone|could not return/);
  }, 30000);
  it("mutes the pedal while it steps through the presets and puts the volume back, even when the backup fails", async () => {
    const VOL = "root\\app\\output\\vol";
    const before = store.tree!.get(VOL)!.value;
    const writes: unknown[] = [];
    const wv = vi.spyOn(api, "writeValue").mockImplementation(async (p, v) => { if (p === VOL) writes.push(v); return { path: p, value: v }; });
    const real = api.selectPreset;
    let during: unknown;
    vi.spyOn(api, "selectPreset").mockImplementation(async (name) => { during = store.tree!.get(VOL)!.value; return real(name); });
    vi.spyOn(api, "saveTextFile").mockResolvedValue("x.json");
    await store.exportPresets(presetList(store.tree!).map((p) => p.name).filter(Boolean).slice(0, 2));
    expect(during).toBe(store.tree!.get(VOL)!.meta.min ?? 0);
    expect(writes).toEqual([store.tree!.get(VOL)!.meta.min ?? 0, before]);
    expect(store.tree!.get(VOL)!.value).toBe(before);
    // a failure part-way still restores it
    writes.length = 0;
    vi.spyOn(api, "selectPreset").mockImplementation(async () => { throw new Error("link lost"); });
    expect(await store.backupAll()).toBeNull();
    expect(writes[writes.length - 1]).toBe(before);
    // and a restore that fails is reported, since the pedal may still be muted
    wv.mockImplementation(async (p, v) => { if (writes.length >= 3) throw new Error("no link"); writes.push(v); return { path: p, value: v }; });
    await store.backupAll();
    expect(store.writeError).toMatch(/may still be muted: no link/);
  }, 30000);
  it("cancel stops after the current preset", async () => {
    const real = api.selectPreset;
    vi.spyOn(api, "selectPreset").mockImplementation(async (name) => { store.cancelBackup(); return real(name); });
    expect(await store.backupAll()).toBeNull();
    expect(store.notice).toBe("Backup cancelled.");
  }, 30000);
  it("will not start a second backup while one runs", async () => {
    store.backup = { done: 0, total: 1, name: "x" };
    expect(await store.backupAll()).toBeNull();
    store.backup = null;
  });
});
