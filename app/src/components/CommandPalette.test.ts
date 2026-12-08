// Command palette (#33): opens with Cmd/Ctrl+K, filters actions, blocks and presets, respects the editing lock.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/svelte";
import fx from "../../public/tree.json";
import { store } from "../lib/store.svelte";
import { currentPreset, presetList } from "../lib/model";
import { filterItems, paletteItems } from "../lib/palette";
import App from "../App.svelte";

beforeEach(async () => {
  localStorage.clear();
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(fx))));
  await store.connect("sim");
});
afterEach(async () => { cleanup(); await store.disconnect(); vi.restoreAllMocks(); vi.unstubAllGlobals(); localStorage.clear(); });

const open = async () => { render(App); await fireEvent.keyDown(window, { key: "k", ctrlKey: true }); return screen.findByTestId("palette-input"); };

describe("filter", () => {
  it("needs every word, and lists labels that start with the first word first", () => {
    store.setEditing(true);
    const items = paletteItems();
    expect(filterItems(items, "")).toHaveLength(items.length);
    expect(filterItems(items, "zzzz")).toHaveLength(0);
    const tap = filterItems(items, "tap tem");
    expect(tap[0].id).toBe("tap");
    const r = filterItems(items, "re");
    expect(r.length).toBeGreaterThan(1);
  });
  it("lists a write action as disabled with the reason while editing is locked", () => {
    store.setEditing(false);
    const undo = paletteItems().find((i) => i.id === "undo")!;
    expect(undo.disabled).toMatch(/Enable editing/);
    expect(paletteItems().find((i) => i.id === "tuner")!.disabled).toBeUndefined();
  });
});

describe("palette", () => {
  it("opens on Ctrl/Cmd+K, closes on Escape, and K again", async () => {
    await open();
    expect(screen.getByTestId("palette")).toBeTruthy();
    await fireEvent.keyDown(screen.getByTestId("palette"), { key: "Escape" });
    expect(screen.queryByTestId("palette")).toBeNull();
    await fireEvent.keyDown(window, { key: "k", metaKey: true });
    expect(screen.getByTestId("palette")).toBeTruthy();
    await fireEvent.keyDown(window, { key: "k", metaKey: true });
    expect(screen.queryByTestId("palette")).toBeNull();
  });
  it("runs an action with Enter", async () => {
    const input = await open();
    await fireEvent.input(input, { target: { value: "settings" } });
    await fireEvent.keyDown(screen.getByTestId("palette"), { key: "Enter" });
    expect(store.view).toBe("settings");
    expect(screen.queryByTestId("palette")).toBeNull();
  });
  it("switches preset by name and selects a block", async () => {
    const other = presetList(store.tree!).map((p) => p.name).find((n) => n !== currentPreset(store.tree!))!;
    const input = await open();
    await fireEvent.input(input, { target: { value: other } });
    await fireEvent.click(screen.getAllByRole("option").find((o) => o.textContent?.includes(other))!.querySelector("button")!);
    await waitFor(() => expect(currentPreset(store.tree!)).toBe(other));
    const block = paletteItems().find((i) => i.group === "blocks")!;
    block.run();
    expect(store.selected).toBe(block.id.slice("block:".length));
  });
  it("shows a locked action with its reason and does not run it", async () => {
    store.setEditing(false);
    const input = await open();
    await fireEvent.input(input, { target: { value: "undo" } });
    expect(screen.getByTestId("palette-item-0").textContent).toMatch(/Enable editing/);
    const spy = vi.spyOn(store, "undo");
    await fireEvent.keyDown(screen.getByTestId("palette"), { key: "Enter" });
    expect(spy).not.toHaveBeenCalled();
    expect(screen.getByTestId("palette")).toBeTruthy();
  });
  it("says so when nothing matches", async () => {
    const input = await open();
    await fireEvent.input(input, { target: { value: "qqqq" } });
    expect(screen.getByText("Nothing matches")).toBeTruthy();
  });
});
