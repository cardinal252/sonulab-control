// Setlist editing through the store: storage refusal, renaming, active list rules, reordering bounds, file import and export
// notices, stepping at the ends.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fx from "../../public/tree.json";
import * as api from "./api";
import * as ps from "./pdfstore";
import { store } from "./store.svelte";
import { currentPreset, presetList } from "./model";
import { serializeSetlists } from "./transfer";

const items = (id: string) => store.setlists.lists.find((l) => l.id === id)!.items;
const names = () => presetList(store.tree!).map((p) => p.name).filter(Boolean);

beforeEach(async () => {
  localStorage.clear();
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(fx))));
  await store.connect("sim");
  store.setlists = { lists: [], active: null };
  store.notice = "";
});
afterEach(async () => { await store.disconnect(); vi.restoreAllMocks(); vi.unstubAllGlobals(); localStorage.clear(); });

describe("setlist editing", () => {
  it("the first list becomes active, a later one does not; deleting the active one clears it", () => {
    const a = store.createSetlist("A");
    const b = store.createSetlist("B");
    expect(store.setlists.active).toBe(a);
    store.deleteSetlist(b);
    expect(store.setlists.active).toBe(a);
    store.deleteSetlist(a);
    expect(store.setlists.active).toBeNull();
  });
  it("renames (trimmed, capped, never to empty) and ignores an unknown active id", () => {
    const a = store.createSetlist("A");
    store.renameSetlist(a, "  Friday  ");
    expect(store.setlists.lists[0].name).toBe("Friday");
    store.renameSetlist(a, "   ");
    expect(store.setlists.lists[0].name).toBe("Friday");
    store.renameSetlist(a, "x".repeat(100));
    expect(store.setlists.lists[0].name).toHaveLength(60);
    store.setActiveSetlist("nope");
    expect(store.setlists.active).toBe(a);
    store.setActiveSetlist(null);
    expect(store.setlists.active).toBeNull();
  });
  it("trims song names, caps notes, removes and moves within bounds only", () => {
    const a = store.createSetlist("A");
    for (const p of ["p1", "p2", "p3"]) store.addToSetlist(a, p, "s".repeat(80));
    expect(items(a)[0].song).toHaveLength(60);
    store.setSetlistSong(a, 1, "  Title  ");
    expect(items(a)[1].song).toBe("Title");
    store.setSetlistNote(a, 2, "n".repeat(50000));
    expect(items(a)[2].note).toHaveLength(20000);
    store.moveInSetlist(a, 0, 2);
    expect(items(a).map((i) => i.preset)).toEqual(["p2", "p3", "p1"]);
    store.moveInSetlist(a, -1, 1);
    store.moveInSetlist(a, 0, 9);
    store.moveInSetlist(a, 9, 0);
    store.moveInSetlist(a, 0, -1);
    expect(items(a).map((i) => i.preset)).toEqual(["p2", "p3", "p1"]);
    store.removeFromSetlist(a, 0);
    expect(items(a).map((i) => i.preset)).toEqual(["p3", "p1"]);
    store.addToSetlist("unknown", "x");
    expect(store.setlists.lists).toHaveLength(1);
  });
  it("tells the user when the browser cannot keep the setlists", () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("full"); });
    store.createSetlist("A");
    expect(store.notice).toBe("Could not remember the setlists (browser storage is full).");
  });
});

describe("setlist PDFs", () => {
  const pdf = () => new File([new Uint8Array([0x25, 0x50, 0x44, 0x46])], "chart.pdf", { type: "application/pdf" });
  it("says why a PDF was refused or not kept", async () => {
    const a = store.createSetlist("A");
    store.addToSetlist(a, "p1");
    vi.spyOn(ps, "pdfProblem").mockResolvedValueOnce("That is not a PDF.");
    expect(await store.attachSetlistPdf(a, 0, pdf())).toBe(false);
    expect(store.notice).toBe("That is not a PDF.");
    vi.spyOn(ps, "pdfProblem").mockResolvedValue(null);
    vi.spyOn(ps, "putPdf").mockResolvedValueOnce(null);
    expect(await store.attachSetlistPdf(a, 0, pdf())).toBe(false);
    expect(store.notice).toMatch(/Could not keep that PDF/);
  });
  it("attaches, replaces (deleting the old file) and removes a PDF", async () => {
    const a = store.createSetlist("A");
    store.addToSetlist(a, "p1");
    vi.spyOn(ps, "pdfProblem").mockResolvedValue(null);
    const put = vi.spyOn(ps, "putPdf").mockResolvedValueOnce("k1").mockResolvedValueOnce("k2");
    const del = vi.spyOn(ps, "deletePdf").mockResolvedValue();
    expect(await store.attachSetlistPdf(a, 0, pdf())).toBe(true);
    expect(items(a)[0].pdf).toMatchObject({ id: "k1", name: "chart.pdf" });
    expect(await store.attachSetlistPdf(a, 0, pdf())).toBe(true);
    expect(del).toHaveBeenCalledWith("k1");
    expect(put).toHaveBeenCalledTimes(2);
    store.removeSetlistPdf(a, 5);
    expect(items(a)[0].pdf).toBeDefined();
    store.removeSetlistPdf(a, 0);
    expect(items(a)[0].pdf).toBeUndefined();
    expect(del).toHaveBeenCalledWith("k2");
    store.attachSetlistPdf(a, 0, pdf());
  });
  it("deleting a list or a song drops its PDF file", async () => {
    const a = store.createSetlist("A");
    store.addToSetlist(a, "p1");
    store.addToSetlist(a, "p2");
    vi.spyOn(ps, "pdfProblem").mockResolvedValue(null);
    vi.spyOn(ps, "putPdf").mockResolvedValueOnce("k1").mockResolvedValueOnce("k2");
    const del = vi.spyOn(ps, "deletePdf").mockResolvedValue();
    await store.attachSetlistPdf(a, 0, pdf());
    await store.attachSetlistPdf(a, 1, pdf());
    store.removeFromSetlist(a, 0);
    expect(del).toHaveBeenCalledWith("k1");
    store.deleteSetlist(a);
    expect(del).toHaveBeenCalledWith("k2");
  });
  it("collects PDFs under the size budget and counts the ones left out", async () => {
    const a = store.createSetlist("A");
    for (const p of ["p1", "p2", "p3"]) store.addToSetlist(a, p);
    store.setlists.lists[0].items = store.setlists.lists[0].items.map((it, i) => ({ ...it, pdf: { id: `k${i}`, name: "n", size: 1 } }));
    vi.spyOn(ps, "pdfToBase64").mockImplementation(async (id) => (id === "k0" ? "AAAA" : id === "k1" ? "B".repeat(100) : null));
    const r = await store.collectSetlistPdfs(store.setlists.lists);
    expect(r.pdfs.size).toBe(2);
    expect(r.left).toBe(1);
    // A duplicate of an id already collected is not read twice.
    store.setlists.lists[0].items[2].pdf = { id: "k0", name: "n", size: 1 };
    const again = await store.collectSetlistPdfs(store.setlists.lists);
    expect([again.pdfs.size, again.left]).toEqual([2, 0]);
  });
});

describe("setlist files", () => {
  it("exports nothing when there are no lists, and words the notice for one, many and left-out PDFs", async () => {
    expect(await store.exportSetlists()).toBeNull();
    expect(store.notice).toBe("There are no setlists to export.");
    const a = store.createSetlist("A");
    const b = store.createSetlist("B");
    const save = vi.spyOn(api, "saveTextFile").mockResolvedValue("sl.json");
    await store.exportSetlists([a]);
    expect(store.notice).toBe("Saved 1 setlist: sl.json");
    await store.exportSetlists();
    expect(store.notice).toBe("Saved 2 setlists: sl.json");
    store.notice = "";
    save.mockResolvedValue(null);
    expect(await store.exportSetlists([b])).toBeNull();
    expect(store.notice).toBe("");
    store.addToSetlist(a, "p");
    store.setlists.lists[0].items[0].pdf = { id: "gone", name: "n", size: 1 };
    save.mockResolvedValue("sl.json");
    await store.exportSetlists([a]);
    expect(store.notice).toMatch(/\(1 PDF was left out/);
  });
  it("imports, noting presets this pedal lacks, and refuses an empty or bad file", () => {
    const present = names()[0];
    const l1 = { id: "i1", name: "In", items: [{ preset: present, song: "", note: "" }, { preset: "Nope A", song: "", note: "" }] };
    const l2 = { id: "i2", name: "In2", items: [{ preset: "Nope B", song: "", note: "" }] };
    const ids = store.importSetlists(serializeSetlists([l1, l2]));
    expect(ids).toHaveLength(2);
    expect(store.notice).toBe("Added 2 setlists. 2 preset names are not on this pedal; Live skips them.");
    store.importSetlists(serializeSetlists([{ ...l2, items: [{ preset: "Nope C", song: "", note: "" }] }]));
    expect(store.notice).toBe("Added 1 setlist. 1 preset name is not on this pedal; Live skips them.");
    store.importSetlists(serializeSetlists([{ ...l1, items: [{ preset: present, song: "", note: "" }] }]));
    expect(store.notice).toBe("Added 1 setlist.");
    expect(() => store.importSetlists(serializeSetlists([]))).toThrow(/no setlists/);
    expect(() => store.importSetlists("garbage")).toThrow();
  });
  it("restoreSetlists keeps at most 50 lists", () => {
    const lists = Array.from({ length: 55 }, (_, i) => ({ id: `l${i}`, name: `L${i}`, items: [] }));
    store.restoreSetlists(lists, new Map());
    expect(store.setlists.lists).toHaveLength(50);
  });
});

describe("stepping through a setlist", () => {
  it("says it is at the end or the start, and does nothing without a list", async () => {
    await store.stepSetlist(1);
    expect(store.notice).toBe("");
    const [a, b] = names();
    const id = store.createSetlist("S");
    store.addToSetlist(id, a);
    store.addToSetlist(id, b);
    await store.selectPreset(a);
    await store.stepSetlist(-1);
    expect(store.notice).toBe("That is the start of the setlist.");
    await store.selectPreset(b);
    await store.stepSetlist(1);
    expect(store.notice).toBe("That is the end of the setlist.");
    expect(currentPreset(store.tree!)).toBe(b);
  });
});
