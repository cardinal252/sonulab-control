// The restore preview for odd files: damaged sections, empty sections, unknown device, keyboard dismissal, picker without a file.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/svelte";
import fx from "../../public/tree.json";
import { store } from "../lib/store.svelte";
import { portable } from "../lib/portable.svelte";
import { serializeBundle } from "../lib/bundle";
import { newSetlist } from "../lib/library";
import PortableBackup from "./PortableBackup.svelte";

const file = (body: string, name = "x.json") => new File([body], name);
const empty = () => JSON.parse(serializeBundle({ device: "", firmware: "", presets: null, library: [], setlists: [], bridgeRules: [], modelNotes: {}, templates: [] }));
const pick = async (obj: unknown) => { await fireEvent.change(screen.getByTestId("pb-file"), { target: { files: [file(JSON.stringify(obj))] } }); return screen.findByTestId("pb-dialog"); };

beforeEach(async () => {
  localStorage.clear();
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(fx))));
  await store.connect("sim");
});
afterEach(async () => { cleanup(); portable.close(); portable.error = ""; await store.disconnect(); vi.restoreAllMocks(); vi.unstubAllGlobals(); localStorage.clear(); });

describe("restore preview", () => {
  it("ignores a picker that returns no file", async () => {
    render(PortableBackup);
    await fireEvent.change(screen.getByTestId("pb-file"), { target: { files: [] } });
    expect(screen.queryByTestId("pb-dialog")).toBeNull();
    expect(portable.error).toBe("");
  });
  it("the Restore button opens the file picker", async () => {
    render(PortableBackup);
    const click = vi.spyOn(screen.getByTestId("pb-file") as HTMLInputElement, "click").mockImplementation(() => {});
    await fireEvent.click(screen.getByTestId("pb-restore"));
    expect(click).toHaveBeenCalled();
  });
  it("describes an empty file: nothing to restore, 'Not in this file' with the reason, header without details", async () => {
    render(PortableBackup);
    const b = empty();
    delete b.created;
    const d = await pick(b);
    expect(d.textContent).toMatch(/From a pedal\./);
    expect(screen.getByTestId("pb-sec-presets").textContent).toMatch(/Not in this file: not read for this file/);
    expect(screen.getByTestId("pb-sec-library").textContent).toMatch(/Not in this file: 0 snapshots with notes\./);
    expect(screen.getByTestId("pb-confirm").textContent).toBe("Nothing new to restore");
    expect((screen.getByTestId("pb-confirm") as HTMLButtonElement).disabled).toBe(true);
    for (const i of screen.getByTestId("pb-dialog").querySelectorAll<HTMLInputElement>(".secs input")) expect(i.disabled).toBe(true);
  });
  it("says 'None in this file' when the file has no manifest entry for the section", async () => {
    render(PortableBackup);
    await pick({ ...empty(), manifest: null });
    expect(screen.getByTestId("pb-sec-library").textContent).toMatch(/None in this file\./);
  });
  it("shows device, firmware and date; a skipped count; and lists what is not included", async () => {
    render(PortableBackup);
    const b = JSON.parse(serializeBundle({ device: "PRO", firmware: "2.2.4", created: new Date("2026-12-07T10:00:00Z"), presets: null, library: [], setlists: [{ ...newSetlist("G"), items: [{ preset: "Nowhere", song: "", note: "" }] }], bridgeRules: [], modelNotes: {}, templates: [] }));
    const d = await pick(b);
    expect(d.textContent).toMatch(/From PRO, firmware 2\.2\.4, saved 2026-12-07\./);
    expect(screen.getByTestId("pb-sec-setlists").textContent).toMatch(/1 in the file: 1 to add/);
    expect(screen.getByTestId("pb-sec-setlists").querySelector(".warn")!.textContent).toMatch(/not on this pedal/);
    // Same file again after restoring: skipped count appears.
    await fireEvent.click(screen.getByTestId("pb-confirm"));
    await pick(b);
    expect(screen.getByTestId("pb-sec-setlists").textContent).toMatch(/0 to add, 1 already here or not fitting/);
    // Unchecking hides the count and the warnings.
    const box = screen.getByTestId("pb-sec-setlists").querySelector("input") as HTMLInputElement;
    await fireEvent.click(box);
    expect(screen.queryByTestId("pb-add-setlists")).toBeNull();
    expect(screen.getByTestId("pb-dialog").querySelectorAll(".miss li").length).toBeGreaterThan(3);
  });
  it("marks a damaged section as unreadable, disabled, with its reason", async () => {
    render(PortableBackup);
    const d = await pick({ ...empty(), library: "broken", bridgeRules: { format: "nope" } });
    const lib = screen.getByTestId("pb-sec-library");
    expect(lib.textContent).toMatch(/Could not be read\./);
    expect(lib.textContent).toMatch(/Could not be read: /);
    expect((lib.querySelector("input") as HTMLInputElement).disabled).toBe(true);
    expect(d.textContent).toMatch(/Could not be read/);
  });
  it("Escape closes the preview, other keys do not", async () => {
    render(PortableBackup);
    await pick(empty());
    await fireEvent.keyDown(screen.getByTestId("pb-scrim"), { key: "a" });
    expect(screen.queryByTestId("pb-dialog")).not.toBeNull();
    await fireEvent.keyDown(screen.getByTestId("pb-scrim"), { key: "Escape" });
    expect(screen.queryByTestId("pb-dialog")).toBeNull();
  });
  it("disables export and restore while busy", async () => {
    render(PortableBackup);
    portable.busy = true;
    await waitFor(() => expect((screen.getByTestId("pb-export") as HTMLButtonElement).disabled).toBe(true));
    expect((screen.getByTestId("pb-restore") as HTMLButtonElement).disabled).toBe(true);
    portable.busy = false;
  });
});
