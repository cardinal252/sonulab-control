// The Library sheet's setlist and snapshot tabs: song rows (reorder, remove, big note editor, PDFs), list switching,
// import/export errors, keeping a snapshot, and the Escape layers.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/svelte";
import fx from "../../public/tree.json";
import * as api from "../lib/api";
import { librarySheet } from "../lib/librarysheet.svelte";
import { store } from "../lib/store.svelte";
import { SETLIST_MAX_BYTES, serializeSetlists } from "../lib/transfer";
import LibrarySheet from "./LibrarySheet.svelte";

const names = () => (store.tree!.get("root\\presets")!.value as string[]).filter(Boolean);
const f = (text: string, name = "x.json") => new File([text], name);

beforeEach(async () => {
  localStorage.clear();
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(fx))));
  await store.connect("sim");
  store.setEditing(true);
  store.library = [];
  store.setlists = { lists: [], active: null };
  store.notice = "";
  librarySheet.show("setlists");
});
afterEach(async () => { cleanup(); librarySheet.close(); await store.disconnect(); vi.restoreAllMocks(); vi.unstubAllGlobals(); localStorage.clear(); });

const items = () => screen.queryAllByTestId("sl-item");
const order = () => items().map((li) => li.querySelector(".pn")!.textContent);

describe("setlist tab", () => {
  it("shows an empty state, creates a list with Enter, and adds presets", async () => {
    render(LibrarySheet);
    expect((screen.getByTestId("sl-select") as HTMLSelectElement).textContent).toBe("No setlists");
    expect(screen.queryByTestId("sl-items")).toBeNull();
    await fireEvent.input(screen.getByTestId("sl-new-name"), { target: { value: "Gig" } });
    await fireEvent.submit(screen.getByTestId("sl-new-name").closest("form")!);
    expect(store.setlists.lists.map((l) => l.name)).toEqual(["Gig"]);
    expect((screen.getByTestId("sl-new-name") as HTMLInputElement).value).toBe("");
    expect(screen.getByText("Empty. Add presets below.")).toBeTruthy();
    expect((screen.getByTestId("sl-add") as HTMLButtonElement).disabled).toBe(true);
    const [a, b] = names();
    for (const n of [a, b]) { await fireEvent.change(screen.getByTestId("sl-pick"), { target: { value: n } }); await fireEvent.click(screen.getByTestId("sl-add")); }
    expect(order()).toEqual([a, b]);
  });
  it("reorders with the arrows (ends disabled), removes a song, and edits song name and note", async () => {
    const id = store.createSetlist("Gig");
    const [a, b] = names();
    store.addToSetlist(id, a); store.addToSetlist(id, b); store.addToSetlist(id, "Gone Preset");
    render(LibrarySheet);
    expect(items()[2].querySelector(".sn")!.textContent).toMatch(/not on the pedal/);
    const arrows = (i: number, dir: "up" | "down") => items()[i].querySelector(`button[aria-label^="Move"][aria-label$="${dir}"]`) as HTMLButtonElement;
    expect(arrows(0, "up").disabled).toBe(true);
    expect(arrows(2, "down").disabled).toBe(true);
    await fireEvent.click(arrows(1, "up"));
    expect(order().slice(0, 2)).toEqual([b, a]);
    await fireEvent.click(arrows(0, "down"));
    expect(order().slice(0, 2)).toEqual([a, b]);
    await fireEvent.change(within(items()[0]).getByTestId("sl-song"), { target: { value: "  Opener " } });
    await fireEvent.change(within(items()[0]).getByTestId("sl-note"), { target: { value: "count in" } });
    expect(store.setlists.lists[0].items[0]).toMatchObject({ song: "Opener", note: "count in" });
    await fireEvent.click(within(items()[2]).getByTestId("sl-remove"));
    expect(order()).toEqual([a, b]);
  });
  it("the big note editor edits the note, shows the size, and closes with Done or Escape (one layer at a time)", async () => {
    const id = store.createSetlist("Gig");
    store.addToSetlist(id, names()[0]);
    render(LibrarySheet);
    await fireEvent.click(screen.getByTestId("sl-note-expand"));
    const box = screen.getByTestId("note-editor-text") as HTMLTextAreaElement;
    await fireEvent.input(box, { target: { value: "verse 1" } });
    expect(store.setlists.lists[0].items[0].note).toBe("verse 1");
    expect(screen.getByTestId("note-editor").textContent).toContain("7 of 20000");
    await fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByTestId("note-editor")).toBeNull();
    expect(screen.getByTestId("library-sheet")).toBeTruthy();
    await fireEvent.click(screen.getByTestId("sl-note-expand"));
    await fireEvent.click(screen.getByTestId("note-editor-done"));
    expect(screen.queryByTestId("note-editor")).toBeNull();
    await fireEvent.keyDown(window, { key: "x" });
    expect(screen.getByTestId("library-sheet")).toBeTruthy();
    await fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByTestId("library-sheet")).toBeNull();
  });
  it("attaches and removes a PDF, ignoring an empty pick", async () => {
    const id = store.createSetlist("Gig");
    store.addToSetlist(id, names()[0]);
    render(LibrarySheet);
    const attach = vi.spyOn(store, "attachSetlistPdf").mockResolvedValue(true);
    const input = screen.getByTestId("sl-pdf-input") as HTMLInputElement;
    await fireEvent.change(input, { target: { files: [] } });
    expect(attach).not.toHaveBeenCalled();
    const pdf = f("%PDF", "chart.pdf");
    await fireEvent.change(input, { target: { files: [pdf] } });
    expect(attach).toHaveBeenCalledWith(id, 0, pdf);
    store.setlists.lists[0].items[0].pdf = { id: "k", name: "chart.pdf", size: 4 };
    const remove = vi.spyOn(store, "removeSetlistPdf").mockImplementation(() => {});
    await fireEvent.click(await screen.findByTestId("sl-pdf-remove"));
    expect(screen.getByTestId("sl-pdf-name").textContent).toBe("PDF: chart.pdf");
    expect(remove).toHaveBeenCalledWith(id, 0);
  });
  it("switches between lists, marks the one in Live, renames and deletes", async () => {
    const a = store.createSetlist("First");
    const b = store.createSetlist("Second");
    render(LibrarySheet);
    const sel = screen.getByTestId("sl-select") as HTMLSelectElement;
    expect([...sel.options].map((o) => o.textContent)).toEqual(["First (in Live)", "Second"]);
    await fireEvent.change(sel, { target: { value: b } });
    expect((screen.getByTestId("sl-name") as HTMLInputElement).value).toBe("Second");
    await fireEvent.click(screen.getByTestId("sl-active"));
    expect(store.setlists.active).toBe(b);
    await fireEvent.click(screen.getByTestId("sl-active"));
    expect(store.setlists.active).toBeNull();
    await fireEvent.change(screen.getByTestId("sl-name"), { target: { value: "Renamed" } });
    expect(store.setlists.lists[1].name).toBe("Renamed");
    expect(screen.getByTestId("sl-export-all")).toBeTruthy();
    await fireEvent.click(screen.getByTestId("sl-delete"));
    expect(store.setlists.lists.map((l) => l.id)).toEqual([a]);
    expect(screen.queryByTestId("sl-export-all")).toBeNull();
  });
  it("imports a setlist file and selects it; reports a bad file and one that is too large", async () => {
    store.createSetlist("Mine");
    render(LibrarySheet);
    const text = serializeSetlists([{ id: "z", name: "Imported", items: [{ preset: names()[0], song: "", note: "" }] }]);
    await fireEvent.change(screen.getByTestId("sl-file"), { target: { files: [f(text)] } });
    await waitFor(() => expect(store.setlists.lists.map((l) => l.name)).toEqual(["Mine", "Imported"]));
    expect((screen.getByTestId("sl-name") as HTMLInputElement).value).toBe("Imported");
    await fireEvent.change(screen.getByTestId("sl-file"), { target: { files: [f("not json", "bad.json")] } });
    await waitFor(() => expect(librarySheet.error).not.toBe(""));
    const big = f("x", "big.json");
    Object.defineProperty(big, "size", { value: SETLIST_MAX_BYTES + 1 });
    await fireEvent.change(screen.getByTestId("sl-file"), { target: { files: [big] } });
    await waitFor(() => expect(librarySheet.error).toBe("big.json is too large."));
  });
  it("exports one list or all, and shows an export failure", async () => {
    store.createSetlist("A"); store.createSetlist("B");
    render(LibrarySheet);
    const save = vi.spyOn(api, "saveTextFile").mockResolvedValue("out.json");
    await fireEvent.click(screen.getByTestId("sl-export"));
    await waitFor(() => expect(store.notice).toBe("Saved 1 setlist: out.json"));
    await fireEvent.click(screen.getByTestId("sl-export-all"));
    await waitFor(() => expect(store.notice).toBe("Saved 2 setlists: out.json"));
    save.mockRejectedValue(new Error("disk gone"));
    await fireEvent.click(screen.getByTestId("sl-export"));
    await waitFor(() => expect(librarySheet.error).toBe("disk gone"));
  });
});

describe("snapshot tab", () => {
  beforeEach(() => librarySheet.show("library"));
  it("keeps the current sound, shows the count, and says so when it cannot be stored", async () => {
    render(LibrarySheet);
    expect(screen.getByTestId("ls-count").textContent).toBe(`0 of ${store.libraryLimit}`);
    await fireEvent.click(screen.getByTestId("ls-keep"));
    expect(store.notice).toMatch(/^Kept “/);
    expect(screen.getByTestId("ls-count").textContent).toBe(`1 of ${store.libraryLimit}`);
    vi.spyOn(store, "saveToLibrary").mockReturnValue(null);
    store.libraryError = "";
    await fireEvent.click(screen.getByTestId("ls-keep"));
    expect(librarySheet.error).toBe("Nothing to keep.");
    store.libraryError = "Library is full";
    await fireEvent.click(screen.getByTestId("ls-keep"));
    expect(librarySheet.error).toBe("Library is full");
  });
  it("switching tabs clears an error; a snapshot file reports a bad file and counts the good ones", async () => {
    render(LibrarySheet);
    store.saveToLibrary("S");
    const good = (await import("../lib/snapshot")).serializeSnapshot(store.library[0].snapshot);
    store.library = [];
    await fireEvent.change(screen.getByTestId("ls-file"), { target: { files: [f(good), f("nope", "bad.json")] } });
    await waitFor(() => expect(store.notice).toBe("Added 1 snapshot to the library."));
    expect(librarySheet.error).toMatch(/\S/);
    await fireEvent.click(screen.getByTestId("ls-tab-setlists"));
    expect(librarySheet.error).toBe("");
  });
});
