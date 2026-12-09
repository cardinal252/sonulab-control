// Portable backup: failure and edge paths of the export and the restore (the happy path is in PortableBackup.test.ts).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fx from "../../public/tree.json";
import * as api from "./api";
import { store } from "./store.svelte";
import { portable } from "./portable.svelte";
import { models } from "./models.svelte";
import { saveModelNotes } from "./library";
import { BUNDLE_MAX_BYTES } from "./bundle";

const DELAY = "root\\app\\delay";
const file = (text: string, name = "s.json", size = text.length) => ({ name, size, text: async () => text });
let saved = "";
beforeEach(async () => {
  localStorage.clear();
  saved = "";
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(fx))));
  vi.spyOn(api, "saveTextFile").mockImplementation(async (_n, t) => { saved = t; return "where.json"; });
  await store.connect("sim");
  store.setEditing(true);
  store.templates = [];
  store.library = [];
  store.setlists = { lists: [], active: null };
  portable.withPresets = false;
  portable.error = "";
});
afterEach(async () => {
  portable.close();
  portable.withPresets = false;
  await store.disconnect();
  vi.restoreAllMocks(); vi.unstubAllGlobals(); localStorage.clear();
});

/** Export something of every kind, then empty the editor again. Returns the file text. */
async function everything(): Promise<string> {
  store.saveToLibrary("Snap");
  store.saveTemplate(DELAY, "Echo");
  saveModelNotes(store.name, { m1: { tags: ["fav"], note: "n", sentAs: "S" } });
  const id = store.createSetlist("Set");
  store.addToSetlist(id, "Brit Lead - HP42");
  await store.setBridgeRules([{ channel: 1, cc: 7, target: "root\\app\\reverb\\mix", min: 0, max: 100 }]);
  await portable.export();
  const text = saved;
  store.library = []; store.templates = []; store.setlists = { lists: [], active: null };
  await store.setBridgeRules([]);
  saveModelNotes(store.name, {});
  models.restoreNotes({});
  return text;
}

describe("portable export", () => {
  it("does nothing while it is already busy", async () => {
    portable.busy = true;
    expect(await portable.export()).toBeNull();
    portable.busy = false;
    expect(saved).toBe("");
  });
  it("stops quietly when the pedal read is cancelled", async () => {
    portable.withPresets = true;
    vi.spyOn(store, "backupAll").mockResolvedValue(null);
    expect(await portable.export()).toBeNull();
    expect(saved).toBe("");
    expect(portable.error).toBe("");
    expect(portable.busy).toBe(false);
  });
  it("reports a file that is too large, and a non-Error failure", async () => {
    store.saveToLibrary("Big");
    vi.spyOn(store, "collectSetlistPdfs").mockResolvedValue({ pdfs: [], left: 0 } as never);
    const big = "x".repeat(BUNDLE_MAX_BYTES + 1);
    store.library[0].note = big;
    expect(await portable.export()).toBeNull();
    expect(portable.error).toMatch(/too large for one file/);
    expect(portable.busy).toBe(false);
    store.library[0].note = "";
    vi.spyOn(api, "saveTextFile").mockRejectedValue("disk gone");
    expect(await portable.export()).toBeNull();
    expect(portable.error).toBe("disk gone");
  });
  it("says nothing when the save dialog is cancelled, and counts left-out PDFs", async () => {
    vi.spyOn(api, "saveTextFile").mockResolvedValueOnce(null);
    store.notice = "";
    expect(await portable.export()).toBeNull();
    expect(store.notice).toBe("");
    vi.spyOn(store, "collectSetlistPdfs").mockResolvedValue({ pdfs: [], left: 1 } as never);
    await portable.export();
    expect(store.notice).toMatch(/\(1 PDF was left out/);
    vi.spyOn(store, "collectSetlistPdfs").mockResolvedValue({ pdfs: [], left: 3 } as never);
    await portable.export();
    expect(store.notice).toMatch(/\(3 PDFs were left out/);
  });
});

describe("portable load and restore", () => {
  it("refuses a file over the size limit and one that is not a bundle", async () => {
    await portable.load(file("{}", "huge.json", BUNDLE_MAX_BYTES + 1));
    expect(portable.error).toBe("huge.json: That file is too large to be a setup file."); // the name appears once
    expect(portable.bundle).toBeNull();
    await portable.load(file("nope", "bad.json"));
    expect(portable.error).toMatch(/^bad\.json: /);
    await portable.load({ name: "t.json", size: 1, text: async () => { throw "read failed"; } });
    expect(portable.error).toBe("t.json: read failed");
    expect(portable.result).toBeNull();
  });
  it("restores every section, singular and plural notices, and keeps the pedal untouched", async () => {
    const text = await everything();
    const apply = vi.spyOn(store, "applySnapshot");
    await portable.load(file(text, "all.json"));
    expect(portable.chosen).toEqual(expect.arrayContaining(["library", "setlists", "bridge", "modelNotes", "templates"]));
    expect(portable.result).not.toBeNull();
    expect(portable.restore()).toBe(true);
    expect(store.notice).toBe("Restored 1 snapshot, 1 setlist, 1 MIDI rule, 1 capture note, 1 template. Nothing was written to the pedal.");
    expect(store.library).toHaveLength(1);
    expect(store.templates).toHaveLength(1);
    expect(store.bridgeRules).toHaveLength(1);
    expect(portable.bundle).toBeNull();
    expect(apply).not.toHaveBeenCalled();
  });
  it("restores nothing for a section that was toggled off, and toggles back on", async () => {
    const text = await everything();
    await portable.load(file(text));
    portable.toggle("library");
    expect(portable.chosen).not.toContain("library");
    portable.toggle("library");
    expect(portable.chosen).toContain("library");
    for (const id of [...portable.chosen]) portable.toggle(id);
    expect(portable.restore()).toBe(true);
    expect(store.notice).toBe("Nothing new to restore: it is all here already.");
  });
  it("selects the presets section when the file carries pedal presets", async () => {
    portable.withPresets = true;
    await portable.export();
    portable.withPresets = false;
    await portable.load(file(saved));
    expect(portable.chosen).toContain("presets");
  }, 30000);
  it("keeps the preview open and shows the reason when the library cannot be stored", async () => {
    const text = await everything();
    await portable.load(file(text));
    vi.spyOn(store, "replaceLibrary").mockReturnValue(false);
    store.libraryError = "";
    expect(portable.restore()).toBe(false);
    expect(portable.error).toMatch(/storage is full/);
    store.libraryError = "Quota";
    expect(portable.restore()).toBe(false);
    expect(portable.error).toBe("Quota");
    expect(portable.bundle).not.toBeNull();
  });
  it("restore does nothing without a preview", () => {
    expect(portable.restore()).toBe(false);
  });
});
