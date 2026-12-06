import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fx from "../../public/tree.json";
import * as api from "./api";
import { store } from "./store.svelte";
import { ROUTER, parseChain } from "./chain";
import { captureSnapshot } from "./snapshot";

const GATE = "root\\app\\gate\\threshold";
const COMP = "root\\app\\drive\\on_off";
const val = (p: string) => store.tree!.get(p)!.value;
/** Let queued writes and timers settle (the store throttles writes with timers). */
const settle = async (p?: Promise<unknown>) => { for (let i = 0; i < 8; i++) await vi.advanceTimersByTimeAsync(100); return p; };

beforeEach(async () => {
  localStorage.clear();
  vi.useFakeTimers();
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(fx))));
  await store.connect("sim");
  store.setEditing(true);
  store.library = [];
  store.setlists = { lists: [], active: null };
});
afterEach(async () => {
  await store.disconnect();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const edit = async (path: string, v: unknown) => { store.setValue(path, v); await settle(); };

describe("undo and redo", () => {
  it("steps a parameter back and forward, tracking the edited flag against the saved state", async () => {
    expect(store.canUndo).toBe(false);
    await edit(GATE, -20);
    expect(store.dirty).toBe(true);
    expect(store.canUndo).toBe(true);
    expect(store.undoLabel).toContain("hreshold");
    await settle(store.undo());
    expect(val(GATE)).toBe(-60);
    expect(store.dirty).toBe(false); // back at the saved sound
    expect(store.canRedo).toBe(true);
    await settle(store.redo());
    expect(val(GATE)).toBe(-20);
    expect(store.dirty).toBe(true);
  });

  it("treats a whole drag as one step", async () => {
    for (const v of [-50, -40, -30]) { store.setValue(GATE, v); await vi.advanceTimersByTimeAsync(60); }
    await settle();
    await settle(store.undo());
    expect(val(GATE)).toBe(-60);
    expect(store.canUndo).toBe(false);
  });

  it("undoes a chain edit", async () => {
    const before = JSON.stringify(val(ROUTER));
    await store.moveBlock(0, 3);
    await settle();
    expect(JSON.stringify(val(ROUTER))).not.toBe(before);
    await settle(store.undo());
    expect(JSON.stringify(val(ROUTER))).toBe(before);
    expect(store.dirty).toBe(false);
  });

  it("after a save, undo makes the preset edited again and redo makes it saved again", async () => {
    await edit(GATE, -20);
    expect(await store.savePreset()).toBe(true);
    expect(store.dirty).toBe(false);
    await settle(store.undo());
    expect(store.dirty).toBe(true);
    await settle(store.redo());
    expect(store.dirty).toBe(false);
  });

  it("is cleared by switching preset and needs editing unlocked", async () => {
    await edit(GATE, -20);
    const other = (store.tree!.get("root\\presets")!.value as string[])[1];
    const switched = store.selectPreset(other);
    await settle();
    store.answerPrompt("discard");
    await settle(switched);
    expect(store.canUndo).toBe(false);
    await edit(GATE, -30);
    store.setEditing(false);
    await settle(store.undo());
    expect(val(GATE)).toBe(-30);
    expect(store.notice).toMatch(/Enable editing/);
  });

  it("does not record settings or global values", async () => {
    await edit("root\\app\\output\\vol", 0.5);
    expect(store.canUndo).toBe(false);
  });

  it("starts again when a step cannot be replayed", async () => {
    await edit(GATE, -20);
    vi.spyOn(api, "writeValue").mockRejectedValue(new Error("no"));
    await settle(store.undo());
    expect(store.notice).toMatch(/Could not undo/);
    expect(store.canUndo).toBe(false);
    expect(store.dirty).toBe(true);
  });
});

describe("A/B compare", () => {
  it("flips between the saved sound and the edits without losing either", async () => {
    await store.toggleCompare();
    expect(store.notice).toMatch(/Nothing to compare/);
    await edit(GATE, -20);
    await edit(COMP, "ON");
    await settle(store.toggleCompare());
    expect(store.compare).toBe("saved");
    expect(val(GATE)).toBe(-60);
    expect(val(COMP)).toBe("OFF");
    expect(store.dirty).toBe(true); // closing now still asks about the edits
    await settle(store.toggleCompare());
    expect(store.compare).toBe("edited");
    expect(val(GATE)).toBe(-20);
    expect(val(COMP)).toBe("ON");
    expect(store.diffFromSaved()!.rows.map((r) => r.path).sort()).toEqual([COMP, GATE].sort());
  });

  it("ends the comparison when something is edited, and saves the edits rather than the old sound", async () => {
    await edit(GATE, -20);
    await settle(store.toggleCompare());
    expect(store.compare).toBe("saved");
    expect(await store.savePreset()).toBe(true);
    await settle();
    expect(val(GATE)).toBe(-20); // edits came back before saving
    expect(store.compare).toBeNull();
    expect(store.dirty).toBe(false);
    await edit(GATE, -30);
    expect(store.compare).toBeNull();
  });
});

describe("snapshots", () => {
  it("applies a snapshot as one undoable step and reports what it skipped", async () => {
    const snap = captureSnapshot(store.tree!, { name: "Other" });
    snap.values[GATE] = -25;
    snap.values[COMP] = "ON";
    snap.values["root\\app\\gate\\missing"] = 1;
    expect(await settle(store.applySnapshot(snap))).toBe(true);
    expect(val(GATE)).toBe(-25);
    expect(val(COMP)).toBe("ON");
    expect(store.dirty).toBe(true);
    expect(store.applyReport).toMatchObject({ name: "Other", applied: 2, skipped: [{ why: expect.stringContaining("not found") }] });
    await settle(store.undo());
    expect(val(GATE)).toBe(-60);
    expect(val(COMP)).toBe("OFF");
    expect(store.canUndo).toBe(false);
  });

  it("is refused on a pedal until it has been tried on one", async () => {
    store.source = "usb";
    expect(await store.applySnapshot(captureSnapshot(store.tree!, { name: "X" }))).toBe(false);
    expect(store.notice).toMatch(/simulator only/);
    store.source = "sim";
  });

  it("creates a new preset from a snapshot, with a unique name, and saves it", async () => {
    const snap = captureSnapshot(store.tree!, { name: (store.tree!.get("root\\presets")!.value as string[])[0] });
    snap.values[GATE] = -33;
    expect(await settle(store.importAsNew(snap))).toBe(true);
    const names = store.tree!.get("root\\presets")!.value as string[];
    expect(names.filter((n) => n.startsWith(snap.name)).length).toBe(2);
    expect(val("root\\app\\preset")).toBe(`${snap.name} 2`);
    expect(val(GATE)).toBe(-33);
    expect(store.dirty).toBe(false);
  });

  it("diffs the sound now against a snapshot", async () => {
    const snap = captureSnapshot(store.tree!, { name: "S" });
    await edit(GATE, -20);
    expect(store.diffWithCurrent(snap)!.rows).toEqual([expect.objectContaining({ path: GATE, a: -20, b: -60 })]);
  });
});

describe("library and files", () => {
  it("keeps the current sound, remembers it, notes and deletes", () => {
    const e = store.saveToLibrary("Mine")!;
    expect(e.snapshot.name).toBe("Mine");
    expect(JSON.parse(localStorage.getItem("stomp.library")!)).toHaveLength(1);
    store.setLibraryNote(e.id, "for the bridge");
    expect(store.library[0].note).toBe("for the bridge");
    store.removeFromLibrary(e.id);
    expect(store.library).toEqual([]);
  });

  it("reports a full browser store without keeping the entry", () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("quota"); });
    expect(store.saveToLibrary("X")).toBeNull();
    expect(store.library).toEqual([]);
    expect(store.libraryError).toMatch(/storage is full/);
  });

  it("stops adding at the limit and says so", () => {
    const snap = store.currentSnapshot("S")!;
    expect(store.addToLibrary(Array.from({ length: store.libraryLimit + 3 }, () => snap))).toHaveLength(store.libraryLimit);
    expect(store.libraryError).toMatch(/holds 60/);
  });

  it("exports through the file helper", async () => {
    const spy = vi.spyOn(api, "saveTextFile").mockResolvedValue("/Downloads/x.stomppreset.json");
    await store.exportSnapshot(store.currentSnapshot("Brit Lead")!);
    expect(spy.mock.calls[0][0]).toBe("Brit Lead.stomppreset.json");
    expect(JSON.parse(spy.mock.calls[0][1]).format).toBe("stompstation-preset");
    expect(store.notice).toContain("/Downloads/x");
  });
});

describe("whole-pedal backup", () => {
  it("reads every preset and returns to the one that was active", async () => {
    const names = (store.tree!.get("root\\presets")!.value as string[]).filter(Boolean);
    const start = val("root\\app\\preset");
    const b = await settle(store.backupAll());
    expect((b as never as { presets: unknown[] }).presets).toHaveLength(names.length);
    expect(val("root\\app\\preset")).toBe(start);
    expect(store.backup).toBeNull();
    expect(store.dirty).toBe(false);
  });
  it("refuses while there are unsaved edits", async () => {
    await edit(GATE, -20);
    expect(await store.backupAll()).toBeNull();
    expect(store.notice).toMatch(/Save or discard/);
  });
  it("reports a failure and still returns to the first preset", async () => {
    const start = val("root\\app\\preset");
    const real = api.selectPreset;
    let n = 0;
    vi.spyOn(api, "selectPreset").mockImplementation(async (name) => { if (++n === 3) throw new Error("link lost"); return real(name); });
    expect(await settle(store.backupAll())).toBeNull();
    expect(store.writeError).toMatch(/Backup stopped: link lost/);
    expect(val("root\\app\\preset")).toBe(start);
  });
});

describe("setlists", () => {
  it("creates, edits, remembers and steps", async () => {
    const [a, b, c] = (store.tree!.get("root\\presets")!.value as string[]).filter(Boolean);
    const id = store.createSetlist("Gig");
    expect(store.activeSetlist?.name).toBe("Gig");
    store.addToSetlist(id, a); store.addToSetlist(id, c); store.addToSetlist(id, b);
    store.moveInSetlist(id, 2, 1);
    store.setSetlistNote(id, 0, "capo 2");
    expect(store.activeSetlist!.items.map((i) => i.preset)).toEqual([a, b, c]);
    expect(JSON.parse(localStorage.getItem(`stomp.setlists.${store.name}`)!).lists[0].items[0].note).toBe("capo 2");
    await settle(store.selectPreset(a));
    await settle(store.stepSetlist(1));
    expect(val("root\\app\\preset")).toBe(b);
    await settle(store.stepSetlist(1));
    await settle(store.stepSetlist(1));
    expect(val("root\\app\\preset")).toBe(c);
    expect(store.notice).toMatch(/end of the setlist/);
    store.removeFromSetlist(id, 0);
    store.renameSetlist(id, "Renamed");
    expect(store.activeSetlist).toMatchObject({ name: "Renamed", items: [{ preset: b }, { preset: c }] });
    store.deleteSetlist(id);
    expect(store.activeSetlist).toBeNull();
  });
});

describe("shortcuts", () => {
  it("run only in the main view with no dialog open", async () => {
    await edit(GATE, -20);
    expect(store.runShortcut("undo")).toBe(true);
    await settle();
    expect(val(GATE)).toBe(-60);
    store.view = "settings";
    expect(store.runShortcut("undo")).toBe(false);
    store.view = "main";
  });
});

describe("notices", () => {
  it("stack, hide one by one after 3 seconds, merge repeats, and are capped; errors stay", async () => {
    store.notice = "first";
    await vi.advanceTimersByTimeAsync(2000);
    store.notice = "second";
    expect(store.notices.map((n) => n.text)).toEqual(["first", "second"]);
    expect(store.notice).toBe("second");
    await vi.advanceTimersByTimeAsync(1100);
    expect(store.notices.map((n) => n.text)).toEqual(["second"]); // first aged out on its own clock
    store.notice = "second"; // the same again: restart, no copy
    await vi.advanceTimersByTimeAsync(2000);
    expect(store.notices).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1100);
    expect(store.notices).toEqual([]);
    for (const t of ["a", "b", "c", "d", "e"]) store.notice = t;
    expect(store.notices.map((n) => n.text)).toEqual(["b", "c", "d", "e"]);
    store.dismissNotice(store.notices[0].id);
    expect(store.notices.map((n) => n.text)).toEqual(["c", "d", "e"]);
    store.notice = "";
    expect(store.notices).toEqual([]);
    store.writeError = "boom";
    await vi.advanceTimersByTimeAsync(10_000);
    expect(store.writeError).toBe("boom");
  });

  it("undo, redo and save each leave their own line", async () => {
    await edit(GATE, -20);
    await settle(store.undo());
    await settle(store.redo());
    expect(store.notices.map((n) => n.text.split(":")[0])).toEqual(["Undid", "Redid"]);
  });
});

describe("export cancelled", () => {
  it("says nothing when the user cancels the Save dialog", async () => {
    vi.spyOn(api, "saveTextFile").mockResolvedValue(null);
    expect(await store.exportSnapshot(store.currentSnapshot("X")!)).toBeNull();
    expect(store.notice).toBe("");
  });
});
