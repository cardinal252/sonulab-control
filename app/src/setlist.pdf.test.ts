// Setlist PDFs through the store: attach, replace, remove, delete with the song or list, carry in an export file, import.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fx from "../public/tree.json";
import * as api from "./lib/api";
import * as pdfs from "./lib/pdfstore";
import { store } from "./lib/store.svelte";
import { serializeSetlists } from "./lib/transfer";

const pdf = (body = "%PDF-1.4 chart", name = "chart.pdf") => new File([body], name, { type: "application/pdf" });
const items = (id: string) => store.setlists.lists.find((l) => l.id === id)!.items;
const tick = () => new Promise((r) => setTimeout(r, 0));
let del: ReturnType<typeof vi.spyOn>;
let put: ReturnType<typeof vi.spyOn>;
let n = 0;

beforeEach(async () => {
  localStorage.clear();
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(fx))));
  await store.connect("sim");
  n = 0;
  put = vi.spyOn(pdfs, "putPdf").mockImplementation(async () => `k${++n}`);
  del = vi.spyOn(pdfs, "deletePdf").mockResolvedValue(undefined);
});
afterEach(async () => { await store.disconnect(); vi.restoreAllMocks(); vi.unstubAllGlobals(); localStorage.clear(); });

describe("attaching PDFs", () => {
  it("attaches, replaces (dropping the old file) and removes", async () => {
    const id = store.createSetlist("Gig");
    store.addToSetlist(id, "Clean", "Intro");
    expect(await store.attachSetlistPdf(id, 0, pdf())).toBe(true);
    expect(items(id)[0].pdf).toEqual({ id: "k1", name: "chart.pdf", size: 14 });
    expect(await store.attachSetlistPdf(id, 0, pdf("%PDF- again", "b.pdf"))).toBe(true);
    expect(items(id)[0].pdf?.id).toBe("k2");
    expect(del).toHaveBeenCalledWith("k1");
    store.removeSetlistPdf(id, 0);
    expect(items(id)[0].pdf).toBeUndefined();
    expect(del).toHaveBeenCalledWith("k2");
    del.mockClear();
    store.removeSetlistPdf(id, 0); // nothing to remove
    expect(del).not.toHaveBeenCalled();
  });
  it("refuses a file that is not a PDF, and says when the device will not keep it", async () => {
    const id = store.createSetlist("Gig");
    store.addToSetlist(id, "Clean");
    expect(await store.attachSetlistPdf(id, 0, pdf("hello"))).toBe(false);
    expect(store.notice).toMatch(/not a PDF/);
    put.mockResolvedValueOnce(null);
    expect(await store.attachSetlistPdf(id, 0, pdf())).toBe(false);
    expect(store.notice).toMatch(/Could not keep/);
    expect(items(id)[0].pdf).toBeUndefined();
  });
  it("deletes a song's PDF with the song, and every PDF with the setlist", async () => {
    const id = store.createSetlist("Gig");
    store.addToSetlist(id, "A"); store.addToSetlist(id, "B");
    await store.attachSetlistPdf(id, 0, pdf()); await store.attachSetlistPdf(id, 1, pdf());
    store.removeFromSetlist(id, 0);
    expect(del).toHaveBeenCalledWith("k1");
    store.deleteSetlist(id);
    expect(del).toHaveBeenCalledWith("k2");
  });
});

describe("exporting and importing setlists with PDFs", () => {
  it("writes the PDF into the file, counts what was left out, and does nothing with no setlists", async () => {
    const save = vi.spyOn(api, "saveTextFile").mockResolvedValue("Gig.stomplists.json");
    expect(await store.exportSetlists()).toBeNull();
    expect(store.notice).toMatch(/no setlists/);
    const id = store.createSetlist("Gig");
    store.addToSetlist(id, "A"); store.addToSetlist(id, "B");
    await store.attachSetlistPdf(id, 0, pdf()); await store.attachSetlistPdf(id, 1, pdf());
    vi.spyOn(pdfs, "pdfToBase64").mockImplementation(async (k) => (k === "k1" ? btoa("%PDF-1.4 chart") : null));
    expect(await store.exportSetlists([id])).toBe("Gig.stomplists.json");
    expect(JSON.parse(save.mock.calls[0][1]).setlists[0].items[0].pdf.data).toBe(btoa("%PDF-1.4 chart"));
    expect(store.notice).toMatch(/Saved 1 setlist.*1 PDF was left out/);
    save.mockResolvedValue(null);
    expect(await store.exportSetlists()).toBeNull();
  });
  it("imports a file's PDFs onto the new songs, and reports ones it cannot keep", async () => {
    const good = btoa("%PDF-1.4 chart"), bad = btoa("not a pdf at all");
    const text = serializeSetlists(
      [{ id: "q", name: "Theirs", items: [{ preset: "A", song: "", note: "", pdf: { id: "x", name: "a.pdf", size: 1 } }, { preset: "B", song: "", note: "", pdf: { id: "y", name: "b.pdf", size: 1 } }] }],
      new Map([["x", good], ["y", bad]]),
    );
    const [id] = store.importSetlists(text);
    await vi.waitFor(() => expect(items(id)[0].pdf?.name).toBe("a.pdf"));
    await tick();
    expect(items(id)[1].pdf).toBeUndefined();
    expect(store.notice).toMatch(/1 PDF in that file was not kept/);
  });
  it("reports several PDFs that could not be kept, and a device that will not store any", async () => {
    put.mockResolvedValue(null);
    const good = btoa("%PDF-1.4 chart");
    const text = serializeSetlists(
      [{ id: "q", name: "T", items: [{ preset: "A", song: "", note: "", pdf: { id: "x", name: "a.pdf", size: 1 } }, { preset: "B", song: "", note: "", pdf: { id: "y", name: "b.pdf", size: 1 } }] }],
      new Map([["x", good], ["y", good]]),
    );
    store.importSetlists(text);
    await vi.waitFor(() => expect(store.notice).toMatch(/2 PDFs in that file were not kept/));
  });
  it("adds a setlist with no PDFs and names a single missing preset", () => {
    store.importSetlists(serializeSetlists([{ id: "q", name: "One", items: [{ preset: "Nowhere", song: "", note: "" }] }]));
    expect(store.notice).toMatch(/1 preset name is not on this pedal/);
    store.importSetlists(serializeSetlists([{ id: "r", name: "Two", items: [] }]));
    expect(store.notice).toMatch(/^Added 1 setlist\.$/);
  });
});
