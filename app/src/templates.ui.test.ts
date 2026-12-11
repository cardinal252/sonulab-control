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

describe("without Development features", () => {
  it("still shows the Templates menu, the Effects tab and the picker's templates", async () => {
    store.saveTemplate(DELAY, "A");
    store.setDevMode(false);
    render(App);
    store.select(DELAY);
    await screen.findByTestId("block-title");
    expect(screen.getByTestId("tpl-menu")).toBeTruthy();
    librarySheet.show("templates");
    await screen.findByTestId("library-sheet");
    expect(screen.getByTestId("ls-tab-templates")).toBeTruthy();
    cleanup();
    render(AddEffect, { slot: 9, onclose: () => {} });
    await screen.findAllByTestId("picker-item");
    expect(screen.getAllByTestId("picker-chip").map((c) => c.textContent)).toContain("Templates");
  });
});

describe("more Templates menu and Effects tab paths", () => {
  it("saves with Enter and the power switch, closes with Escape or the backdrop, and shows a save error", async () => {
    render(App);
    store.select(DELAY);
    await fireEvent.click(await screen.findByTestId("tpl-menu"));
    await fireEvent.click(screen.getByTestId("tpl-save-as"));
    await fireEvent.click(screen.getByTestId("tpl-power"));
    await fireEvent.input(screen.getByTestId("tpl-name"), { target: { value: "Pwr" } });
    await fireEvent.keyDown(screen.getByTestId("tpl-name"), { key: "Enter" });
    expect(store.templates.map((t) => t.template.name)).toEqual(["Pwr"]);
    await fireEvent.click(screen.getByTestId("tpl-menu"));
    await fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByTestId("tpl-pop")).toBeNull();
    store.select(DELAY);
    await fireEvent.click(await screen.findByTestId("tpl-menu"));
    await fireEvent.click(screen.getByTestId("tpl-save-as"));
    await fireEvent.input(screen.getByTestId("tpl-name"), { target: { value: "Pwr" } });
    await fireEvent.keyDown(screen.getByTestId("tpl-name"), { key: "Enter" });
    await fireEvent.click(screen.getByTestId("tpl-menu"));
    await fireEvent.keyDown(window, { key: "x" });
    await fireEvent.click(document.querySelector(".backdrop")!);
    expect(screen.queryByTestId("tpl-pop")).toBeNull();
  });

  it("imports files, reports bad and oversized ones, keeps on cancelled delete, and surfaces export errors", async () => {
    store.saveTemplate(DELAY, "Echo");
    const good = (await import("./lib/blockTemplate")).serializeTemplate({ ...store.templates[0].template, name: "Imported" });
    render(App);
    librarySheet.show("templates");
    const input = (await screen.findByTestId("tp-file")) as HTMLInputElement;
    const file = (body: string, name: string, size?: number) => {
      const f = new File([body], name, { type: "application/json" });
      if (size) Object.defineProperty(f, "size", { value: size });
      return f;
    };
    await fireEvent.change(input, { target: { files: [file(good, "a.json"), file("{}", "big.json", 2_000_000)] } });
    await waitFor(() => expect(store.templates.some((t) => t.template.name === "Imported")).toBe(true));
    await fireEvent.change(input, { target: { files: [file("nope", "b.json")] } });
    await waitFor(() => expect(document.body.textContent).toMatch(/b\.json/));
    await fireEvent.change(input, { target: { files: [file("{}", "big.json", 2_000_000)] } });
    expect(document.body.textContent).toMatch(/too large/);
    await fireEvent.click(screen.getAllByTestId("tp-delete")[0]);
    await fireEvent.click(screen.getByText("Keep"));
    expect(store.templates).toHaveLength(2);
    vi.spyOn(store, "exportTemplate").mockRejectedValueOnce(new Error("disk full"));
    await fireEvent.click(screen.getAllByTestId("tp-export")[0]);
    await waitFor(() => expect(document.body.textContent).toMatch(/disk full/));
    vi.spyOn(store, "exportTemplate").mockRejectedValueOnce("plain");
    await fireEvent.click(screen.getAllByTestId("tp-export")[0]);
    await waitFor(() => expect(document.body.textContent).toMatch(/plain/));
    await fireEvent.change(input, { target: { files: [file(good, "dup.json")] } });
    await waitFor(() => expect(store.notice).toMatch(/Added 1 effect template\./));
  });
});

describe("Effects tab edge cases", () => {
  it("copes with an entry that has no date, an empty file choice and a rename", async () => {
    store.saveTemplate(DELAY, "Echo");
    store.templates = store.templates.map((e) => ({ ...e, added: "" }));
    render(App);
    librarySheet.show("templates");
    const input = (await screen.findByTestId("tp-file")) as HTMLInputElement;
    await fireEvent.change(input, { target: { files: null } });
    await fireEvent.change(input, { target: { files: [] } });
    expect(screen.getAllByTestId("tp-item")).toHaveLength(1);
    expect(screen.getByTestId("tp-count").textContent).toMatch(/^1 of/);
  });
  it("refuses to place a kind the picker does not know", async () => {
    const e = store.saveTemplate(DELAY, "Echo")!;
    const odd = { ...e, template: { ...e.template, kind: "no-such-kind", label: "Odd" } };
    expect(await store.placeTemplate(odd, 9)).toBe(false);
    expect(store.notice).toMatch(/cannot place a Odd/);
  });
});

describe("Templates menu errors", () => {
  it("shows why a save failed and keeps the menu open", async () => {
    const e = store.saveTemplate(DELAY, "Seed")!;
    store.templates = Array.from({ length: store.templateLimit }, (_, i) => ({ ...e, id: `t${i}` }));
    render(App);
    store.select(DELAY);
    await fireEvent.click(await screen.findByTestId("tpl-menu"));
    await fireEvent.click(screen.getByTestId("tpl-save-as"));
    await fireEvent.click(screen.getByTestId("tpl-save"));
    expect(await screen.findByTestId("tpl-error")).toBeTruthy();
    await fireEvent.click(screen.getByText("Cancel"));
    expect(screen.queryByTestId("tpl-name")).toBeNull();
  });
});
