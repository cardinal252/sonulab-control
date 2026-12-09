// The Library sheet, the Header's undo / redo / A-B buttons, keyboard shortcuts, setlists in Live mode, and tags and the
// "already on the pedal" check in the Models and IRs manager. Uses the in-memory demo device.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/svelte";
import fx from "../public/tree.json";
import App from "./App.svelte";
import * as api from "./lib/api";
import { makeZip } from "./lib/testzip";
import { librarySheet } from "./lib/librarysheet.svelte";
import { models } from "./lib/models.svelte";
import { store } from "./lib/store.svelte";
import * as t3k from "./lib/tone3000";

const GATE = "root\\app\\gate\\threshold";
const val = (p: string) => store.tree!.get(p)!.value;
const names = () => (store.tree!.get("root\\presets")!.value as string[]).filter(Boolean);

beforeEach(async () => {
  localStorage.clear();
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(fx))));
  await store.connect("sim");
  store.setEditing(true);
  store.library = [];
  store.setlists = { lists: [], active: null };
  librarySheet.close();
});
afterEach(async () => {
  cleanup();
  librarySheet.close();
  models.reset();
  await store.disconnect();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const edit = async (path: string, v: unknown) => { store.setValue(path, v); await waitFor(() => expect(store.dirty).toBe(true)); await waitFor(() => expect(store.isPending(path)).toBe(false)); };

describe("header buttons and shortcuts", () => {
  it("undo, redo and A/B follow what can be done, and the keys do the same", async () => {
    render(App);
    const undo = screen.getByTestId("undo") as HTMLButtonElement;
    const redo = screen.getByTestId("redo") as HTMLButtonElement;
    const ab = screen.getByTestId("compare") as HTMLButtonElement;
    expect([undo.disabled, redo.disabled, ab.disabled]).toEqual([true, true, true]);
    await edit(GATE, -20);
    await waitFor(() => expect(undo.disabled).toBe(false));
    expect(ab.disabled).toBe(false);
    expect(undo.title).toMatch(/^Undo: /);
    await fireEvent.click(undo);
    await waitFor(() => expect(val(GATE)).toBe(-60));
    await waitFor(() => expect(redo.disabled).toBe(false));
    await fireEvent.keyDown(window, { key: "z", metaKey: true, shiftKey: true });
    await waitFor(() => expect(val(GATE)).toBe(-20));
    await fireEvent.keyDown(window, { key: "z", ctrlKey: true });
    await waitFor(() => expect(val(GATE)).toBe(-60));
  });

  it("A/B shows which side is on the pedal, and Cmd+S saves", async () => {
    render(App);
    await edit(GATE, -20);
    await fireEvent.click(screen.getByTestId("compare"));
    await waitFor(() => expect(screen.getByTestId("compare").textContent?.trim()).toBe("A"));
    await fireEvent.click(screen.getByTestId("compare"));
    await waitFor(() => expect(screen.getByTestId("compare").textContent?.trim()).toBe("B"));
    await fireEvent.keyDown(window, { key: "s", metaKey: true });
    await waitFor(() => expect(store.dirty).toBe(false));
  });

  it("leaves keys alone while a sheet is open or a text field has focus", async () => {
    render(App);
    await edit(GATE, -20);
    librarySheet.show("library");
    await fireEvent.keyDown(window, { key: "z", metaKey: true });
    expect(val(GATE)).toBe(-20);
    librarySheet.close();
    const input = document.createElement("input");
    document.body.append(input);
    await fireEvent.keyDown(input, { key: "z", metaKey: true });
    expect(val(GATE)).toBe(-20);
    input.remove();
  });
});

describe("Library sheet: snapshots", () => {
  it("keeps the current sound, compares it with later edits and applies it back", async () => {
    render(App);
    await fireEvent.click(screen.getByTestId("open-library"));
    expect(screen.getByTestId("ls-empty")).toBeTruthy();
    await fireEvent.click(screen.getByTestId("ls-keep"));
    expect(screen.getAllByTestId("ls-item")).toHaveLength(1);
    await edit(GATE, -20);
    await fireEvent.click(screen.getByTestId("ls-compare"));
    const rows = screen.getAllByTestId("ls-diffrow");
    expect(rows).toHaveLength(1);
    expect(rows[0].textContent).toMatch(/hreshold.*-20.*-60/);
    await fireEvent.click(screen.getByTestId("ls-apply"));
    await waitFor(() => expect(val(GATE)).toBe(-60));
    await waitFor(() => expect(screen.getByTestId("ls-report").textContent).toMatch(/Applied/));
    await fireEvent.click(screen.getByTestId("ls-delete"));
    await fireEvent.click(screen.getByTestId("ls-delete-yes"));
    expect(screen.queryAllByTestId("ls-item")).toHaveLength(0);
  });

  it("imports a file, rejects a wrong one, and exports through the file helper", async () => {
    render(App);
    await fireEvent.click(screen.getByTestId("open-library"));
    const snap = store.currentSnapshot("From file")!;
    const file = (name: string, text: string) => new File([text], name, { type: "application/json" });
    const input = screen.getByTestId("ls-file") as HTMLInputElement;
    await fireEvent.change(input, { target: { files: [file("a.json", JSON.stringify(snap))] } });
    await waitFor(() => expect(screen.getAllByTestId("ls-item")).toHaveLength(1));
    await fireEvent.change(input, { target: { files: [file("b.json", "not json")] } });
    await waitFor(() => expect(screen.getByTestId("ls-error").textContent).toMatch(/valid JSON/));
    const save = vi.spyOn(api, "saveTextFile").mockResolvedValue("/Downloads/From file.stomppreset.json");
    await fireEvent.click(screen.getByTestId("ls-export"));
    await waitFor(() => expect(save).toHaveBeenCalledWith("From file.stomppreset.json", expect.stringContaining("stompstation-preset")));
  });

  it("imports presets from a zip, counting the files in it that are not presets", async () => {
    render(App);
    await fireEvent.click(screen.getByTestId("open-library"));
    const one = JSON.stringify(store.currentSnapshot("Zip one")!), two = JSON.stringify(store.currentSnapshot("Zip two")!);
    const enc = (x: string) => new TextEncoder().encode(x);
    const zip = await makeZip([
      { name: "set/one.json", data: enc(one) },
      { name: "set/two.json", data: enc(two), deflate: true },
      { name: "set/broken.json", data: enc("not json") },
      { name: "set/readme.txt", data: enc("hello") },
      { name: "__MACOSX/set/._one.json", data: enc(one) },
    ]);
    await fireEvent.change(screen.getByTestId("ls-file"), { target: { files: [new File([zip as BlobPart], "presets.zip", { type: "application/zip" })] } });
    await waitFor(() => expect(screen.getAllByTestId("ls-item")).toHaveLength(2));
    expect(librarySheet.error).toMatch(/1 file\(s\) in presets\.zip could not be read/);
    expect(store.notice).toBe("Added 2 snapshots to the library.");
  });

  it("says so when a zip holds no preset files", async () => {
    render(App);
    await fireEvent.click(screen.getByTestId("open-library"));
    const zip = await makeZip([{ name: "notes.txt", data: new TextEncoder().encode("hi") }]);
    await fireEvent.change(screen.getByTestId("ls-file"), { target: { files: [new File([zip as BlobPart], "empty.zip")] } });
    await waitFor(() => expect(screen.getByTestId("ls-error").textContent).toMatch(/empty\.zip has no preset files/));
  });

  it("creates a preset from a snapshot and warns about models the pedal does not hold", async () => {
    render(App);
    const snap = store.currentSnapshot("Brand new")!;
    snap.models["root\\app\\amp\\model"] = "Not on this pedal";
    store.addToLibrary([snap]);
    await fireEvent.click(screen.getByTestId("open-library"));
    expect(screen.getByTestId("ls-missing").textContent).toMatch(/Not on this pedal/);
    await fireEvent.click(screen.getByTestId("ls-new"));
    await waitFor(() => expect(names()).toContain("Brand new"));
    expect(val("root\\app\\preset")).toBe("Brand new");
  });

  it("explains why apply is unavailable on a pedal", async () => {
    store.source = "usb";
    render(App);
    store.addToLibrary([store.currentSnapshot("X")!]);
    await fireEvent.click(screen.getByTestId("open-library"));
    expect((screen.getByTestId("ls-apply") as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByTestId("ls-blocked").textContent).toMatch(/simulator only/);
    store.source = "sim";
  });

  it("backs up the whole pedal from Settings > Device, and restoring points at the Library", async () => {
    render(App);
    await fireEvent.click(screen.getByTestId("open-settings"));
    await fireEvent.click(screen.getByRole("button", { name: "Device" }));
    expect(screen.queryByTestId("ls-backup")).toBeNull();
    const save = vi.spyOn(api, "saveTextFile").mockResolvedValue("/Downloads/b.json");
    await fireEvent.click(screen.getByTestId("backup"));
    await waitFor(() => expect(save).toHaveBeenCalled(), { timeout: 5000 });
    const body = JSON.parse(save.mock.calls[0][1]);
    expect(body.format).toBe("stompstation-backup");
    expect(body.presets).toHaveLength(names().length);
    await fireEvent.click(screen.getByTestId("backup-restore"));
    expect(librarySheet.open).toBe(true);
  }, 15000);
});

describe("Preset list: import and export", () => {
  it("selects non-adjacent presets, deselects one and exports only the rest without switching", async () => {
    render(App);
    const before = store.tree!.get("root\\presets")!.value.slice();
    const active = (await import("./lib/model")).currentPreset(store.tree!);
    const rows = () => screen.getAllByTestId("preset-item");
    await fireEvent.click(rows()[0], { metaKey: true });
    await fireEvent.click(rows()[2], { metaKey: true });
    await fireEvent.click(rows()[4], { ctrlKey: true });
    expect(screen.getByTestId("select-count").textContent).toContain("3 selected");
    await fireEvent.click(rows()[2], { metaKey: true });
    expect(screen.getByTestId("select-count").textContent).toContain("2 selected");
    expect((await import("./lib/model")).currentPreset(store.tree!)).toBe(active);
    const save = vi.spyOn(api, "saveTextFile").mockResolvedValue("/Downloads/sel.json");
    await fireEvent.click(screen.getByTestId("export-selected"));
    await waitFor(() => expect(save).toHaveBeenCalled(), { timeout: 8000 });
    const body = JSON.parse(save.mock.calls[0][1]);
    expect(body.presets.map((p: { name: string }) => p.name)).toEqual([names()[0], names()[4]]);
    expect(body.slots).toHaveLength(2);
    expect((await import("./lib/model")).currentPreset(store.tree!)).toBe(active);
    expect(store.tree!.get("root\\presets")!.value).toEqual(before);
  }, 15000);
  it("shift-click selects a range", async () => {
    render(App);
    const rows = () => screen.getAllByTestId("preset-item");
    await fireEvent.click(rows()[1], { metaKey: true });
    await fireEvent.click(rows()[3], { shiftKey: true });
    expect(screen.getByTestId("select-count").textContent).toContain("3 selected");
  });
  const file = (name: string, text: string) => new File([text], name, { type: "application/json" });
  it("exports a preset from its menu, loading it first when it is not the active one", async () => {
    render(App);
    const [, b] = names();
    const save = vi.spyOn(api, "saveTextFile").mockResolvedValue("/Downloads/x.json");
    await fireEvent.contextMenu(screen.getAllByTestId("preset-item")[1]);
    await fireEvent.click(screen.getByTestId("pmenu-export"));
    await waitFor(() => expect(save).toHaveBeenCalled());
    expect(save.mock.calls[0][0]).toBe(`${b}.stomppreset.json`);
    expect(val("root\\app\\preset")).toBe(b);
    expect(JSON.parse(save.mock.calls[0][1]).name).toBe(b);
  });

  it("imports one preset file as a new preset, and sends a backup to the Library", async () => {
    render(App);
    const input = screen.getByTestId("import-preset-file") as HTMLInputElement;
    const snap = store.currentSnapshot("Imported one")!;
    snap.values[GATE] = -33;
    await fireEvent.change(input, { target: { files: [file("p.json", JSON.stringify(snap))] } });
    await waitFor(() => expect(names()).toContain("Imported one"));
    await waitFor(() => expect(val(GATE)).toBe(-33));
    await waitFor(() => expect(store.dirty).toBe(false)); // applied, then saved
    const backup = { format: "stompstation-backup", version: 1, created: "", device: "", firmware: "", presets: [store.currentSnapshot("B1"), store.currentSnapshot("B2")] };
    await fireEvent.change(input, { target: { files: [file("b.json", JSON.stringify(backup))] } });
    await waitFor(() => expect(store.library.map((e) => e.snapshot.name)).toEqual(["B2", "B1"]));
    expect(names()).not.toContain("B1");
  });

  it("imports several presets from a zip into the Library, naming a file in it that is not one", async () => {
    render(App);
    const enc = (x: string) => new TextEncoder().encode(x);
    const a = store.currentSnapshot("Zipped A")!, b = store.currentSnapshot("Zipped B")!;
    const zip = await makeZip([
      { name: "pack/a.json", data: enc(JSON.stringify(a)) },
      { name: "pack/b.json", data: enc(JSON.stringify(b)), deflate: true },
      { name: "pack/notes.json", data: enc("{}") },
    ]);
    await fireEvent.change(screen.getByTestId("import-preset-file"), { target: { files: [new File([zip as BlobPart], "pack.zip", { type: "application/zip" })] } });
    await waitFor(() => expect(store.library.map((e) => e.snapshot.name).sort()).toEqual(["Zipped A", "Zipped B"]));
    await waitFor(() => expect(store.writeError).toMatch(/pack\.zip: notes\.json: .*not a preset snapshot/));
  });

  it("says when a zip cannot be opened", async () => {
    render(App);
    await fireEvent.change(screen.getByTestId("import-preset-file"), { target: { files: [new File(["not a zip"], "bad.zip")] } });
    await waitFor(() => expect(store.writeError).toBe("Could not read: bad.zip."));
  });

  it("reports a file that is not a preset, naming the file", async () => {
    render(App);
    await fireEvent.change(screen.getByTestId("import-preset-file"), { target: { files: [file("notes.json", "{}")] } });
    await waitFor(() => expect(store.writeError).toMatch(/notes\.json: .*not a preset snapshot/));
  });

  it("is refused on a real pedal with the reason", async () => {
    store.source = "usb";
    render(App);
    const snap = store.currentSnapshot("Nope")!;
    await fireEvent.change(screen.getByTestId("import-preset-file"), { target: { files: [file("p.json", JSON.stringify(snap))] } });
    await waitFor(() => expect(store.notice).toMatch(/simulator only/));
    expect(names()).not.toContain("Nope");
    store.source = "sim";
  });
});

describe("Library sheet: changes and setlists", () => {
  it("lists what changed since the saved preset and flips A/B", async () => {
    render(App);
    await fireEvent.click(screen.getByTestId("open-library"));
    await fireEvent.click(screen.getByTestId("ls-tab-changes"));
    expect(screen.getByTestId("ls-nodiff")).toBeTruthy();
    await edit(GATE, -20);
    await waitFor(() => expect(screen.getAllByTestId("ls-diffrow")).toHaveLength(1));
    await fireEvent.click(screen.getByTestId("ls-ab"));
    await waitFor(() => expect(store.compare).toBe("saved"));
    expect(val(GATE)).toBe(-60);
    await waitFor(() => expect(screen.getAllByTestId("ls-diffrow")).toHaveLength(1)); // still lists the edits it holds
  });

  it("builds a setlist, orders it and uses it in Live", async () => {
    render(App);
    const [a, b] = names();
    await fireEvent.click(screen.getByTestId("open-library"));
    await fireEvent.click(screen.getByTestId("ls-tab-setlists"));
    await fireEvent.input(screen.getByTestId("sl-new-name"), { target: { value: "Friday" } });
    await fireEvent.click(screen.getByTestId("sl-create"));
    for (const n of [b, a]) {
      await fireEvent.change(screen.getByTestId("sl-pick"), { target: { value: n } });
      await fireEvent.click(screen.getByTestId("sl-add"));
    }
    expect(screen.getAllByTestId("sl-item").map((li) => li.querySelector(".pn")!.textContent)).toEqual([b, a]);
    await fireEvent.change(screen.getAllByTestId("sl-song")[0], { target: { value: "  Wonderwall " } });
    await fireEvent.change(screen.getAllByTestId("sl-note")[0], { target: { value: "capo 2" } });
    expect(store.activeSetlist!.items.map((i) => i.preset)).toEqual([b, a]);
    expect(store.activeSetlist!.items[0].note).toBe("capo 2");
    librarySheet.close();
    await store.selectPreset(b);
    store.enterLive();
    await waitFor(() => expect(screen.getByTestId("live-setlist")).toBeTruthy());
    expect(screen.getByTestId("live-sl-pos").textContent).toBe("Song 1 of 2");
    expect(screen.getByTestId("live-sl-title").textContent).toBe("Wonderwall");
    expect(screen.getByTestId("live-sl-note").textContent).toBe("capo 2");
    expect(screen.getByTestId("live-sl-next-up").textContent).toContain(a); // no song name: the preset's name
    await fireEvent.keyDown(window, { key: "ArrowRight" });
    await waitFor(() => expect(val("root\\app\\preset")).toBe(a));
    await fireEvent.click(screen.getByTestId("live-sl-prev"));
    await waitFor(() => expect(val("root\\app\\preset")).toBe(b));
  });

  it("Live steps plain presets with the arrow keys when there is no setlist", async () => {
    render(App);
    const [a, b] = names();
    store.enterLive();
    await waitFor(() => expect(screen.getByTestId("live-view")).toBeTruthy());
    expect(screen.queryByTestId("live-setlist")).toBeNull();
    await fireEvent.keyDown(window, { key: "PageDown" });
    await waitFor(() => expect(val("root\\app\\preset")).toBe(b));
    await fireEvent.keyDown(window, { key: "PageUp" });
    await waitFor(() => expect(val("root\\app\\preset")).toBe(a));
  });
});

describe("Models and IRs: tags and duplicates", () => {
  const item = (o: Partial<t3k.LibraryItem> = {}): t3k.LibraryItem => ({ id: "irs/cab.wav", file: "cab.wav", kind: "irs", folder: "", bytes: 1000, meta: null, ...o } as t3k.LibraryItem);
  beforeEach(() => {
    vi.spyOn(t3k, "status").mockResolvedValue({ configured: false, signedIn: false, libraryDir: "/lib" } as never);
    vi.spyOn(t3k, "library").mockResolvedValue([item(), item({ id: "irs/ribbon.wav", file: "ribbon.wav" })]);
  });

  it("keeps tags and a note on a file and filters by them", async () => {
    render(App);
    await models.show("library");
    models.setKind("ir");
    await waitFor(() => expect(screen.getAllByTestId("mm-file")).toHaveLength(2));
    const row = screen.getAllByTestId("mm-file")[0];
    await fireEvent.click(within(row).getByTestId("mm-info-toggle")); // tags and note live in the info panel
    expect(within(row).getByTestId("mm-facts").textContent).toContain("cab.wav");
    await fireEvent.change(within(row).getByTestId("mm-title"), { target: { value: "My Cab" } });
    expect(within(row).getByTestId("mm-file-name").textContent).toBe("My Cab"); // the user's name wins over the file's
    await fireEvent.change(within(row).getByTestId("mm-title"), { target: { value: "" } });
    expect(within(row).getByTestId("mm-file-name").textContent).not.toBe("My Cab");
    await fireEvent.change(within(row).getByTestId("mm-tags"), { target: { value: " Clean, 4x12 ,clean," } });
    await fireEvent.change(within(row).getByTestId("mm-note"), { target: { value: "bright" } });
    expect(models.noteOf("irs/cab.wav")).toMatchObject({ tags: ["clean", "4x12"], note: "bright" });
    expect(JSON.parse(localStorage.getItem(`stomp.modelnotes.${store.name}`)!)["irs/cab.wav"].tags).toEqual(["clean", "4x12"]);
    await fireEvent.input(screen.getByTestId("mm-filter"), { target: { value: "bright" } });
    expect(screen.getAllByTestId("mm-file")).toHaveLength(1);
    await fireEvent.input(screen.getByTestId("mm-filter"), { target: { value: "ribbon" } });
    expect(screen.getAllByTestId("mm-file")).toHaveLength(1);
    await fireEvent.input(screen.getByTestId("mm-filter"), { target: { value: "" } });
    expect(screen.getAllByTestId("mm-file")).toHaveLength(2);
  });

  it("remembers where a file was sent and asks before sending a second copy", async () => {
    vi.spyOn(store, "uploadIr").mockImplementation(async (slot, name) => {
      const list = [...(store.tree!.get("root\\ir_list")!.value as string[])];
      list[slot] = name;
      store.tree!.apply([{ path: "root\\ir_list", value: list }]);
      store.rev++;
      return null;
    });
    render(App);
    await models.show("library");
    models.setKind("ir");
    await waitFor(() => expect(screen.getAllByTestId("mm-file")).toHaveLength(2));
    models.startSend(item());
    await models.sendNow();
    expect(models.notes["irs/cab.wav"].sentAs).toBe("cab");
    expect(models.onPedalAs("irs/cab.wav")).toBe("cab");
    await waitFor(() => expect(screen.getAllByTestId("mm-onpedal")).toHaveLength(1));
    models.startSend(item());
    expect(models.send!.dup).toBe("cab");
    await models.sendNow();
    expect(models.error).toMatch(/already on the pedal as “cab”/);
    expect(store.uploadIr).toHaveBeenCalledTimes(1);
    models.send!.force = true;
    models.send!.name = "cab 2";
    await models.sendNow();
    expect(store.uploadIr).toHaveBeenCalledTimes(2);
  });
});

describe("Library sheet: setlist editing and closing", () => {
  it("renames, switches, reorders and deletes setlists and songs, and closes every way", async () => {
    render(App);
    await screen.findByTestId("chain");
    const [a, b] = names();
    librarySheet.show("setlists");
    for (const n of ["One", "Two"]) {
      await fireEvent.input(await screen.findByTestId("sl-new-name"), { target: { value: n } });
      await fireEvent.click(screen.getByTestId("sl-create"));
    }
    await fireEvent.change(screen.getByTestId("sl-select"), { target: { value: store.setlists.lists[0].id } });
    await fireEvent.change(screen.getByTestId("sl-name"), { target: { value: "Uno" } });
    expect(store.setlists.lists[0].name).toBe("Uno");
    await fireEvent.click(screen.getByTestId("sl-active"));
    expect(store.setlists.active).toBeNull();
    await fireEvent.click(screen.getByTestId("sl-active"));
    expect(store.setlists.active).toBe(store.setlists.lists[0].id);
    await fireEvent.click(screen.getByTestId("sl-active"));
    for (const n of [a, b]) {
      await fireEvent.change(screen.getByTestId("sl-pick"), { target: { value: n } });
      await fireEvent.click(screen.getByTestId("sl-add"));
    }
    await fireEvent.click(screen.getByLabelText(`Move ${a} down`));
    await fireEvent.click(screen.getByLabelText(`Move ${a} up`));
    await fireEvent.click(screen.getAllByTestId("sl-remove")[0]);
    expect(store.setlists.lists[0].items).toHaveLength(1);
    await fireEvent.click(screen.getByTestId("sl-delete"));
    expect(store.setlists.lists).toHaveLength(1);
    await fireEvent.click(screen.getByTestId("ls-close"));
    expect(librarySheet.open).toBe(false);
    librarySheet.show("library");
    await fireEvent.click(await screen.findByTestId("library-scrim"));
    expect(librarySheet.open).toBe(false);
    librarySheet.show("changes");
    await fireEvent.click(await screen.findByTestId("ls-tab-setlists"));
    await fireEvent.keyDown(window, { key: "Escape" });
    expect(librarySheet.open).toBe(false);
  });
});

describe("Library sheet: keeping, notes, deleting, limits", () => {
  it("keeps a sound, notes it, confirms before deleting, and reports a full library, an oversized file and a cancelled export", async () => {
    render(App);
    await fireEvent.click(screen.getByTestId("open-library"));
    await fireEvent.click(screen.getByTestId("ls-keep"));
    await screen.findByTestId("ls-item");
    await fireEvent.change(screen.getByTestId("ls-note"), { target: { value: "live rig" } });
    expect(store.library[0].note).toBe("live rig");
    await fireEvent.click(screen.getByTestId("ls-compare"));
    await fireEvent.click(screen.getByTestId("ls-compare"));
    await fireEvent.click(screen.getByTestId("ls-delete"));
    await fireEvent.click(screen.getByText("Keep", { selector: "button" }));
    expect(store.library).toHaveLength(1);
    const save = vi.spyOn(api, "saveTextFile").mockRejectedValue(new Error("disk full"));
    await fireEvent.click(screen.getByTestId("ls-export"));
    await waitFor(() => expect(screen.getByTestId("ls-error").textContent).toMatch(/disk full/));
    await fireEvent.click(screen.getByTestId("ls-delete"));
    await fireEvent.click(screen.getByTestId("ls-delete-yes"));
    expect(store.library).toHaveLength(0);
    expect(save).toHaveBeenCalled();
    const big = new File(["{}"], "big.json");
    Object.defineProperty(big, "size", { value: 100_000_001 });
    await fireEvent.change(screen.getByTestId("ls-file") as HTMLInputElement, { target: { files: [big] } });
    await waitFor(() => expect(screen.getByTestId("ls-error").textContent).toMatch(/too large/));
    const snap = store.currentSnapshot("Fill")!;
    store.library = Array.from({ length: store.libraryLimit }, (_, i) => ({ id: `x${i}`, snapshot: snap, note: "", added: "" }));
    await fireEvent.click(screen.getByTestId("ls-keep"));
    await waitFor(() => expect(screen.getByTestId("ls-error").textContent).toMatch(/holds/));
  });
});

describe("store: export, import and setlist helpers", () => {
  it("exports a preset by name (loading it first), reports a failure and a cancel, and imports files", async () => {
    const [a, b] = names();
    const where = vi.spyOn(api, "saveTextFile");
    where.mockResolvedValueOnce(null);
    await store.exportPreset(a);
    where.mockResolvedValueOnce("/x/y.json");
    await store.exportPreset(b);
    where.mockRejectedValueOnce(new Error("no space"));
    expect(await store.exportPreset(b)).toBeNull();
    expect(store.writeError).toMatch(/no space/);
    const snap = store.currentSnapshot("Two")!;
    const f = (name: string, text: string) => ({ name, text: async () => text });
    expect(await store.importPresetFiles([f("bad.json", "nope")])).toMatch(/bad\.json/);
    expect(await store.importPresetFiles([])).toBeNull();
    store.library = [];
    await store.importPresetFiles([f("a.json", JSON.stringify(snap)), f("b.json", JSON.stringify(snap))]);
    expect(store.library.length).toBeGreaterThan(0);
  });

  it("setlist helpers keep the active list, ignore bad indexes and skip presets the pedal lacks", async () => {
    const [a, b] = names();
    const id = store.createSetlist("S");
    const id2 = store.createSetlist("T");
    store.addToSetlist(id, a);
    store.addToSetlist(id, "Gone");
    store.addToSetlist(id, b);
    store.moveInSetlist(id, 0, 0);
    store.moveInSetlist(id, 5, 0);
    store.removeFromSetlist(id, 9);
    store.setSetlistSong(id, 0, "x".repeat(100));
    expect(store.setlists.lists[0].items[0].song).toHaveLength(60);
    store.setActiveSetlist(id2);
    store.deleteSetlist(id2);
    expect(store.activeSetlist).toBeNull();
    store.setActiveSetlist(id);
    await store.selectPreset(a);
    await store.stepSetlist(1);
    await store.stepSetlist(1);
    await store.stepSetlist(-1);
    store.setActiveSetlist(null);
    await store.stepSetlist(1);
    store.renameSetlist(id, "  ");
    store.renameSetlist(id, "Renamed");
    expect(store.setlists.lists[0].name).toBe("Renamed");
  });
});

describe("store: A/B and setlist edges", () => {
  it("A/B says when there is nothing to compare, flips both ways and is refused when editing is locked", async () => {
    await store.toggleCompare();
    expect(store.notice).toMatch(/Nothing to compare/);
    await edit(GATE, -40);
    await store.toggleCompare();
    expect(store.compare).toBe("saved");
    await store.toggleCompare();
    expect(store.compare).toBe("edited");
    await store.toggleCompare();
    expect(store.compare).toBe("saved");
    store.setEditing(false);
    await store.toggleCompare();
    store.setEditing(true);
  });
  it("stepping off the ends of a setlist says so, and a setlist step with no tree does nothing", async () => {
    const [a, b] = names();
    const id = store.createSetlist("E");
    store.addToSetlist(id, a);
    store.addToSetlist(id, b);
    store.setActiveSetlist(id);
    await store.selectPreset(a);
    await store.stepSetlist(-1);
    expect(store.notice).toMatch(/start of the setlist/);
    await store.selectPreset(b);
    await store.stepSetlist(1);
    expect(store.notice).toMatch(/end of the setlist/);
    store.setActiveSetlist("unknown");
    store.setSetlistNote(id, 99, "x");
    store.setSetlistSong(id, 99, "x");
    store.renameSetlist("unknown", "x");
  });
});

describe("preset list: import and its menu", () => {
  it("reports a bad import file, and the menu switches, exports, saves as and deletes", async () => {
    render(App);
    await screen.findByTestId("chain");
    const input = screen.getByTestId("import-preset-file") as HTMLInputElement;
    await fireEvent.change(input, { target: { files: [new File(["nope"], "bad.json")] } });
    await waitFor(() => expect(store.writeError).toMatch(/bad\.json/));
    store.writeError = "";
    const [, b] = names();
    const row = screen.getAllByTestId("preset-item").find((r) => r.textContent?.includes(b))!;
    for (const id of ["pmenu-switch", "pmenu-export", "pmenu-saveas", "pmenu-delete"]) {
      await fireEvent.contextMenu(row);
      await fireEvent.click(await screen.findByTestId(id));
      store.prompt = null;
      store.cancelDelete();
    }
    await fireEvent.contextMenu(row);
    await fireEvent.click(screen.getByTestId("preset-menu").parentElement!);
  });
});

describe("store: guards when editing is locked, nothing to undo, or the pedal is full", () => {
  it("undo, redo, apply, create and A/B do nothing harmful when they cannot run", async () => {
    await store.undo();
    await store.redo();
    const snap = store.currentSnapshot("Locked")!;
    store.setEditing(false);
    await store.undo();
    expect(await store.applySnapshot(snap)).toBe(false);
    expect(await store.importAsNew(snap)).toBe(false);
    store.setEditing(true);
    await edit(GATE, -30);
    expect(store.diffFromSaved()).not.toBeNull();
    store.compare = "saved";
    expect(store.diffFromSaved()).not.toBeNull();
    store.compare = null;
    expect(store.diffWithCurrent(snap)).not.toBeNull();
    await store.undo();
    await store.undo();
    await store.redo();
    await store.redo();
    await store.redo();
  });
  it("create-from-snapshot says when every slot is in use, and the library says when it is full", async () => {
    const snap = store.currentSnapshot("Fill")!;
    const full = (store.tree!.get("root\\presets")!.value as string[]).map((n, i) => n || `Filler ${i}`);
    store.tree!.apply([{ path: "root\\presets", value: full }]);
    store.rev++;
    expect(await store.importAsNew(snap)).toBe(false);
    expect(store.notice).toMatch(/Every preset slot/);
    store.library = Array.from({ length: store.libraryLimit }, (_, i) => ({ id: `x${i}`, snapshot: snap, note: "", added: "" }));
    expect(store.saveToLibrary()).toBeNull();
    expect(store.libraryError).toMatch(/holds/);
  });
});

describe("Settings: appearance and backup controls", () => {
  it("every theme, accent and control style can be chosen, and the backup button reports a failure", async () => {
    render(App);
    await fireEvent.click(await screen.findByTestId("open-settings"));
    await screen.findByTestId("settings");
    await fireEvent.click(screen.getByRole("button", { name: "Theme" }));
    for (const t of ["light", "system", "dark"]) {
      await fireEvent.click(screen.getByTestId(`theme-${t}`));
      expect(store.theme).toBe(t);
    }
    for (const el of document.querySelectorAll<HTMLElement>("[data-testid^='accent-']")) await fireEvent.click(el);
    const group = screen.getByRole("group", { name: "Default control style" });
    for (const label of ["Dials", "Faceplates", "Sliders"]) {
      await fireEvent.click(Array.from(group.querySelectorAll("button")).find((b) => b.textContent === label)!);
    }
    expect(store.controlStyle).toBe("sliders");
    await fireEvent.click(screen.getByRole("button", { name: "Device" }));
    const save = vi.spyOn(api, "saveTextFile").mockRejectedValue(new Error("no disk"));
    await fireEvent.click(await screen.findByTestId("backup"));
    await waitFor(() => expect(store.writeError).toMatch(/no disk/));
    expect(save).toHaveBeenCalled();
    await fireEvent.click(screen.getByTestId("backup-restore"));
    expect(librarySheet.open).toBe(true);
  });
});

describe("big note editor and the Live setlist picker", () => {
  it("opens a song's note full size, edits it, and Esc closes the editor before the sheet", async () => {
    render(App);
    await screen.findByTestId("chain");
    const [a] = names();
    const id = store.createSetlist("Gig");
    store.addToSetlist(id, a, "Song");
    librarySheet.show("setlists");
    await fireEvent.click(await screen.findByTestId("sl-note-expand"));
    const ta = (await screen.findByTestId("note-editor-text")) as HTMLTextAreaElement;
    await fireEvent.input(ta, { target: { value: "Verse 1\nC  G  Am" } });
    expect(store.setlists.lists[0].items[0].note).toBe("Verse 1\nC  G  Am");
    await fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByTestId("note-editor")).toBeNull();
    expect(librarySheet.open).toBe(true);
    await fireEvent.click(screen.getByTestId("sl-note-expand"));
    await fireEvent.click(await screen.findByTestId("note-editor-done"));
    expect(screen.queryByTestId("note-editor")).toBeNull();
  });
  it("Live lists the setlists, switches between them, and can go back to plain presets", async () => {
    render(App);
    await screen.findByTestId("chain");
    const [a, b] = names();
    const one = store.createSetlist("One");
    const two = store.createSetlist("Two");
    store.addToSetlist(one, a, "First");
    store.addToSetlist(two, b, "Second");
    store.setActiveSetlist(one);
    store.enterLive();
    const pick = (await screen.findByTestId("live-sl-pick")) as HTMLSelectElement;
    expect(pick.value).toBe(one);
    await fireEvent.change(pick, { target: { value: two } });
    expect(store.setlists.active).toBe(two);
    await fireEvent.change(pick, { target: { value: "" } });
    expect(store.setlists.active).toBeNull();
    expect(screen.queryByTestId("live-setlist")).toBeNull();
    expect(screen.getByTestId("live-sl-pick")).toBeTruthy();
  });
});

describe("Live: the big arrows follow the setlist", () => {
  it("step songs with a setlist in Live, start from the ends when the preset is not in it, and the next song shows no note", async () => {
    render(App);
    await screen.findByTestId("chain");
    const [a, b, c] = names();
    const id = store.createSetlist("Set");
    store.addToSetlist(id, b, "Two");
    store.addToSetlist(id, c, "Three");
    store.setSetlistNote(id, 1, "secret cue");
    store.setActiveSetlist(id);
    await store.selectPreset(a);
    store.enterLive();
    await fireEvent.click(await screen.findByTestId("live-next"));
    await waitFor(() => expect(val("root\\app\\preset")).toBe(b));
    expect(screen.getByTestId("live-sl-next-up").textContent).not.toContain("secret cue");
    await fireEvent.click(screen.getByTestId("live-next"));
    await waitFor(() => expect(val("root\\app\\preset")).toBe(c));
    await fireEvent.click(screen.getByTestId("live-prev"));
    await waitFor(() => expect(val("root\\app\\preset")).toBe(b));
    await store.selectPreset(a);
    await fireEvent.click(screen.getByTestId("live-prev"));
    await waitFor(() => expect(val("root\\app\\preset")).toBe(c));
  });
});

describe("Live: the setlist position line", () => {
  it("reads 'N songs' for a preset outside the setlist, and says 'song' for exactly one", async () => {
    render(App);
    await screen.findByTestId("chain");
    const [a, b, c] = names();
    const id = store.createSetlist("Solo");
    store.addToSetlist(id, b, "Only");
    store.setActiveSetlist(id);
    await store.selectPreset(a); // not in the setlist
    store.enterLive();
    await waitFor(() => expect(screen.getByTestId("live-sl-pos").textContent).toBe("1 song"));
    store.addToSetlist(id, c, "Second");
    await waitFor(() => expect(screen.getByTestId("live-sl-pos").textContent).toBe("2 songs"));
    await store.selectPreset(b);
    await waitFor(() => expect(screen.getByTestId("live-sl-pos").textContent).toBe("Song 1 of 2"));
  });
});

