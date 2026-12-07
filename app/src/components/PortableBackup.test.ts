// The portable backup, end to end with the simulator: export a small setup, start a second (empty) profile, and restore
// it through the preview.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/svelte";
import fx from "../../public/tree.json";
import * as api from "../lib/api";
import { store } from "../lib/store.svelte";
import { portable } from "../lib/portable.svelte";
import PortableBackup from "./PortableBackup.svelte";
import App from "../App.svelte";

const file = (body: string, name = "setup.stompbundle.json") => new File([body], name);
let saved = "";
beforeEach(async () => {
  localStorage.clear();
  saved = "";
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(fx))));
  vi.spyOn(api, "saveTextFile").mockImplementation(async (_n, text) => { saved = text; return "setup.json"; });
  await store.connect("sim");
});
afterEach(async () => {
  cleanup();
  portable.close();
  await store.disconnect(); vi.restoreAllMocks(); vi.unstubAllGlobals(); localStorage.clear();
});

async function makeSetup() {
  store.saveToLibrary("My sound");
  const id = store.createSetlist("Friday");
  store.addToSetlist(id, "Brit Lead - HP42");
  store.addToSetlist(id, "Not On This Pedal");
  store.setSetlistNote(id, 0, "capo 2, solo in bar 9");
  await store.setBridgeRules([{ channel: 1, cc: 7, target: "root\\app\\reverb\\mix", min: 0, max: 100 }, { channel: 1, cc: 8, target: "root\\app\\nope\\x", min: 0, max: 100 }]);
}

describe("portable backup", () => {
  it("exports, previews in a second profile, and restores without writing to the pedal", async () => {
    await makeSetup();
    render(PortableBackup);
    await fireEvent.click(screen.getByTestId("pb-export"));
    await waitFor(() => expect(saved).not.toBe(""));
    const bundle = JSON.parse(saved);
    expect(bundle.format).toBe("stompstation-bundle");
    expect(bundle.manifest.sections.find((s: { id: string }) => s.id === "presets").included).toBe(false);
    expect(bundle.manifest.notIncluded.length).toBeGreaterThan(3);
    expect(saved).not.toMatch(/"(key|pwd|wifi)"/);

    // A second editor profile: nothing stored yet.
    await store.disconnect();
    localStorage.clear();
    store.library = [];
    store.setlists = { lists: [], active: null };
    await store.setBridgeRules([]);
    await store.connect("sim");
    const writes = vi.spyOn(store, "applySnapshot");

    const input = screen.getByTestId("pb-file") as HTMLInputElement;
    await fireEvent.change(input, { target: { files: [file(saved)] } });
    const dialog = await screen.findByTestId("pb-dialog");
    expect(dialog.textContent).toMatch(/nothing has been stored yet and nothing is written to the pedal/);
    expect(screen.getByTestId("pb-add-library").textContent).toBe("1 to add");
    expect(screen.getByTestId("pb-add-setlists").textContent).toBe("1 to add");
    expect(screen.getByTestId("pb-add-bridge").textContent).toBe("2 to add");
    expect(screen.getByTestId("pb-sec-setlists").textContent).toMatch(/Not On This Pedal/);
    expect(screen.getByTestId("pb-sec-bridge").textContent).toMatch(/does not have/);
    // The preview stored nothing.
    expect(store.library).toHaveLength(0);
    expect(store.setlists.lists).toHaveLength(0);
    expect(store.bridgeRules).toHaveLength(0);

    await fireEvent.click(screen.getByTestId("pb-confirm"));
    expect(screen.queryByTestId("pb-dialog")).toBeNull();
    expect(store.library.map((e) => e.snapshot.name)).toEqual(["My sound"]);
    expect(store.setlists.lists[0].items.map((i) => [i.preset, i.note])).toEqual([["Brit Lead - HP42", "capo 2, solo in bar 9"], ["Not On This Pedal", ""]]);
    expect(store.bridgeRules.map((r) => r.cc)).toEqual([7, 8]);
    expect(store.notice).toMatch(/Nothing was written to the pedal/);
    expect(writes).not.toHaveBeenCalled();
    // It was kept, not just held in memory.
    expect(JSON.parse(localStorage.getItem("stomp.library")!)).toHaveLength(1);

    // Restoring the same file again adds nothing.
    await fireEvent.change(input, { target: { files: [file(saved)] } });
    await screen.findByTestId("pb-dialog");
    expect(screen.getByTestId("pb-confirm").hasAttribute("disabled")).toBe(true);
    await fireEvent.click(screen.getByTestId("pb-cancel"));
    expect(store.library).toHaveLength(1);
  });

  it("lets a section be left out of the restore", async () => {
    await makeSetup();
    render(PortableBackup);
    await fireEvent.click(screen.getByTestId("pb-export"));
    await waitFor(() => expect(saved).not.toBe(""));
    store.library = [];
    store.setlists = { lists: [], active: null };
    await fireEvent.change(screen.getByTestId("pb-file"), { target: { files: [file(saved)] } });
    const box = (await screen.findByTestId("pb-sec-setlists")).querySelector("input") as HTMLInputElement;
    await fireEvent.click(box);
    await fireEvent.click(screen.getByTestId("pb-confirm"));
    expect(store.setlists.lists).toHaveLength(0);
    expect(store.library).toHaveLength(1);
  });

  it("refuses a file that is not a bundle, with the file name", async () => {
    render(PortableBackup);
    await fireEvent.change(screen.getByTestId("pb-file"), { target: { files: [file("{\"format\":\"stompstation-preset\"}", "p.json")] } });
    await waitFor(() => expect(screen.getByTestId("pb-error").textContent).toMatch(/p\.json: That is not a backup bundle/));
    expect(screen.queryByTestId("pb-dialog")).toBeNull();
  });

  it("reads the pedal for presets only when asked", async () => {
    render(PortableBackup);
    await fireEvent.click(screen.getByTestId("pb-presets"));
    await fireEvent.click(screen.getByTestId("pb-export"));
    await waitFor(() => expect(saved).not.toBe(""));
    const b = JSON.parse(saved);
    expect(b.presets.presets.length).toBeGreaterThan(5);
    expect(b.manifest.sections[0].included).toBe(true);
  }, 30000);

  it("is only offered in Settings with Development features on", async () => {
    render(App);
    await fireEvent.click(await screen.findByTestId("open-settings"));
    await screen.findByTestId("settings");
    await fireEvent.click(screen.getByRole("button", { name: "Device" }));
    await screen.findByTestId("backup");
    expect(screen.queryByTestId("pb-export")).toBeNull();
    store.setDevMode(true);
    expect(await screen.findByTestId("pb-export")).toBeTruthy();
    store.setDevMode(false);
  });
});
