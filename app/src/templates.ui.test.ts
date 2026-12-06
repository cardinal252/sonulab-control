// Effect templates in the UI: the block editor's Templates menu, the Add effect picker's Templates group and the
// Library's Effects tab. Uses the in-memory demo device.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/svelte";
import fx from "../public/tree.json";
import App from "./App.svelte";
import AddEffect from "./components/AddEffect.svelte";
import { librarySheet } from "./lib/librarysheet.svelte";
import { store } from "./lib/store.svelte";

const DELAY = "root\\app\\delay";
const MIX = `${DELAY}\\mix`;
const val = (p: string) => store.tree!.get(p)!.value;

beforeEach(async () => {
  localStorage.clear();
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(fx))));
  await store.connect("sim");
  store.setEditing(true);
  store.templates = [];
  store.setDevMode(true);
  librarySheet.close();
});
afterEach(async () => {
  cleanup();
  librarySheet.close();
  store.setDevMode(false);
  await store.disconnect();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("Templates menu in the block editor", () => {
  it("saves the effect, then recalls it after it was changed", async () => {
    render(App);
    store.select(DELAY);
    store.setValue(MIX, 42);
    await waitFor(() => expect(store.isPending(MIX)).toBe(false));
    await fireEvent.click(await screen.findByTestId("tpl-menu"));
    expect(screen.getByText("No templates for this effect yet.")).toBeTruthy();
    await fireEvent.click(screen.getByTestId("tpl-save-as"));
    await fireEvent.input(screen.getByTestId("tpl-name"), { target: { value: "Slapback" } });
    await fireEvent.click(screen.getByTestId("tpl-save"));
    expect(store.templates.map((t) => t.template.name)).toEqual(["Slapback"]);

    store.setValue(MIX, 7);
    await waitFor(() => expect(store.isPending(MIX)).toBe(false));
    await fireEvent.click(screen.getByTestId("tpl-menu"));
    await fireEvent.click(await screen.findByTestId("tpl-recall"));
    await waitFor(() => expect(val(MIX)).toBe(42));
  });

  it("explains why a recall is blocked while editing is locked", async () => {
    render(App);
    store.saveTemplate(DELAY, "A");
    store.select(DELAY);
    store.setEditing(false);
    await fireEvent.click(await screen.findByTestId("tpl-menu"));
    expect((screen.getByTestId("tpl-recall") as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByTestId("tpl-blocked").textContent).toMatch(/editing on/);
  });
});

describe("Add effect picker", () => {
  it("lists templates and places a new block with the settings", async () => {
    store.setValue(MIX, 44);
    await waitFor(() => expect(store.isPending(MIX)).toBe(false));
    store.saveTemplate(DELAY, "Echo");
    render(AddEffect, { slot: 9, onclose: () => {} });
    const group = await screen.findByTestId("picker-templates");
    await fireEvent.click(within(group).getByTestId("picker-template"));
    await waitFor(() => expect(val("root\\app\\delay2\\mix")).toBe(44));
    expect(store.selected).toBe("root\\app\\delay2");
  });
  it("shows no Templates group when there are none", async () => {
    render(AddEffect, { slot: 9, onclose: () => {} });
    await screen.findAllByTestId("picker-item");
    expect(screen.queryByTestId("picker-templates")).toBeNull();
  });
});

describe("Library > Effects", () => {
  it("lists, renames and deletes templates", async () => {
    store.saveTemplate(DELAY, "Echo");
    render(App);
    librarySheet.show("templates");
    expect(await screen.findByTestId("tp-count")).toBeTruthy();
    expect(screen.getAllByTestId("tp-item")).toHaveLength(1);
    await fireEvent.change(screen.getByTestId("tp-name"), { target: { value: "Dotted" } });
    expect(store.templates[0].template.name).toBe("Dotted");
    await fireEvent.click(screen.getByTestId("tp-delete"));
    await fireEvent.click(screen.getByTestId("tp-delete-yes"));
    expect(store.templates).toHaveLength(0);
    expect(screen.getByTestId("tp-empty")).toBeTruthy();
  });
});

describe("behind Development features", () => {
  it("shows nothing of it while they are off", async () => {
    store.saveTemplate(DELAY, "A");
    store.setDevMode(false);
    render(App);
    store.select(DELAY);
    await screen.findByTestId("block-title");
    expect(screen.queryByTestId("tpl-menu")).toBeNull();
    librarySheet.show("templates");
    await screen.findByTestId("library-sheet");
    expect(screen.queryByTestId("ls-tab-templates")).toBeNull();
    expect(screen.queryByTestId("tp-items")).toBeNull();
    cleanup();
    render(AddEffect, { slot: 9, onclose: () => {} });
    await screen.findAllByTestId("picker-item");
    expect(screen.queryByTestId("picker-templates")).toBeNull();
  });
});
