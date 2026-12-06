// The Library sheet, the Header's undo / redo / A-B buttons, keyboard shortcuts, setlists in Live mode, and tags and the
// "already on the pedal" check in the Models and IRs manager. Uses the in-memory demo device.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/svelte";
import fx from "../public/tree.json";
import App from "./App.svelte";
import * as api from "./lib/api";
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
  const item = (o: Partial<t3k.LibraryItem> = {}): t3k.LibraryItem => ({ id: "irs/cab.wav", file: "cab.wav", kind: "irs", bytes: 1000, meta: null, ...o } as t3k.LibraryItem);
  beforeEach(() => {
    vi.spyOn(t3k, "status").mockResolvedValue({ configured: false, signedIn: false, libraryDir: "/lib" } as never);
    vi.spyOn(t3k, "library").mockResolvedValue([item(), item({ id: "irs/ribbon.wav", file: "ribbon.wav" })]);
  });

  it("keeps tags and a note on a file and filters by them", async () => {
    render(App);
    await models.show("library");
    await waitFor(() => expect(screen.getAllByTestId("mm-file")).toHaveLength(2));
    const row = screen.getAllByTestId("mm-file")[0];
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
